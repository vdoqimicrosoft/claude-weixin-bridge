import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import {
  getSyncBufFilePath,
  loadGetUpdatesBuf,
  saveGetUpdatesBuf,
} from "../src/storage/sync-buf.js";

const TEST_STATE_DIR = path.join(os.tmpdir(), `cwb-sync-test-${Date.now()}`);
const originalEnv = process.env.BRIDGE_STATE_DIR;

beforeEach(() => { process.env.BRIDGE_STATE_DIR = TEST_STATE_DIR; });
afterEach(() => {
  process.env.BRIDGE_STATE_DIR = originalEnv;
  fs.rmSync(TEST_STATE_DIR, { recursive: true, force: true });
});

describe("getSyncBufFilePath", () => {
  it("returns path under state dir with .sync.json suffix", () => {
    const p = getSyncBufFilePath("my-bot");
    expect(p).toContain("accounts");
    expect(p).toContain("my-bot.sync.json");
    expect(p).toContain(TEST_STATE_DIR);
  });

  it("returns different paths for different accounts", () => {
    expect(getSyncBufFilePath("bot-a")).not.toBe(getSyncBufFilePath("bot-b"));
  });
});

describe("loadGetUpdatesBuf", () => {
  it("returns undefined when file does not exist", () => {
    expect(loadGetUpdatesBuf("/nonexistent/path/file.json")).toBeUndefined();
  });

  it("returns undefined for file with invalid JSON", () => {
    const dir = path.join(TEST_STATE_DIR, "sync-dir");
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, "bad.json");
    fs.writeFileSync(filePath, "not json at all");
    expect(loadGetUpdatesBuf(filePath)).toBeUndefined();
  });

  it("returns undefined for file without get_updates_buf field", () => {
    const dir = path.join(TEST_STATE_DIR, "sync-dir2");
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, "no-buf.json");
    fs.writeFileSync(filePath, JSON.stringify({ other_field: "value" }));
    expect(loadGetUpdatesBuf(filePath)).toBeUndefined();
  });

  it("returns the buf string from valid file", () => {
    const dir = path.join(TEST_STATE_DIR, "sync-dir3");
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, "valid.json");
    fs.writeFileSync(filePath, JSON.stringify({ get_updates_buf: "abc123==" }));
    expect(loadGetUpdatesBuf(filePath)).toBe("abc123==");
  });
});

describe("saveGetUpdatesBuf", () => {
  it("creates directory and writes file", () => {
    const filePath = path.join(TEST_STATE_DIR, "new-sub", "sync.json");
    saveGetUpdatesBuf(filePath, "buffer-data-here");
    expect(fs.existsSync(filePath)).toBe(true);
    const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    expect(data.get_updates_buf).toBe("buffer-data-here");
  });

  it("overwrites existing file", () => {
    const dir = path.join(TEST_STATE_DIR, "overwrite");
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, "sync.json");
    saveGetUpdatesBuf(filePath, "first");
    saveGetUpdatesBuf(filePath, "second");
    const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    expect(data.get_updates_buf).toBe("second");
  });

  it("round-trips with loadGetUpdatesBuf", () => {
    const filePath = path.join(TEST_STATE_DIR, "roundtrip", "sync.json");
    const buf = Buffer.from("some-binary-data").toString("base64");
    saveGetUpdatesBuf(filePath, buf);
    expect(loadGetUpdatesBuf(filePath)).toBe(buf);
  });
});
