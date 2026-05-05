import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { logger, setLogLevel } from "../src/util/logger.js";

const TEST_LOG_DIR = path.join(os.tmpdir(), `cwb-log-test-${Date.now()}`);
const originalLogDir = process.env.LOG_DIR;
const originalLevel = process.env.LOG_LEVEL;

describe("Logger", () => {
  beforeEach(() => {
    process.env.LOG_DIR = TEST_LOG_DIR;
    process.env.LOG_LEVEL = "DEBUG";
    setLogLevel("DEBUG");
    // Ensure test log dir exists before logger tries to write
    fs.mkdirSync(TEST_LOG_DIR, { recursive: true });
  });

  afterEach(() => {
    process.env.LOG_DIR = originalLogDir;
    process.env.LOG_LEVEL = originalLevel;
    if (originalLogDir === undefined) delete process.env.LOG_DIR;
    if (originalLevel === undefined) delete process.env.LOG_LEVEL;
    try { fs.rmSync(TEST_LOG_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it("writes log entries as JSON lines", () => {
    logger.info("test info message");
    const logFile = logger.getLogFilePath();
    expect(fs.existsSync(logFile)).toBe(true);
    const content = fs.readFileSync(logFile, "utf-8");
    const lines = content.trim().split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const entry = JSON.parse(lines[lines.length - 1]);
    expect(entry["1"]).toContain("test info message");
    expect(entry._meta.logLevelName).toBe("INFO");
  });

  it("includes hostname in metadata", () => {
    logger.info("hostname test");
    const logFile = logger.getLogFilePath();
    const content = fs.readFileSync(logFile, "utf-8");
    const entry = JSON.parse(content.trim().split("\n").pop()!);
    expect(entry._meta.hostname).toBeDefined();
  });

  it("respects log level filtering", () => {
    setLogLevel("ERROR");
    logger.info("should be filtered");
    logger.error("should appear");
    setLogLevel("DEBUG");

    const logFile = logger.getLogFilePath();
    const content = fs.readFileSync(logFile, "utf-8");
    const lines = content.trim().split("\n").filter(l => l.trim());
    const lastEntry = JSON.parse(lines[lines.length - 1]);
    expect(lastEntry["1"]).toContain("should appear");
    expect(lastEntry._meta.logLevelName).toBe("ERROR");
  });

  it("setLogLevel throws on invalid level", () => {
    expect(() => setLogLevel("INVALID")).toThrow("Invalid log level");
  });

  it("withAccount creates a child logger", () => {
    const childLog = logger.withAccount("my-bot-account");
    childLog.info("child message");
    const logFile = childLog.getLogFilePath();
    const content = fs.readFileSync(logFile, "utf-8");
    const entry = JSON.parse(content.trim().split("\n").pop()!);
    expect(entry["0"]).toContain("my-bot-account");
    expect(entry["1"]).toContain("[my-bot-account]");
  });

  it("getLogFilePath contains bridge prefix and date", () => {
    const logPath = logger.getLogFilePath();
    expect(logPath).toMatch(/bridge-\d{4}-\d{2}-\d{2}\.log$/);
    expect(logPath).toContain(TEST_LOG_DIR);
  });

  it("writes debug and warn entries", () => {
    logger.debug("debug msg");
    logger.warn("warn msg");
    const logFile = logger.getLogFilePath();
    const content = fs.readFileSync(logFile, "utf-8");
    const lines = content.trim().split("\n").filter(l => l.trim());
    expect(lines.length).toBeGreaterThanOrEqual(2);
  });
});
