import { getUpdates } from "../api/api.js";
import { WeixinConfigManager } from "../api/config-cache.js";
import { SESSION_EXPIRED_ERRCODE, pauseSession, getRemainingPauseMs } from "../api/session-guard.js";
import { notifyStart, notifyStop } from "../api/api.js";
import { logger } from "../util/logger.js";
import type { Logger } from "../util/logger.js";
import { getSyncBufFilePath, loadGetUpdatesBuf, saveGetUpdatesBuf } from "../storage/sync-buf.js";
import { restoreContextTokens, setContextToken } from "../messaging/inbound.js";
import type { WeixinMessage } from "../api/types.js";
import { MessageItemType } from "../api/types.js";
import { sendTyping } from "../api/api.js";
import { TypingStatus } from "../api/types.js";
import { StreamingMarkdownFilter } from "../messaging/markdown-filter.js";
import { sendMessageWeixin } from "../messaging/send.js";
import { sendWeixinErrorNotice } from "../messaging/error-notice.js";
import { downloadMediaFromItem } from "../media/media-download.js";
import { ClaudeClient } from "../claude-client.js";
import type { BridgeConfig } from "../config.js";

const DEFAULT_LONG_POLL_TIMEOUT_MS = 35_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const BACKOFF_DELAY_MS = 30_000;
const RETRY_DELAY_MS = 2_000;

export type MonitorOpts = {
  baseUrl: string;
  cdnBaseUrl: string;
  token?: string;
  accountId: string;
  config: BridgeConfig;
  claudeClient: ClaudeClient;
  abortSignal?: AbortSignal;
  longPollTimeoutMs?: number;
};

function extractTextBody(itemList?: WeixinMessage["item_list"]): string {
  if (!itemList?.length) return "";
  for (const item of itemList) {
    if (item.type === MessageItemType.TEXT && item.text_item?.text != null) {
      return String(item.text_item.text);
    }
    if (item.type === MessageItemType.VOICE && item.voice_item?.text) {
      return item.voice_item.text;
    }
  }
  return "";
}

