import { describe, it, expect, beforeEach } from "vitest";
import {
  pauseSession,
  isSessionPaused,
  getRemainingPauseMs,
  assertSessionActive,
  SESSION_EXPIRED_ERRCODE,
} from "../src/api/session-guard.js";

describe("session-guard", () => {
  describe("SESSION_EXPIRED_ERRCODE", () => {
    it("is -14", () => {
      expect(SESSION_EXPIRED_ERRCODE).toBe(-14);
    });
  });

  describe("isSessionPaused", () => {
    it("returns false for unknown account", () => {
      expect(isSessionPaused("nonexistent-account")).toBe(false);
    });
  });

  describe("pauseSession + isSessionPaused", () => {
    it("pauses and reports paused", () => {
      pauseSession("test-acct-pause");
      expect(isSessionPaused("test-acct-pause")).toBe(true);
    });
  });

  describe("getRemainingPauseMs", () => {
    it("returns 0 for unknown account", () => {
      expect(getRemainingPauseMs("nonexistent-account")).toBe(0);
    });

    it("returns positive ms for paused account", () => {
      pauseSession("test-acct-remaining");
      const ms = getRemainingPauseMs("test-acct-remaining");
      expect(ms).toBeGreaterThan(0);
      expect(ms).toBeLessThanOrEqual(60 * 60 * 1000);
    });
  });

  describe("assertSessionActive", () => {
    it("does not throw for active account", () => {
      expect(() => assertSessionActive("active-acct")).not.toThrow();
    });

    it("throws for paused account", () => {
      pauseSession("paused-acct");
      expect(() => assertSessionActive("paused-acct")).toThrow(
        `session paused for accountId=paused-acct`,
      );
    });

    it("error message includes errcode -14", () => {
      pauseSession("paused-acct-2");
      try {
        assertSessionActive("paused-acct-2");
      } catch (err) {
        expect((err as Error).message).toContain(String(SESSION_EXPIRED_ERRCODE));
        return;
      }
      expect.unreachable("should have thrown");
    });
  });
});
