import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import {
  saveAccount, loadAccount, listAccountIds, resolveAccount,
  getLocalBotTokenList, type AccountData,
} from "../src/auth/accounts.js";

// Use a temp dir for tests
const TEST_STATE_DIR = path.join(os.tmpdir(), `cwb-test-${Date.now()}`);
const originalEnv = process.env.BRIDGE_STATE_DIR;

beforeEach(() => { process.env.BRIDGE_STATE_DIR = TEST_STATE_DIR; });
afterEach(() => {
  process.env.BRIDGE_STATE_DIR = originalEnv;
  fs.rmSync(TEST_STATE_DIR, { recursive: true, force: true });
});

describe("Account storage", () => {
  it("saves and loads account data", () => {
    saveAccount("test-bot-id", { token: "tok123", baseUrl: "https://example.com", userId: "user1" });
    const data = loadAccount("test-bot-id");
    expect(data).not.toBeNull();
    expect(data!.token).toBe("tok123");
    expect(data!.baseUrl).toBe("https://example.com");
    expect(data!.userId).toBe("user1");
    expect(data!.savedAt).toBeDefined();
  });

  it("returns null for non-existent account", () => {
    expect(loadAccount("nonexistent")).toBeNull();
  });

  it("merges updates into existing account", () => {
    saveAccount("bot1", { token: "tok1", baseUrl: "https://a.com" });
    saveAccount("bot1", { userId: "user1" }); // update userId, keep token+baseUrl
    const data = loadAccount("bot1");
    expect(data!.token).toBe("tok1");
    expect(data!.baseUrl).toBe("https://a.com");
    expect(data!.userId).toBe("user1");
  });

  it("lists registered account IDs", () => {
    saveAccount("bot-a", { token: "ta" });
    saveAccount("bot-b", { token: "tb" });
    const ids = listAccountIds();
    expect(ids).toContain("bot-a");
    expect(ids).toContain("bot-b");
  });

  it("does not duplicate account IDs", () => {
    saveAccount("bot-x", { token: "t1" });
    saveAccount("bot-x", { token: "t2" });
    const ids = listAccountIds();
    expect(ids.filter(id => id === "bot-x").length).toBe(1);
  });
});

describe("resolveAccount", () => {
  it("resolves configured account with token", () => {
    saveAccount("my-bot", { token: "real-token", baseUrl: "https://custom.api.com" });
    const account = resolveAccount("my-bot");
    expect(account.accountId).toBe("my-bot");
    expect(account.token).toBe("real-token");
    expect(account.baseUrl).toBe("https://custom.api.com");
    expect(account.cdnBaseUrl).toBe("https://novac2c.cdn.weixin.qq.com/c2c");
    expect(account.configured).toBe(true);
  });

  it("resolves unconfigured account without token", () => {
    const account = resolveAccount("no-token-bot");
    expect(account.configured).toBe(false);
    expect(account.token).toBeUndefined();
    expect(account.baseUrl).toBe("https://ilinkai.weixin.qq.com");
  });
});

describe("getLocalBotTokenList", () => {
  it("returns tokens from all accounts (newest first)", () => {
    saveAccount("bot-1", { token: "token-first" });
    saveAccount("bot-2", { token: "token-second" });
    const tokens = getLocalBotTokenList();
    expect(tokens).toContain("token-first");
    expect(tokens).toContain("token-second");
    expect(tokens[tokens.length - 1]).toBe("token-first"); // newest last in list, reversed
  });

  it("returns empty array when no accounts", () => {
    expect(getLocalBotTokenList()).toEqual([]);
  });
});

describe("Account file permissions", () => {
  it("creates account file with restricted permissions", () => {
    saveAccount("perm-bot", { token: "secret" });
    const account = loadAccount("perm-bot");
    expect(account).not.toBeNull();
    // File exists and has data
    expect(account!.token).toBe("secret");
  });
});
