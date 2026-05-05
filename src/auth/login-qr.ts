import { randomUUID } from "node:crypto";

import { apiGetFetch, apiPostFetch } from "../api/api.js";
import { getLocalBotTokenList, saveAccount } from "./accounts.js";
import { logger } from "../util/logger.js";
import { redactToken } from "../util/redact.js";

type ActiveLogin = {
  sessionKey: string;
  id: string;
  qrcode: string;
  qrcodeUrl: string;
  startedAt: number;
  botToken?: string;
  status?: "wait" | "scaned" | "confirmed" | "expired" | "scaned_but_redirect" | "need_verifycode" | "verify_code_blocked" | "binded_redirect";
  error?: string;
  currentApiBaseUrl?: string;
  pendingVerifyCode?: string;
};

const ACTIVE_LOGIN_TTL_MS = 5 * 60_000;
const QR_LONG_POLL_TIMEOUT_MS = 35_000;
const DEFAULT_ILINK_BOT_TYPE = "3";
const FIXED_BASE_URL = "https://ilinkai.weixin.qq.com";

const activeLogins = new Map<string, ActiveLogin>();

interface QRCodeResponse { qrcode: string; qrcode_img_content: string; }
interface StatusResponse {
  status: "wait" | "scaned" | "confirmed" | "expired" | "scaned_but_redirect" | "need_verifycode" | "verify_code_blocked" | "binded_redirect";
  bot_token?: string;
  ilink_bot_id?: string;
  baseurl?: string;
  ilink_user_id?: string;
  redirect_host?: string;
}

function isLoginFresh(login: ActiveLogin): boolean {
  return Date.now() - login.startedAt < ACTIVE_LOGIN_TTL_MS;
}

function purgeExpiredLogins(): void {
  for (const [id, login] of activeLogins) {
    if (!isLoginFresh(login)) activeLogins.delete(id);
  }
}

async function fetchQRCode(apiBaseUrl: string, botType: string): Promise<QRCodeResponse> {
  const localTokenList = getLocalBotTokenList();
  const rawText = await apiPostFetch({
    baseUrl: apiBaseUrl,
    endpoint: `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(botType)}`,
    body: JSON.stringify({ local_token_list: localTokenList }),
    label: "fetchQRCode",
  });
  return JSON.parse(rawText) as QRCodeResponse;
}

async function readVerifyCodeFromStdin(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  return new Promise((resolve) => {
    let input = "";
    const onData = (chunk: Buffer | string) => {
      const str = chunk.toString();
      input += str;
      if (input.includes("\n")) {
        process.stdin.removeListener("data", onData);
        process.stdin.pause();
        resolve(input.trim());
      }
    };
    process.stdin.resume();
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", onData);
  });
}

async function pollQRStatus(apiBaseUrl: string, qrcode: string, verifyCode?: string): Promise<StatusResponse> {
  try {
    let endpoint = `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`;
    if (verifyCode) endpoint += `&verify_code=${encodeURIComponent(verifyCode)}`;
    const rawText = await apiGetFetch({ baseUrl: apiBaseUrl, endpoint, timeoutMs: QR_LONG_POLL_TIMEOUT_MS, label: "pollQRStatus" });
    return JSON.parse(rawText) as StatusResponse;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return { status: "wait" };
    logger.warn(`pollQRStatus: network/gateway error, will retry: ${String(err)}`);
    return { status: "wait" };
  }
}

export async function displayQRCode(qrcodeUrl: string): Promise<void> {
  try {
    const qrterm = await import("qrcode-terminal");
    qrterm.default.generate(qrcodeUrl, { small: true });
    process.stdout.write(`\n备用链接: ${qrcodeUrl}\n`);
  } catch {
    process.stdout.write(`\n备用链接: ${qrcodeUrl}\n`);
  }
}

export type QrStartResult = { qrcodeUrl?: string; message: string; sessionKey: string; };
export type QrWaitResult = { connected: boolean; botToken?: string; accountId?: string; baseUrl?: string; userId?: string; message: string; };

export async function startQrLogin(opts?: { force?: boolean; accountId?: string }): Promise<QrStartResult> {
  const sessionKey = opts?.accountId || randomUUID();
  purgeExpiredLogins();

  const existing = activeLogins.get(sessionKey);
  if (!opts?.force && existing && isLoginFresh(existing) && existing.qrcodeUrl) {
    return { qrcodeUrl: existing.qrcodeUrl, message: "二维码已显示，请用手机微信扫描。", sessionKey };
  }

  try {
    const qrResponse = await fetchQRCode(FIXED_BASE_URL, DEFAULT_ILINK_BOT_TYPE);
    const login: ActiveLogin = {
      sessionKey, id: randomUUID(), qrcode: qrResponse.qrcode,
      qrcodeUrl: qrResponse.qrcode_img_content, startedAt: Date.now(),
    };
    activeLogins.set(sessionKey, login);
    return { qrcodeUrl: qrResponse.qrcode_img_content, message: "用手机微信扫描以下二维码：", sessionKey };
  } catch (err) {
    return { message: `Failed to start login: ${String(err)}`, sessionKey };
  }
}

const MAX_QR_REFRESH_COUNT = 3;

