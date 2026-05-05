import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { logger } from "./util/logger.js";

export type BridgeConfig = {
  /** System prompt for Claude Code */
  systemPrompt: string;
  /** Path to claude CLI binary (default: "claude") */
  claudeBin: string;
  /** Default working directory for Claude Code agent */
  workingDir: string;
  /** Allowed WeChat user IDs (empty = allow all) */
  allowedUsers: string[];
  /**
   * Per-account working directories.
   * Key = WeChat bot account ID, value = directory path.
   * Each bot account can operate on a different codebase.
   * Accounts not listed here fall back to workingDir.
   */
  accounts: Record<string, { workingDir?: string; systemPrompt?: string; allowedUsers?: string[] }>;
};

const DEFAULT_CONFIG: BridgeConfig = {
  systemPrompt: "你是一个友好且乐于助人的AI助手，通过微信与用户交流。请用简洁自然的中文回复，避免使用 Markdown 格式。",
  claudeBin: "claude",
  workingDir: process.cwd(),
  allowedUsers: [],
  accounts: {},
};

function resolveConfigPath(): string {
  const stateDir = process.env.BRIDGE_STATE_DIR?.trim() || path.join(os.homedir(), ".claude-weixin-bridge");
  return path.join(stateDir, "config.json");
}

function resolveConfigPathFromEnv(): string | undefined {
  return process.env.BRIDGE_CONFIG?.trim() || undefined;
}

export function loadConfig(): BridgeConfig {
  const configPath = resolveConfigPathFromEnv() || resolveConfigPath();
  let fileConfig: Partial<BridgeConfig> = {};

  try {
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, "utf-8");
      fileConfig = JSON.parse(raw) as Partial<BridgeConfig>;
      logger.info(`config loaded from ${configPath}`);
    }
  } catch (err) {
    logger.warn(`config: failed to parse ${configPath}, using defaults: ${String(err)}`);
  }

  return {
    ...DEFAULT_CONFIG,
    ...fileConfig,
    accounts: { ...DEFAULT_CONFIG.accounts, ...(fileConfig.accounts || {}) },
  };
}

export function createDefaultConfigFile(): string {
  const configPath = resolveConfigPath();
  const dir = path.dirname(configPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2), "utf-8");
  logger.info(`config: created default config at ${configPath}`);
  return configPath;
}
