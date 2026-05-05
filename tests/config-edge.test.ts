import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import { loadConfig, createDefaultConfigFile, type BridgeConfig } from "../src/config.js";

const TEST_STATE_DIR = path.join(os.tmpdir(), `cwb-config-test-${Date.now()}`);
const originalEnv = process.env.BRIDGE_STATE_DIR;
const originalConfigEnv = process.env.BRIDGE_CONFIG;

beforeEach(() => {
  process.env.BRIDGE_STATE_DIR = TEST_STATE_DIR;
  delete process.env.BRIDGE_CONFIG;
});

afterEach(() => {
  process.env.BRIDGE_STATE_DIR = originalEnv;
  if (originalConfigEnv) process.env.BRIDGE_CONFIG = originalConfigEnv;
  else delete process.env.BRIDGE_CONFIG;
  try { fs.rmSync(TEST_STATE_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("Config edge cases", () => {
  it("handles invalid JSON in config file gracefully", () => {
    fs.mkdirSync(TEST_STATE_DIR, { recursive: true });
    const configPath = path.join(TEST_STATE_DIR, "config.json");
    fs.writeFileSync(configPath, "{ invalid json }}}");
    // Should not throw, returns defaults
    const config = loadConfig();
    expect(config.claudeBin).toBe("claude");
  });

  it("merges account-specific config with global defaults", () => {
    fs.mkdirSync(TEST_STATE_DIR, { recursive: true });
    const configPath = path.join(TEST_STATE_DIR, "config.json");
    fs.writeFileSync(configPath, JSON.stringify({
      workingDir: "/global/project",
      accounts: {
        "bot-1": { workingDir: "/bot1/project", systemPrompt: "Bot 1 prompt" },
        "bot-2": { allowedUsers: ["alice@im.wechat"] },
      },
    }));
    process.env.BRIDGE_CONFIG = configPath;
    const config = loadConfig();
    expect(config.workingDir).toBe("/global/project");
    expect(config.accounts["bot-1"]!.workingDir).toBe("/bot1/project");
    expect(config.accounts["bot-1"]!.systemPrompt).toBe("Bot 1 prompt");
    expect(config.accounts["bot-2"]!.allowedUsers).toEqual(["alice@im.wechat"]);
    // Global defaults preserved
    expect(config.claudeBin).toBe("claude");
    expect(config.systemPrompt).toContain("AI助手");
  });

  it("handles empty accounts object", () => {
    fs.mkdirSync(TEST_STATE_DIR, { recursive: true });
    const configPath = path.join(TEST_STATE_DIR, "config.json");
    fs.writeFileSync(configPath, JSON.stringify({ accounts: {} }));
    process.env.BRIDGE_CONFIG = configPath;
    const config = loadConfig();
    expect(config.accounts).toEqual({});
  });

  it("handles missing accounts field (defaults to empty)", () => {
    fs.mkdirSync(TEST_STATE_DIR, { recursive: true });
    const configPath = path.join(TEST_STATE_DIR, "config.json");
    fs.writeFileSync(configPath, JSON.stringify({ claudeBin: "/custom/claude" }));
    process.env.BRIDGE_CONFIG = configPath;
    const config = loadConfig();
    expect(config.accounts).toEqual({});
    expect(config.claudeBin).toBe("/custom/claude");
  });

  it("BRIDGE_CONFIG env overrides default path", () => {
    fs.mkdirSync(TEST_STATE_DIR, { recursive: true });
    const customPath = path.join(TEST_STATE_DIR, "custom-config.json");
    fs.writeFileSync(customPath, JSON.stringify({ claudeBin: "/env/claude" }));
    process.env.BRIDGE_CONFIG = customPath;
    const config = loadConfig();
    expect(config.claudeBin).toBe("/env/claude");
  });

  it("createDefaultConfigFile writes valid JSON", () => {
    const configPath = createDefaultConfigFile();
    expect(fs.existsSync(configPath)).toBe(true);
    const raw = JSON.parse(fs.readFileSync(configPath, "utf-8")) as BridgeConfig;
    expect(raw.claudeBin).toBe("claude");
    expect(raw.allowedUsers).toEqual([]);
    expect(raw.accounts).toEqual({});
  });

  it("partial config file keeps defaults for missing fields", () => {
    fs.mkdirSync(TEST_STATE_DIR, { recursive: true });
    const configPath = path.join(TEST_STATE_DIR, "config.json");
    fs.writeFileSync(configPath, JSON.stringify({ allowedUsers: ["bob@im.wechat"] }));
    process.env.BRIDGE_CONFIG = configPath;
    const config = loadConfig();
    expect(config.allowedUsers).toEqual(["bob@im.wechat"]);
    expect(config.claudeBin).toBe("claude");
    expect(config.workingDir).toBe(process.cwd());
    expect(config.systemPrompt).toContain("AI助手");
  });
});