export async function monitorWeixin(opts: MonitorOpts): Promise<void> {
  const { baseUrl, cdnBaseUrl, token, accountId, config, claudeClient, abortSignal, longPollTimeoutMs } = opts;
  const aLog: Logger = logger.withAccount(accountId);

  aLog.info(`Monitor starting: baseUrl=${baseUrl}`);

  const syncFilePath = getSyncBufFilePath(accountId);
  const previousBuf = loadGetUpdatesBuf(syncFilePath);
  let getUpdatesBuf = previousBuf ?? "";

  if (previousBuf) {
    aLog.info(`resuming from previous sync buf (${getUpdatesBuf.length} bytes)`);
  }

  const configManager = new WeixinConfigManager({ baseUrl, token }, (msg: string) => aLog.info(msg));

  let nextTimeoutMs = longPollTimeoutMs ?? DEFAULT_LONG_POLL_TIMEOUT_MS;
  let consecutiveFailures = 0;

  // Notify start
  try {
    const resp = await notifyStart({ baseUrl, token });
    if (resp.ret !== undefined && resp.ret !== 0) {
      aLog.warn(`notifyStart: ret=${resp.ret} errmsg=${resp.errmsg ?? ""}`);
    }
  } catch (err) {
    aLog.warn(`notifyStart failed (ignored): ${String(err)}`);
  }

  while (!abortSignal?.aborted) {
    try {
      const resp = await getUpdates({ baseUrl, token, get_updates_buf: getUpdatesBuf, timeoutMs: nextTimeoutMs });

      if (resp.longpolling_timeout_ms != null && resp.longpolling_timeout_ms > 0) {
        nextTimeoutMs = resp.longpolling_timeout_ms;
      }

      const isApiError = (resp.ret !== undefined && resp.ret !== 0) || (resp.errcode !== undefined && resp.errcode !== 0);
      if (isApiError) {
        const isSessionExpired = resp.errcode === SESSION_EXPIRED_ERRCODE || resp.ret === SESSION_EXPIRED_ERRCODE;
        if (isSessionExpired) {
          pauseSession(accountId);
          const pauseMs = getRemainingPauseMs(accountId);
          aLog.error(`session expired, pausing for ${Math.ceil(pauseMs / 60_000)} min`);
          consecutiveFailures = 0;
          await sleep(pauseMs, abortSignal);
          continue;
        }
        consecutiveFailures += 1;
        aLog.error(`getUpdates failed: ret=${resp.ret} errcode=${resp.errcode} errmsg=${resp.errmsg} (${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES})`);
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          aLog.error(`${MAX_CONSECUTIVE_FAILURES} consecutive failures, backing off 30s`);
          consecutiveFailures = 0;
          await sleep(BACKOFF_DELAY_MS, abortSignal);
        } else {
          await sleep(RETRY_DELAY_MS, abortSignal);
        }
        continue;
      }

      consecutiveFailures = 0;
      if (resp.get_updates_buf != null && resp.get_updates_buf !== "") {
        saveGetUpdatesBuf(syncFilePath, resp.get_updates_buf);
        getUpdatesBuf = resp.get_updates_buf;
      }

      const list = resp.msgs ?? [];
      for (const msg of list) {
        const fromUserId = msg.from_user_id ?? "";
        aLog.info(`inbound: from=${fromUserId} types=${msg.item_list?.map(i => i.type).join(",") ?? "none"}`);

        // User authorization check
        if (config.allowedUsers.length > 0 && !config.allowedUsers.includes(fromUserId)) {
          aLog.info(`dropping message from unauthorized user: ${fromUserId}`);
          continue;
        }

        // Store context token
        const contextToken = msg.context_token;
        if (contextToken) {
          setContextToken(accountId, fromUserId, contextToken);
        }

        const textBody = extractTextBody(msg.item_list);
        if (!textBody && !msg.item_list?.some(i => i.type !== MessageItemType.TEXT)) {
          aLog.debug(`skipping message with no text content from=${fromUserId}`);
          continue;
        }

        // Download media if present
        let mediaPath: string | undefined;
        let mediaType: string | undefined;
        const mediaItem = msg.item_list?.find(i =>
          i.type === MessageItemType.IMAGE ||
          i.type === MessageItemType.VIDEO ||
          i.type === MessageItemType.FILE ||
          i.type === MessageItemType.VOICE
        );
        if (mediaItem) {
          try {
            const mediaOpts = await downloadMediaFromItem(mediaItem, {
              cdnBaseUrl,
              log: (m: string) => aLog.info(m),
              errLog: (m: string) => aLog.error(m),
              label: "inbound",
            });
            mediaPath = mediaOpts.decryptedPicPath || mediaOpts.decryptedVideoPath ||
              mediaOpts.decryptedFilePath || mediaOpts.decryptedVoicePath;
            mediaType = mediaOpts.voiceMediaType || mediaOpts.fileMediaType ||
              (mediaOpts.decryptedPicPath ? "image/*" : undefined) ||
              (mediaOpts.decryptedVideoPath ? "video/mp4" : undefined);
            if (mediaPath) {
              aLog.info(`media downloaded: ${mediaPath} type=${mediaType}`);
            }
          } catch (err) {
            aLog.error(`media download failed: ${String(err)}`);
          }
        }

        // Send typing indicator
        let typingTicket: string | undefined;
        try {
          const cachedConfig = await configManager.getForUser(fromUserId, contextToken);
          typingTicket = cachedConfig.typingTicket;
          if (typingTicket) {
            await sendTyping({
              baseUrl, token,
              body: { ilink_user_id: fromUserId, typing_ticket: typingTicket, status: TypingStatus.TYPING },
            });
          }
        } catch (err) {
          aLog.debug(`sendTyping failed (ignored): ${String(err)}`);
        }

        try {
          // Call Claude with text + optional media
          const response = await claudeClient.chat(accountId, fromUserId, {
            text: textBody,
            mediaPaths: mediaPath ? [mediaPath] : undefined,
            mediaTypes: mediaType ? [mediaType] : undefined,
          });

          // Filter markdown
          const f = new StreamingMarkdownFilter();
          const filteredText = f.feed(response.text) + f.flush();

          // Send reply
          await sendMessageWeixin({
            to: fromUserId,
            text: filteredText,
            opts: { baseUrl, token, contextToken },
          });

          aLog.info(`replied to=${fromUserId} chars=${filteredText.length}`);
        } catch (err) {
          aLog.error(`process message failed for=${fromUserId}: ${String(err)}`);
          // Try to send error notice
          try {
            await sendWeixinErrorNotice({
              to: fromUserId, contextToken,
              message: `⚠️ 消息处理失败：${(err instanceof Error ? err.message : String(err)).slice(0, 100)}`,
              baseUrl, token, errLog: (m: string) => aLog.error(m),
            });
          } catch {
            // Give up
          }
        } finally {
          // Cancel typing
          if (typingTicket) {
            try {
              await sendTyping({
                baseUrl, token,
                body: { ilink_user_id: fromUserId, typing_ticket: typingTicket, status: TypingStatus.CANCEL },
              });
            } catch {
              // ignore
            }
          }
        }
      }
    } catch (err) {
      if (abortSignal?.aborted) { aLog.info(`Monitor stopped (aborted)`); return; }
      consecutiveFailures += 1;
      aLog.error(`getUpdates error (${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}): ${String(err)}`);
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        consecutiveFailures = 0;
        await sleep(30_000, abortSignal);
      } else {
        await sleep(2000, abortSignal);
      }
    }
  }

  // Notify stop
  try {
    await notifyStop({ baseUrl, token });
  } catch (err) {
    aLog.warn(`notifyStop failed (ignored): ${String(err)}`);
  }
  aLog.info(`Monitor ended`);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); }, { once: true });
  });
}
