import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { StreamingMarkdownFilter } from "../src/messaging/markdown-filter.js";
import {
  weixinMessageToMsgContext, isMediaItem,
  setContextToken, getContextToken, restoreContextTokens,
  type WeixinMsgContext,
} from "../src/messaging/inbound.js";
import type { WeixinMessage, MessageItem } from "../src/api/types.js";
import { MessageItemType } from "../src/api/types.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const TEST_STATE_DIR = path.join(os.tmpdir(), `cwb-p3-test-${Date.now()}`);
const originalEnv = process.env.BRIDGE_STATE_DIR;

describe("StreamingMarkdownFilter", () => {
  it("passes through plain text unchanged", () => {
    const f = new StreamingMarkdownFilter();
    expect(f.feed("Hello World") + f.flush()).toBe("Hello World");
  });

  it("passes through code fences", () => {
    const f = new StreamingMarkdownFilter();
    const input = "```js\nconsole.log('hi');\n```\nDone";
    expect(f.feed(input) + f.flush()).toBe(input);
  });

  it("strips image syntax", () => {
    const f = new StreamingMarkdownFilter();
    const result = f.feed("before ![alt](http://example.com/img.png) after") + f.flush();
    expect(result).toBe("before  after");
  });

  it("strips H5/H6 headings but keeps content", () => {
    const f = new StreamingMarkdownFilter();
    const result = f.feed("##### heading text\n") + f.flush();
    expect(result).toBe("heading text\n");
  });

  it("passes through bold markers for non-CJK content", () => {
    const f = new StreamingMarkdownFilter();
    const result = f.feed("**bold**") + f.flush();
    expect(result).toBe("**bold**");
  });

  it("strips italic markers around CJK content", () => {
    const f = new StreamingMarkdownFilter();
    const result = f.feed("*你好*") + f.flush();
    expect(result).toBe("你好");
  });

  it("passes through horizontal rules", () => {
    const f = new StreamingMarkdownFilter();
    const result = f.feed("---\n") + f.flush();
    expect(result).toBe("---\n");
  });

  it("handles streaming input in chunks", () => {
    const f = new StreamingMarkdownFilter();
    let out = f.feed("Hello ");
    out += f.feed("**wor");
    out += f.feed("ld**!");
    out += f.flush();
    expect(out).toBe("Hello **world**!");
  });
});

describe("Inbound message parsing", () => {
  it("extracts text body from WeixinMessage", () => {
    const msg: WeixinMessage = {
      from_user_id: "user1@im.wechat",
      to_user_id: "bot@im.bot",
      item_list: [{ type: MessageItemType.TEXT, text_item: { text: "Hello!" } }],
      context_token: "ctx-token-123",
    };
    const ctx = weixinMessageToMsgContext(msg, "my-account");
    expect(ctx.Body).toBe("Hello!");
    expect(ctx.From).toBe("user1@im.wechat");
    expect(ctx.To).toBe("user1@im.wechat");
    expect(ctx.AccountId).toBe("my-account");
    expect(ctx.context_token).toBe("ctx-token-123");
  });

  it("handles voice-to-text messages", () => {
    const msg: WeixinMessage = {
      from_user_id: "user1@im.wechat",
      item_list: [{
        type: MessageItemType.VOICE,
        voice_item: { text: "语音转文字内容", media: { aes_key: "abc" } },
      }],
    };
    const ctx = weixinMessageToMsgContext(msg, "acct");
    expect(ctx.Body).toBe("语音转文字内容");
  });

  it("handles quoted messages", () => {
    const msg: WeixinMessage = {
      from_user_id: "user1@im.wechat",
      item_list: [{
        type: MessageItemType.TEXT,
        text_item: { text: "回复内容" },
        ref_msg: { title: "原始消息", message_item: { type: MessageItemType.TEXT, text_item: { text: "被引用" } } },
      }],
    };
    const ctx = weixinMessageToMsgContext(msg, "acct");
    expect(ctx.Body).toContain("引用");
    expect(ctx.Body).toContain("回复内容");
  });

  it("handles empty message", () => {
    const msg: WeixinMessage = { from_user_id: "user1@im.wechat" };
    const ctx = weixinMessageToMsgContext(msg, "acct");
    expect(ctx.Body).toBe("");
    expect(ctx.MediaPath).toBeUndefined();
  });

  it("handles message with media options", () => {
    const msg: WeixinMessage = { from_user_id: "user1@im.wechat" };
    const ctx = weixinMessageToMsgContext(msg, "acct", { decryptedPicPath: "/tmp/photo.jpg" });
    expect(ctx.MediaPath).toBe("/tmp/photo.jpg");
    expect(ctx.MediaType).toBe("image/*");
  });
});

describe("isMediaItem", () => {
  it("returns true for media types", () => {
    expect(isMediaItem({ type: MessageItemType.IMAGE })).toBe(true);
    expect(isMediaItem({ type: MessageItemType.VIDEO })).toBe(true);
    expect(isMediaItem({ type: MessageItemType.FILE })).toBe(true);
    expect(isMediaItem({ type: MessageItemType.VOICE })).toBe(true);
  });

  it("returns false for text type", () => {
    expect(isMediaItem({ type: MessageItemType.TEXT })).toBe(false);
  });
});

describe("Context token store", () => {
  beforeEach(() => { process.env.BRIDGE_STATE_DIR = TEST_STATE_DIR; });
  afterEach(() => {
    process.env.BRIDGE_STATE_DIR = originalEnv;
    fs.rmSync(TEST_STATE_DIR, { recursive: true, force: true });
  });

  it("stores and retrieves context tokens", () => {
    setContextToken("acct1", "user1@im.wechat", "token-abc");
    expect(getContextToken("acct1", "user1@im.wechat")).toBe("token-abc");
  });

  it("returns undefined for unknown tokens", () => {
    expect(getContextToken("acct1", "unknown@im.wechat")).toBeUndefined();
  });

  it("persists and restores tokens across instances", () => {
    setContextToken("acct2", "user2@im.wechat", "token-xyz");
    // Restore should load from disk
    restoreContextTokens("acct2");
    expect(getContextToken("acct2", "user2@im.wechat")).toBe("token-xyz");
  });
});
