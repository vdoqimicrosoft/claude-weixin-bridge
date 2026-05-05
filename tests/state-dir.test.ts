import { describe, it, expect, beforeEach, afterEach } from "vitest";
import path from "node:path";
import os from "node:os";
import { resolveStateDir } from "../src/storage/state-dir.js";

const originalEnv = process.env.BRIDGE_STATE_DIR;

describe("resolveStateDir", () => {
  afterEach(() => {
    process.env.BRIDGE_STATE_DIR = originalEnv;
  });

  it("returns default path when env not set", () => {
    delete process.env.BRIDGE_STATE_DIR;
    const dir = resolveStateDir();
    expect(dir).toBe(path.join(os.homedir(), ".claude-weixin-bridge"));
  });

  it("returns env value when set", () => {
    process.env.BRIDGE_STATE_DIR = "/tmp/custom-state";
    expect(resolveStateDir()).toBe("/tmp/custom-state");
  });

  it("trims whitespace from env value", () => {
    process.env.BRIDGE_STATE_DIR = "  /tmp/trimmed  ";
    expect(resolveStateDir()).toBe("/tmp/trimmed");
  });

  it("falls back to default for empty env", () => {
    process.env.BRIDGE_STATE_DIR = "";
    const dir = resolveStateDir();
    expect(dir).toBe(path.join(os.homedir(), ".claude-weixin-bridge"));
  });
});