async function refreshQRCode(activeLogin: ActiveLogin, qrRefreshCount: number, onReset: () => void): Promise<{ success: boolean; message?: string }> {
  process.stdout.write(`\n⏳ 正在刷新二维码...(${qrRefreshCount}/${MAX_QR_REFRESH_COUNT})\n`);
  try {
    const qrResponse = await fetchQRCode(FIXED_BASE_URL, DEFAULT_ILINK_BOT_TYPE);
    activeLogin.qrcode = qrResponse.qrcode;
    activeLogin.qrcodeUrl = qrResponse.qrcode_img_content;
    activeLogin.startedAt = Date.now();
    onReset();
    process.stdout.write(`🔄 二维码已更新，请重新扫描。\n\n`);
    await displayQRCode(qrResponse.qrcode_img_content);
    return { success: true };
  } catch (err) {
    return { success: false, message: `刷新二维码失败: ${String(err)}` };
  }
}

export async function waitForQrLogin(opts: { sessionKey: string; timeoutMs?: number }): Promise<QrWaitResult> {
  const activeLogin = activeLogins.get(opts.sessionKey);
  if (!activeLogin) return { connected: false, message: "当前没有进行中的登录，请先发起登录。" };
  if (!isLoginFresh(activeLogin)) { activeLogins.delete(opts.sessionKey); return { connected: false, message: "二维码已过期，请重新生成。" }; }

  const timeoutMs = Math.max(opts.timeoutMs ?? 480_000, 1000);
  const deadline = Date.now() + timeoutMs;
  let scannedPrinted = false;
  let qrRefreshCount = 1;
  activeLogin.currentApiBaseUrl = FIXED_BASE_URL;

  while (Date.now() < deadline) {
    try {
      const currentBaseUrl = activeLogin.currentApiBaseUrl ?? FIXED_BASE_URL;
      const statusResponse = await pollQRStatus(currentBaseUrl, activeLogin.qrcode, activeLogin.pendingVerifyCode);
      activeLogin.status = statusResponse.status;

      switch (statusResponse.status) {
        case "wait":
          break;
        case "scaned":
          if (activeLogin.pendingVerifyCode) { activeLogin.pendingVerifyCode = undefined; }
          if (!scannedPrinted) { process.stdout.write("\n正在验证\n"); scannedPrinted = true; }
          break;
        case "need_verifycode": {
          const prompt = activeLogin.pendingVerifyCode ? "❌ 你输入的数字不匹配，请重新输入：" : "输入手机微信显示的数字，以继续连接：";
          activeLogin.pendingVerifyCode = await readVerifyCodeFromStdin(prompt);
          continue;
        }
        case "expired": {
          qrRefreshCount++;
          if (qrRefreshCount > MAX_QR_REFRESH_COUNT) { activeLogins.delete(opts.sessionKey); return { connected: false, message: "二维码多次失效，连接流程已停止。" }; }
          const result = await refreshQRCode(activeLogin, qrRefreshCount, () => { scannedPrinted = false; });
          if (!result.success) { activeLogins.delete(opts.sessionKey); return { connected: false, message: result.message ?? "刷新失败" }; }
          break;
        }
        case "verify_code_blocked": {
          activeLogin.pendingVerifyCode = undefined;
          qrRefreshCount++;
          if (qrRefreshCount > MAX_QR_REFRESH_COUNT) { activeLogins.delete(opts.sessionKey); return { connected: false, message: "多次输入错误，连接流程已停止。" }; }
          const result = await refreshQRCode(activeLogin, qrRefreshCount, () => { scannedPrinted = false; });
          if (!result.success) { activeLogins.delete(opts.sessionKey); return { connected: false, message: result.message ?? "刷新失败" }; }
          break;
        }
        case "binded_redirect":
          activeLogins.delete(opts.sessionKey);
          return { connected: false, message: "已连接过此 OpenClaw，无需重复连接。" };
        case "scaned_but_redirect":
          if (statusResponse.redirect_host) { activeLogin.currentApiBaseUrl = `https://${statusResponse.redirect_host}`; }
          break;
        case "confirmed": {
          if (!statusResponse.ilink_bot_id) {
            activeLogins.delete(opts.sessionKey);
            return { connected: false, message: "登录失败：服务器未返回 ilink_bot_id。" };
          }
          activeLogin.botToken = statusResponse.bot_token;
          activeLogins.delete(opts.sessionKey);
          // Save account data
          if (statusResponse.bot_token) {
            saveAccount(statusResponse.ilink_bot_id, {
              token: statusResponse.bot_token,
              baseUrl: statusResponse.baseurl,
              userId: statusResponse.ilink_user_id,
            });
          }
          return {
            connected: true, botToken: statusResponse.bot_token,
            accountId: statusResponse.ilink_bot_id, baseUrl: statusResponse.baseurl,
            userId: statusResponse.ilink_user_id, message: "登录成功！",
          };
        }
      }
    } catch (err) {
      activeLogins.delete(opts.sessionKey);
      return { connected: false, message: `Login failed: ${String(err)}` };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  activeLogins.delete(opts.sessionKey);
  return { connected: false, message: "登录超时，请重试。" };
}
