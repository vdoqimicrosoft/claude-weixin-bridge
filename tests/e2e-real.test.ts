/**
 * End-to-end test using the real `claude` CLI.
 * Skipped automatically if claude CLI is not available.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { ClaudeClient } from "../src/claude-client.js";
import { StreamingMarkdownFilter } from "../src/messaging/markdown-filter.js";
import { weixinMessageToMsgContext, setContextToken, getContextToken } from "../src/messaging/inbound.js";
import type { WeixinMessage } from "../src/api/types.js";
import { MessageItemType } from "../src/api/types.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execSync } from "node:child_process";

const E2E_DIR = path.join(os.tmpdir(), `cwb-e2e-${Date.now()}`);
let claudeAvailable = false;

try {
  execSync("claude --version", { timeout: 5000, stdio: "pipe" });
  claudeAvailable = true;
} catch {
  claudeAvailable = false;
}

const describeIf = claudeAvailable ? describe : describe.skip;

beforeAll(() => {
  fs.mkdirSync(E2E_DIR, { recursive: true });
});

describeIf("E2E: Real Claude CLI", { timeout: 180_000, sequential: true }, () => {
  const client = new ClaudeClient({
    claudeBin: "claude",
    workingDir: E2E_DIR,
    accountWorkingDirs: {
      "bot-alpha": path.join(E2E_DIR, "project-alpha"),
      "bot-beta": path.join(E2E_DIR, "project-beta"),
    },
  });

  // Create per-account project dirs with a file to read
  beforeAll(() => {
    fs.mkdirSync(path.join(E2E_DIR, "project-alpha"), { recursive: true });
    fs.mkdirSync(path.join(E2E_DIR, "project-beta"), { recursive: true });
    fs.writeFileSync(
      path.join(E2E_DIR, "project-alpha", "info.txt"),
      "This is project Alpha. Color: red.",
    );
    fs.writeFileSync(
      path.join(E2E_DIR, "project-beta", "info.txt"),
      "This is project Beta. Color: blue.",
    );

    // Create test media files
    const mediaDir = path.join(E2E_DIR, "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    // Simple 1x1 red PNG
    const pngHeader = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
      "base64",
    );
    fs.writeFileSync(path.join(mediaDir, "test-red.png"), pngHeader);
    fs.writeFileSync(path.join(mediaDir, "test-notes.txt"), "Meeting notes: discuss Q3 roadmap. Action items: Alice prepares slides.");
  });

  it("account A: first message gets a response", async () => {
    const response = await client.chat("bot-alpha", "tester@im.wechat", "Say exactly: ALPHA_HELLO");
    expect(response.text).toContain("ALPHA_HELLO");
  });

  it("account A: --continue retains context", async () => {
    const response = await client.chat("bot-alpha", "tester@im.wechat", "What did I ask you to say last time? Reply with exactly that word, nothing else.");
    expect(response.text).toContain("ALPHA_HELLO");
  });

  it("account B: independent conversation", async () => {
    const response = await client.chat("bot-beta", "tester@im.wechat", "Say exactly: BETA_HELLO");
    expect(response.text).toContain("BETA_HELLO");
  });

  it("account B: --continue retains its own context (not A's)", async () => {
    const response = await client.chat("bot-beta", "tester@im.wechat", "What did I ask you to say last time? Reply with exactly that word, nothing else.");
    expect(response.text).toContain("BETA_HELLO");
    expect(response.text).not.toContain("ALPHA");
  });

  it("account A can read its own project files", async () => {
    const response = await client.chat("bot-alpha", "tester@im.wechat", "Read the file info.txt and tell me the color. Reply with just the color word.");
    expect(response.text.toLowerCase()).toContain("red");
  });

  it("account B can read its own project files", async () => {
    const response = await client.chat("bot-beta", "tester@im.wechat", "Read the file info.txt and tell me the color. Reply with just the color word.");
    expect(response.text.toLowerCase()).toContain("blue");
  });

  it("different users on same account are isolated", async () => {
    await client.chat("bot-alpha", "user-x@im.wechat", "Remember the secret code: XRAY77");
    const response = await client.chat("bot-alpha", "user-y@im.wechat", "Do you know any secret code? If not, say NO_CODE");
    // user-y should NOT see user-x's conversation
    expect(response.text).not.toContain("XRAY77");
  });

  it("text + image media: Claude reads image file", async () => {
    const imagePath = path.join(E2E_DIR, "media", "test-red.png");
    expect(fs.existsSync(imagePath)).toBe(true);

    const response = await client.chat("bot-alpha", "media-tester@im.wechat", {
      text: "请用中文回答：这张图片的主要颜色是什么？只回答颜色词。",
      mediaPaths: [imagePath],
      mediaTypes: ["image/png"],
    });
    // Claude should see the red 1x1 pixel image and answer "red" or "红色"
    expect(response.text.toLowerCase()).toMatch(/red|红/);
  });

  it("text + document media: Claude reads text file", async () => {
    const docPath = path.join(E2E_DIR, "media", "test-notes.txt");
    expect(fs.existsSync(docPath)).toBe(true);

    const response = await client.chat("bot-alpha", "media-tester2@im.wechat", {
      text: "请用中文回答：这个文件里提到的action items是什么？",
      mediaPaths: [docPath],
      mediaTypes: ["text/plain"],
    });
    expect(response.text).toContain("slides");
  });

  it("media only (no text): Claude handles it", async () => {
    const imagePath = path.join(E2E_DIR, "media", "test-red.png");
    const response = await client.chat("bot-alpha", "media-only@im.wechat", {
      text: "",
      mediaPaths: [imagePath],
      mediaTypes: ["image/png"],
    });
    // Should get some response even without explicit text
    expect(response.text.length).toBeGreaterThan(0);
  });
});

describe("E2E: Full message pipeline with real Claude", { timeout: 180_000, sequential: true }, () => {
  it("processes a WeixinMessage end-to-end", async () => {
    if (!claudeAvailable) return;

    const inbound: WeixinMessage = {
      from_user_id: "e2e-user@im.wechat",
      to_user_id: "bot@im.bot",
      create_time_ms: Date.now(),
      context_token: "e2e-ctx-token",
      item_list: [{ type: MessageItemType.TEXT, text_item: { text: "Say exactly: PIPELINE_OK" } }],
    };

    // Parse
    const ctx = weixinMessageToMsgContext(inbound, "e2e-account");
    expect(ctx.Body).toBe("Say exactly: PIPELINE_OK");

    // Store context
    setContextToken("e2e-account", "e2e-user@im.wechat", ctx.context_token!);
    expect(getContextToken("e2e-account", "e2e-user@im.wechat")).toBe("e2e-ctx-token");

    // Claude
    const pipelineClient = new ClaudeClient({ claudeBin: "claude", workingDir: E2E_DIR });
    const response = await pipelineClient.chat("e2e-account", "e2e-user@im.wechat", ctx.Body);

    // Markdown filter
    const f = new StreamingMarkdownFilter();
    const filtered = f.feed(response.text) + f.flush();

    expect(filtered).toContain("PIPELINE_OK");
    // Verify no image syntax leaked through
    expect(filtered).not.toMatch(/!\[.*\]\(http/);
  });
});
