import { describe, it, expect } from "vitest";
import { sanitizeBotAgent, buildBaseInfo, setBotAgent } from "../src/api/api.js";

describe("API: buildClientVersion (implicit via buildBaseInfo)", () => {
  it("buildBaseInfo returns correct channel_version", () => {
    const info = buildBaseInfo();
    expect(info.channel_version).toBe("0.1.0");
  });
});

describe("API: sanitizeBotAgent edge cases", () => {
  it("returns default for null", () => {
    expect(sanitizeBotAgent(null as unknown as string)).toBe("ClaudeWeixinBridge/0.1.0");
  });

  it("returns default for whitespace-only input", () => {
    expect(sanitizeBotAgent("   ")).toBe("ClaudeWeixinBridge/0.1.0");
  });

  it("accepts valid product token with comment", () => {
    expect(sanitizeBotAgent("MyBot/1.0.0 (test=true)")).toBe("MyBot/1.0.0 (test=true)");
  });

  it("drops invalid product token without comment", () => {
    expect(sanitizeBotAgent("InvalidToken")).toBe("ClaudeWeixinBridge/0.1.0");
  });

  it("handles multiple valid tokens", () => {
    const result = sanitizeBotAgent("BotA/1.0 BotB/2.0");
    expect(result).toContain("BotA/1.0");
    expect(result).toContain("BotB/2.0");
  });

  it("handles token with split comment (parentheses across spaces)", () => {
    const result = sanitizeBotAgent("MyBot/1.0 (region=cn env=prod)");
    expect(result).toContain("MyBot/1.0");
    expect(result).toContain("region=cn env=prod");
  });

  it("handles very long input by truncating", () => {
    const longInput = "A/1.0 ".repeat(100).trim();
    const result = sanitizeBotAgent(longInput);
    expect(Buffer.byteLength(result, "utf-8")).toBeLessThanOrEqual(256);
  });

  it("accepts tokens with dots and underscores", () => {
    expect(sanitizeBotAgent("My_Bot/1.0.0-beta")).toBe("My_Bot/1.0.0-beta");
  });
});

describe("API: setBotAgent", () => {
  it("sets custom bot agent used by buildBaseInfo", () => {
    setBotAgent("CustomAgent/2.0");
    const info = buildBaseInfo();
    expect(info.bot_agent).toBe("CustomAgent/2.0");
    // Reset
    setBotAgent(undefined);
  });

  it("resets to default when set to undefined", () => {
    setBotAgent("CustomAgent/2.0");
    setBotAgent(undefined);
    const info = buildBaseInfo();
    expect(info.bot_agent).toBe("ClaudeWeixinBridge/0.1.0");
  });
});
