import fs from "node:fs";
import path from "node:path";

import { logger } from "../util/logger.js";
import { generateId } from "../util/random.js";
import type { WeixinMessage, MessageItem } from "../api/types.js";
import { MessageItemType } from "../api/types.js";
import { resolveStateDir } from "../storage/state-dir.js";

// ---------------------------------------------------------------------------
// Context token store
// ---------------------------------------------------------------------------

const contextTokenStore = new Map<string, string>();

function contextTokenKey(accountId: string, userId: string): string {
  return `${accountId}:${userId}`;
}

function resolveContextTokenFilePath(accountId: string): string {
  return path.join(resolveStateDir(), "weixin", "accounts", `${accountId}.context-tokens.json`);
}

function persistContextTokens(accountId: string): void {
  const prefix = `${accountId}:`;
  const tokens: Record<string, string> = {};
  for (const [k, v] of contextTokenStore) {
    if (k.startsWith(prefix)) tokens[k.slice(prefix.length)] = v;
  }
  const filePath = resolveContextTokenFilePath(accountId);
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(tokens, null, 0), "utf-8");
  } catch (err) {
    logger.warn(`persistContextTokens: failed to write ${filePath}: ${String(err)}`);
  }
}

export function restoreContextTokens(accountId: string): void {
  const filePath = resolveContextTokenFilePath(accountId);
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, "utf-8");
    const tokens = JSON.parse(raw) as Record<string, string>;
    let count = 0;
    for (const [userId, token] of Object.entries(tokens)) {
      if (typeof token === "string" && token) {
        contextTokenStore.set(contextTokenKey(accountId, userId), token);
        count++;
      }
    }
    logger.info(`restoreContextTokens: restored ${count} tokens for account=${accountId}`);
  } catch (err) {
    logger.warn(`restoreContextTokens: failed to read ${filePath}: ${String(err)}`);
  }
}

export function setContextToken(accountId: string, userId: string, token: string): void {
  contextTokenStore.set(contextTokenKey(accountId, userId), token);
  persistContextTokens(accountId);
}

export function getContextToken(accountId: string, userId: string): string | undefined {
  return contextTokenStore.get(contextTokenKey(accountId, userId));
}

// ---------------------------------------------------------------------------
// Message context
// ---------------------------------------------------------------------------

export type WeixinMsgContext = {
  Body: string;
  From: string;
  To: string;
  AccountId: string;
  MessageSid: string;
  Timestamp?: number;
  context_token?: string;
  MediaPath?: string;
  MediaType?: string;
};

export type WeixinInboundMediaOpts = {
  decryptedPicPath?: string;
  decryptedVoicePath?: string;
  voiceMediaType?: string;
  decryptedFilePath?: string;
  fileMediaType?: string;
  decryptedVideoPath?: string;
};

export function isMediaItem(item: MessageItem): boolean {
  return item.type === MessageItemType.IMAGE || item.type === MessageItemType.VIDEO ||
    item.type === MessageItemType.FILE || item.type === MessageItemType.VOICE;
}

function bodyFromItemList(itemList?: MessageItem[]): string {
  if (!itemList?.length) return "";
  for (const item of itemList) {
    if (item.type === MessageItemType.TEXT && item.text_item?.text != null) {
      const text = String(item.text_item.text);
      const ref = item.ref_msg;
      if (!ref) return text;
      if (ref.message_item && isMediaItem(ref.message_item)) return text;
      const parts: string[] = [];
      if (ref.title) parts.push(ref.title);
      if (ref.message_item) { const refBody = bodyFromItemList([ref.message_item]); if (refBody) parts.push(refBody); }
      return parts.length ? `[引用: ${parts.join(" | ")}]\n${text}` : text;
    }
    if (item.type === MessageItemType.VOICE && item.voice_item?.text) {
      return item.voice_item.text;
    }
  }
  return "";
}

export function weixinMessageToMsgContext(
  msg: WeixinMessage, accountId: string, opts?: WeixinInboundMediaOpts,
): WeixinMsgContext {
  const from_user_id = msg.from_user_id ?? "";
  const ctx: WeixinMsgContext = {
    Body: bodyFromItemList(msg.item_list),
    From: from_user_id, To: from_user_id, AccountId: accountId,
    MessageSid: generateId("cwb"), Timestamp: msg.create_time_ms,
  };
  if (msg.context_token) ctx.context_token = msg.context_token;
  if (opts?.decryptedPicPath) { ctx.MediaPath = opts.decryptedPicPath; ctx.MediaType = "image/*"; }
  else if (opts?.decryptedVideoPath) { ctx.MediaPath = opts.decryptedVideoPath; ctx.MediaType = "video/mp4"; }
  else if (opts?.decryptedFilePath) { ctx.MediaPath = opts.decryptedFilePath; ctx.MediaType = opts.fileMediaType ?? "application/octet-stream"; }
  else if (opts?.decryptedVoicePath) { ctx.MediaPath = opts.decryptedVoicePath; ctx.MediaType = opts.voiceMediaType ?? "audio/wav"; }
  return ctx;
}
