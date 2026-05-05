import fs from "node:fs";
import path from "node:path";

import { resolveStateDir } from "../storage/state-dir.js";
import { logger } from "../util/logger.js";

export const DEFAULT_BASE_URL = "https://ilinkai.weixin.qq.com";
export const CDN_BASE_URL = "https://novac2c.cdn.weixin.qq.com/c2c";

function resolveWeixinStateDir(): string {
  return path.join(resolveStateDir(), "weixin");
}

function resolveAccountIndexPath(): string {
  return path.join(resolveWeixinStateDir(), "accounts.json");
}

export function listAccountIds(): string[] {
  try {
    const filePath = resolveAccountIndexPath();
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id: unknown): id is string => typeof id === "string" && id.trim() !== "");
  } catch {
    return [];
  }
}

function registerAccountId(accountId: string): void {
  const dir = resolveWeixinStateDir();
  fs.mkdirSync(dir, { recursive: true });
  const existing = listAccountIds();
  if (existing.includes(accountId)) return;
  existing.push(accountId);
  fs.writeFileSync(resolveAccountIndexPath(), JSON.stringify(existing, null, 2), "utf-8");
}

export type AccountData = {
  token?: string;
  savedAt?: string;
  baseUrl?: string;
  userId?: string;
};

function resolveAccountsDir(): string {
  return path.join(resolveWeixinStateDir(), "accounts");
}

function resolveAccountPath(accountId: string): string {
  return path.join(resolveAccountsDir(), `${accountId}.json`);
}

export function loadAccount(accountId: string): AccountData | null {
  const filePath = resolveAccountPath(accountId);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as AccountData;
  } catch (err) {
    logger.error(`accounts: failed to parse ${filePath}: ${String(err)}`);
    return null;
  }
}

export function saveAccount(accountId: string, update: { token?: string; baseUrl?: string; userId?: string }): void {
  const dir = resolveAccountsDir();
  fs.mkdirSync(dir, { recursive: true});
  const existing = loadAccount(accountId) ?? {};
  const data: AccountData = {
    ...(update.token?.trim() || existing.token ? { token: update.token?.trim() || existing.token, savedAt: new Date().toISOString() } : {}),
    ...(update.baseUrl?.trim() || existing.baseUrl ? { baseUrl: update.baseUrl?.trim() || existing.baseUrl } : {}),
    ...(update.userId !== undefined ? { userId: update.userId.trim() || undefined } : {}),
  };
  const filePath = resolveAccountPath(accountId);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
  try { fs.chmodSync(filePath, 0o600); } catch { /* best-effort */ }
  registerAccountId(accountId);
}

export type ResolvedAccount = {
  accountId: string;
  baseUrl: string;
  cdnBaseUrl: string;
  token?: string;
  configured: boolean;
  userId?: string;
};

export function resolveAccount(accountId: string): ResolvedAccount {
  const data = loadAccount(accountId);
  return {
    accountId,
    baseUrl: data?.baseUrl?.trim() || DEFAULT_BASE_URL,
    cdnBaseUrl: CDN_BASE_URL,
    token: data?.token?.trim() || undefined,
    configured: Boolean(data?.token?.trim()),
    userId: data?.userId?.trim() || undefined,
  };
}

export function getLocalBotTokenList(): string[] {
  const ids = listAccountIds();
  const tokens: string[] = [];
  for (let i = ids.length - 1; i >= 0 && tokens.length < 10; i--) {
    const data = loadAccount(ids[i]);
    const token = data?.token?.trim();
    if (token) tokens.push(token);
  }
  return tokens;
}
