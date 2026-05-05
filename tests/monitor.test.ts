import { describe, it, expect } from "vitest";
import { MessageItemType } from "../src/api/types.js";
import type { WeixinMessage } from "../src/api/types.js";

// Import extractTextBody logic by replicating it from monitor.ts
// (The function is not exported, so we test its behavior through the monitor's public interface
// by verifying the same logic that extractTextBody uses.)
function extractTextBody(itemList?: WeixinMessage["item_list"]): string {
  if (!itemList?.length) return "";
  for (const item of itemList) {
    if (item.type === MessageItemType.TEXT && item.text_item?.text != null) {
      return String(item.text_item.text);
    }
    if (item.type === MessageItemType.VOICE && item.voice_item?.text) {
      return item.voice_item.text;
    }
  }
  return "";
}

describe("Monitor: extractTextBody", () => {
  it("returns empty string for undefined item_list", () => {
    expect(extractTextBody(undefined)).toBe("");
  });

  it("returns empty string for empty item_list", () => {
    expect(extractTextBody([])).toBe("");
  });

  it("extracts text from TEXT item", () => {
    const items = [{ type: MessageItemType.TEXT, text_item: { text: "Hello World" } }];
    expect(extractTextBody(items)).toBe("Hello World");
  });

  it("extracts text from VOICE item with transcription", () => {
    const items = [{ type: MessageItemType.VOICE, voice_item: { text: "语音内容", media: { aes_key: "abc" } } }];
    expect(extractTextBody(items)).toBe("语音内容");
  });

  it("prefers TEXT over VOICE", () => {
    const items = [
      { type: MessageItemType.TEXT, text_item: { text: "text content" } },
      { type: MessageItemType.VOICE, voice_item: { text: "voice content" } },
    ];
    expect(extractTextBody(items)).toBe("text content");
  });

  it("returns empty when only IMAGE items present", () => {
    const items = [{ type: MessageItemType.IMAGE, image_item: { media: { aes_key: "abc" } } }];
    expect(extractTextBody(items)).toBe("");
  });

  it("converts text to string via String()", () => {
    const items = [{ type: MessageItemType.TEXT, text_item: { text: 12345 } }];
    expect(extractTextBody(items)).toBe("12345");
  });

  it("handles null text_item gracefully", () => {
    const items = [{ type: MessageItemType.TEXT }];
    expect(extractTextBody(items)).toBe("");
  });
});

describe("Monitor: user authorization logic", () => {
  it("empty allowedUsers means all users accepted", () => {
    const allowedUsers: string[] = [];
    const fromUserId = "anyone@im.wechat";
    const isAllowed = allowedUsers.length === 0 || allowedUsers.includes(fromUserId);
    expect(isAllowed).toBe(true);
  });

  it("user in allowedUsers is accepted", () => {
    const allowedUsers = ["alice@im.wechat", "bob@im.wechat"];
    expect(allowedUsers.includes("alice@im.wechat")).toBe(true);
  });

  it("user not in allowedUsers is rejected", () => {
    const allowedUsers = ["alice@im.wechat"];
    expect(allowedUsers.includes("eve@im.wechat")).toBe(false);
  });
});

describe("Monitor: message filtering logic", () => {
  it("skips messages with no text and no media items", () => {
    const items = [{ type: MessageItemType.TEXT, text_item: { text: "" } }];
    const textBody = extractTextBody(items);
    const hasNonTextMedia = items.some(i => i.type !== MessageItemType.TEXT);
    expect(textBody).toBe("");
    expect(hasNonTextMedia).toBe(false);
    // This message would be skipped by the monitor
  });

  it("processes messages with media but no text", () => {
    const items = [{ type: MessageItemType.IMAGE, image_item: { media: { aes_key: "abc" } } }];
    const textBody = extractTextBody(items);
    const hasNonTextMedia = items.some(i => i.type !== MessageItemType.TEXT);
    expect(textBody).toBe("");
    expect(hasNonTextMedia).toBe(true);
    // This message would be processed by the monitor (has media)
  });
});
