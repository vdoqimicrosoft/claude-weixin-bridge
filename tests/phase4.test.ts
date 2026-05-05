import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import { loadConfig, createDefaultConfigFile, type BridgeConfig } from "../src/config.js";
import { ClaudeClient } from "../src/claude-client.js";

const TEST_STATE_DIR = path.join(os.tmpdir(), `cwb-p4-test-${Date.now()}`);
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
  fs.rmSync(TEST_STATE_DIR, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Config tests
// ---------------------------------------------------------------------------

describe("Config", () => {
  it("loads config with defaults when no file exists", () => {
    const config = loadConfig();
    expect(config.claudeBin).toBe("claude");
    expect(config.systemPrompt).toContain("AI助手");
    expect(config.allowedUsers).toEqual([]);
  });

  it("creates default config file", () => {
    const configPath = createDefaultConfigFile();
    expect(fs.existsSync(configPath)).toBe(true);
    const raw = JSON.parse(fs.readFileSync(configPath, "utf-8")) as BridgeConfig;
    expect(raw.claudeBin).toBe("claude");
  });

  it("overrides defaults with file config", () => {
    fs.mkdirSync(TEST_STATE_DIR, { recursive: true });
    const configPath = path.join(TEST_STATE_DIR, "override-config.json");
    fs.writeFileSync(configPath, JSON.stringify({
      claudeBin: "/usr/local/bin/claude",
      workingDir: "/home/user/project",
      allowedUsers: ["alice@im.wechat"],
    }));
    process.env.BRIDGE_CONFIG = configPath;
    const config = loadConfig();
    expect(config.claudeBin).toBe("/usr/local/bin/claude");
    expect(config.workingDir).toBe("/home/user/project");
    expect(config.allowedUsers).toEqual(["alice@im.wechat"]);
    // Unchanged default
    expect(config.systemPrompt).toContain("AI助手");
  });
});

// ---------------------------------------------------------------------------
// ClaudeClient tests (mock subprocess)
// ---------------------------------------------------------------------------

describe("ClaudeClient", () => {
  // Put mock script outside TEST_STATE_DIR so afterEach cleanup doesn't delete it
  const mockBinDir = path.join(os.tmpdir(), `cwb-mock-bin-${Date.now()}`);
  const mockClaudePath = path.join(mockBinDir, "mock-claude");

  beforeAll(() => {
    fs.mkdirSync(mockBinDir, { recursive: true });
    fs.writeFileSync(mockClaudePath, `#!/bin/bash\nsleep 0.1\necho "Mock response: $@"\n`, "utf-8");
    fs.chmodSync(mockClaudePath, 0o755);
  });

  afterAll(() => {
    try { fs.rmSync(mockBinDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it("creates per-user sessions", () => {
    const client = new ClaudeClient({ claudeBin: mockClaudePath, workingDir: TEST_STATE_DIR });
    expect(client.activeSessionCount).toBe(0);
    client.clearConversation("acct1", "test@im.wechat");
    expect(client.activeSessionCount).toBe(0);
  });

  it("calls mock claude with string (backward compat)", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaudePath, workingDir: TEST_STATE_DIR });
    const response = await client.chat("acct1", "test@im.wechat", "hello world");
    expect(response.text).toContain("hello world");
    expect(client.activeSessionCount).toBe(1);
  });

  it("creates different sessions for different users", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaudePath, workingDir: TEST_STATE_DIR });
    await client.chat("acct1", "alice@im.wechat", "hi alice");
    await client.chat("acct1", "bob@im.wechat", "hi bob");
    expect(client.activeSessionCount).toBe(2);
  });

  it("isolates same user across different accounts", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaudePath, workingDir: TEST_STATE_DIR });
    await client.chat("bot-account-a", "alice@im.wechat", "hi from bot A");
    await client.chat("bot-account-b", "alice@im.wechat", "hi from bot B");
    // Same user, different bot account → 2 separate sessions
    expect(client.activeSessionCount).toBe(2);
  });

  it("clears user session", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaudePath, workingDir: TEST_STATE_DIR });
    await client.chat("acct1", "alice@im.wechat", "hi");
    expect(client.activeSessionCount).toBe(1);
    client.clearConversation("acct1", "alice@im.wechat");
    expect(client.activeSessionCount).toBe(0);
  });

  it("handles missing claude binary gracefully", async () => {
    const client = new ClaudeClient({ claudeBin: "/nonexistent/claude-binary", workingDir: TEST_STATE_DIR });
    await expect(client.chat("acct1", "user@im.wechat", "test")).rejects.toThrow();
  });

  it("supports per-account working dirs", async () => {
    const dirA = path.join(TEST_STATE_DIR, "project-a");
    const dirB = path.join(TEST_STATE_DIR, "project-b");
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    const client = new ClaudeClient({
      claudeBin: mockClaudePath,
      workingDir: TEST_STATE_DIR,
      accountWorkingDirs: { "bot-a": dirA, "bot-b": dirB },
    });
    // Both should succeed without error
    await client.chat("bot-a", "alice@im.wechat", "msg to project A");
    await client.chat("bot-b", "alice@im.wechat", "msg to project B");
    expect(client.activeSessionCount).toBe(2);
  });

  it("accepts ChatOptions with media paths", async () => {
    // Create a fake media file in the stable mock dir
    const mediaFile = path.join(mockBinDir, "test-photo.png");
    fs.writeFileSync(mediaFile, "fake-png-data");
    const client = new ClaudeClient({ claudeBin: mockClaudePath, workingDir: TEST_STATE_DIR });
    const response = await client.chat("acct1", "user@im.wechat", {
      text: "look at this",
      mediaPaths: [mediaFile],
      mediaTypes: ["image/png"],
    });
    // Mock script echoes args, should contain both text and file path
    expect(response.text).toContain("look at this");
  });

  it("handles missing media file gracefully", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaudePath, workingDir: TEST_STATE_DIR });
    const response = await client.chat("acct1", "user@im.wechat", {
      text: "text only",
      mediaPaths: ["/nonexistent/file.png"],
      mediaTypes: ["image/png"],
    });
    // Should still work, media path is just noted in prompt
    expect(response.text).toContain("text only");
  });
});
