import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { WeixinMessage } from "../src/api/types.js";
import { MessageItemType, MessageType, MessageState } from "../src/api/types.js";
import { StreamingMarkdownFilter } from "../src/messaging/markdown-filter.js";
import { weixinMessageToMsgContext, setContextToken, getContextToken } from "../src/messaging/inbound.js";
import { ClaudeClient } from "../src/claude-client.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const TEST_STATE_DIR = path.join(os.tmpdir(), `cwb-p5-test-${Date.now()}`);
const originalEnv = process.env.BRIDGE_STATE_DIR;

beforeEach(() => { process.env.BRIDGE_STATE_DIR = TEST_STATE_DIR; });
afterEach(() => {
  process.env.BRIDGE_STATE_DIR = originalEnv;
  fs.rmSync(TEST_STATE_DIR, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Integration: WeixinMessage → context → Claude (echo mock) → filtered reply
// ---------------------------------------------------------------------------

describe("Full message processing pipeline (mocked)", () => {
  it("converts WeixinMessage → MsgContext → Claude input → filtered reply", async () => {
    // 1. Simulate inbound WeixinMessage
    const inbound: WeixinMessage = {
      seq: 100,
      message_id: 200,
      from_user_id: "alice@im.wechat",
      to_user_id: "bot@im.bot",
      create_time_ms: Date.now(),
      context_token: "ctx-abc-123",
      message_type: 1,
      message_state: 0,
      item_list: [{ type: MessageItemType.TEXT, text_item: { text: "你好，帮我写个 hello world" } }],
    };

    // 2. Extract context
    const ctx = weixinMessageToMsgContext(inbound, "my-bot-account");
    expect(ctx.Body).toBe("你好，帮我写个 hello world");
    expect(ctx.From).toBe("alice@im.wechat");
    expect(ctx.context_token).toBe("ctx-abc-123");

    // 3. Store context token
    setContextToken("my-bot-account", "alice@im.wechat", ctx.context_token!);
    expect(getContextToken("my-bot-account", "alice@im.wechat")).toBe("ctx-abc-123");

    // 4. Call Claude (mock with echo)
    // Create mock claude script
    const mockBinDir = path.join(TEST_STATE_DIR, "mock-bin");
    fs.mkdirSync(mockBinDir, { recursive: true });
    const mockClaude = path.join(mockBinDir, "mock-claude");
    fs.writeFileSync(mockClaude, `#!/bin/bash\necho "Mock: $@"\n`, "utf-8");
    fs.chmodSync(mockClaude, 0o755);
    const client = new ClaudeClient({ claudeBin: mockClaude, workingDir: TEST_STATE_DIR });
    const response = await client.chat("my-bot-account", "alice@im.wechat", ctx.Body);
    expect(response.text).toContain("你好，帮我写个 hello world");

    // 5. Filter markdown on a more realistic Claude response
    const claudeResponse = "好的！这是一个 **Python** 的 hello world：\n```python\nprint('Hello, World!')\n```\n祝你编程愉快！";
    const filter = new StreamingMarkdownFilter();
    const filtered = filter.feed(claudeResponse) + filter.flush();
    expect(filtered).toContain("```python");
    expect(filtered).toContain("**Python**");

    // 6. Verify outbound message structure
    const outboundReq = {
      msg: {
        from_user_id: "",
        to_user_id: ctx.From,
        client_id: `cwb:${Date.now()}-abc12345`,
        message_type: MessageType.BOT,
        message_state: MessageState.FINISH,
        item_list: [{ type: MessageItemType.TEXT, text_item: { text: filtered } }],
        context_token: ctx.context_token,
      },
    };
    expect(outboundReq.msg.to_user_id).toBe("alice@im.wechat");
    expect(outboundReq.msg.context_token).toBe("ctx-abc-123");
    expect(outboundReq.msg.message_type).toBe(MessageType.BOT);
    expect(outboundReq.msg.message_state).toBe(MessageState.FINISH);
  });

  it("handles voice message with text transcription", () => {
    const inbound: WeixinMessage = {
      from_user_id: "bob@im.wechat",
      item_list: [{
        type: MessageItemType.VOICE,
        voice_item: { text: "今天天气怎么样", media: { aes_key: "abc" } },
      }],
      context_token: "ctx-voice-1",
    };
    const ctx = weixinMessageToMsgContext(inbound, "acct");
    expect(ctx.Body).toBe("今天天气怎么样");
    expect(ctx.context_token).toBe("ctx-voice-1");
  });
});

// ---------------------------------------------------------------------------
// Claude Code subprocess integration
// ---------------------------------------------------------------------------

describe("Claude subprocess integration", () => {
  const mockBinDir = path.join(TEST_STATE_DIR, "mock-bin");
  const mockClaude = path.join(mockBinDir, "mock-claude");

  beforeEach(() => {
    fs.mkdirSync(mockBinDir, { recursive: true });
    fs.writeFileSync(mockClaude, `#!/bin/bash\necho "OK: $@"\n`, "utf-8");
    fs.chmodSync(mockClaude, 0o755);
  });

  it("maintains separate sessions per user", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaude, workingDir: TEST_STATE_DIR });
    await client.chat("acct1", "alice@im.wechat", "hello alice");
    await client.chat("acct1", "bob@im.wechat", "hello bob");
    expect(client.activeSessionCount).toBe(2);
  });

  it("reuses session for same user across calls", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaude, workingDir: TEST_STATE_DIR });
    await client.chat("acct1", "alice@im.wechat", "first message");
    await client.chat("acct1", "alice@im.wechat", "second message");
    expect(client.activeSessionCount).toBe(1);
  });

  it("isolates same user across different bot accounts", async () => {
    const client = new ClaudeClient({ claudeBin: mockClaude, workingDir: TEST_STATE_DIR });
    await client.chat("bot-a", "alice@im.wechat", "from bot A");
    await client.chat("bot-b", "alice@im.wechat", "from bot B");
    expect(client.activeSessionCount).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Markdown filter edge cases for WeChat compatibility
// ---------------------------------------------------------------------------

describe("Markdown filter WeChat compatibility", () => {
  it("filters out image syntax from Claude code responses", () => {
    const f = new StreamingMarkdownFilter();
    const input = "Here is a diagram:\n![architecture](https://example.com/img.png)\nAnd more text.";
    const result = f.feed(input) + f.flush();
    expect(result).not.toContain("![");
    expect(result).toContain("Here is a diagram:");
  });

  it("preserves code blocks which are useful in WeChat", () => {
    const f = new StreamingMarkdownFilter();
    const input = "Try this:\n```\nnpm install\n```\nDone.";
    expect(f.feed(input) + f.flush()).toBe(input);
  });

  it("handles Chinese text mixed with markdown", () => {
    const f = new StreamingMarkdownFilter();
    const result = f.feed("这是一个*重要*的提示") + f.flush();
    expect(result).toBe("这是一个重要的提示");
  });

  it("handles multi-line streaming correctly", () => {
    const f = new StreamingMarkdownFilter();
    let out = "";
    for (const chunk of ["# Title\n", "This is **bold** text.\n", "```\ncode block\n```\n"]) {
      out += f.feed(chunk);
    }
    out += f.flush();
    expect(out).toContain("code block");
    expect(out).toContain("**bold**");
  });
});

// ---------------------------------------------------------------------------
// Error scenario handling
// ---------------------------------------------------------------------------

describe("Error scenarios", () => {
  it("handles WeixinMessage with empty item_list", () => {
    const msg: WeixinMessage = { from_user_id: "user@im.wechat", item_list: [] };
    const ctx = weixinMessageToMsgContext(msg, "acct");
    expect(ctx.Body).toBe("");
  });

  it("handles WeixinMessage with no context_token", () => {
    const msg: WeixinMessage = {
      from_user_id: "user@im.wechat",
      item_list: [{ type: MessageItemType.TEXT, text_item: { text: "no context" } }],
    };
    const ctx = weixinMessageToMsgContext(msg, "acct");
    expect(ctx.context_token).toBeUndefined();
  });

  it("handles quoted media message", () => {
    const msg: WeixinMessage = {
      from_user_id: "user@im.wechat",
      item_list: [{
        type: MessageItemType.TEXT,
        text_item: { text: "看看这张图" },
        ref_msg: { message_item: { type: MessageItemType.IMAGE, image_item: { media: { aes_key: "abc" } } } },
      }],
    };
    const ctx = weixinMessageToMsgContext(msg, "acct");
    expect(ctx.Body).toBe("看看这张图");
  });

  it("reports error when claude binary is missing", async () => {
    const client = new ClaudeClient({ claudeBin: "/no/such/binary", workingDir: TEST_STATE_DIR });
    await expect(client.chat("user@im.wechat", "test")).rejects.toThrow();
  });
});
