import { describe, it, expect } from "vitest";
import { encryptAesEcb, decryptAesEcb, aesEcbPaddedSize } from "../src/cdn/aes-ecb.js";
import { buildCdnDownloadUrl, buildCdnUploadUrl } from "../src/cdn/cdn-url.js";
import { sanitizeBotAgent, buildBaseInfo } from "../src/api/api.js";
import { getMimeFromFilename, getExtensionFromMime } from "../src/media/mime.js";
import { generateId, tempFileName } from "../src/util/random.js";
import { truncate, redactToken, redactBody, redactUrl } from "../src/util/redact.js";

describe("CDN AES-128-ECB", () => {
  it("encrypts and decrypts roundtrip", () => {
    const key = Buffer.from("0123456789abcdef", "utf-8"); // 16 bytes
    const plaintext = Buffer.from("Hello, WeChat bridge! This is a test message.", "utf-8");
    const encrypted = encryptAesEcb(plaintext, key);
    const decrypted = decryptAesEcb(encrypted, key);
    expect(decrypted.toString("utf-8")).toBe(plaintext.toString("utf-8"));
  });

  it("handles empty-ish input", () => {
    const key = Buffer.from("abcdef0123456789", "utf-8");
    const plaintext = Buffer.from("a", "utf-8");
    const encrypted = encryptAesEcb(plaintext, key);
    expect(encrypted.length).toBe(16); // PKCS7 padded to 16
    const decrypted = decryptAesEcb(encrypted, key);
    expect(decrypted.toString("utf-8")).toBe("a");
  });

  it("computes padded size correctly", () => {
    expect(aesEcbPaddedSize(0)).toBe(16);
    expect(aesEcbPaddedSize(1)).toBe(16);
    expect(aesEcbPaddedSize(15)).toBe(16);
    expect(aesEcbPaddedSize(16)).toBe(32);
    expect(aesEcbPaddedSize(100)).toBe(112);
    expect(aesEcbPaddedSize(1024)).toBe(1040);
  });
});

describe("CDN URL construction", () => {
  const cdnBase = "https://novac2c.cdn.weixin.qq.com/c2c";

  it("builds download URL", () => {
    const url = buildCdnDownloadUrl("abc123", cdnBase);
    expect(url).toBe(`${cdnBase}/download?encrypted_query_param=abc123`);
  });

  it("builds upload URL", () => {
    const url = buildCdnUploadUrl({ cdnBaseUrl: cdnBase, uploadParam: "param1", filekey: "key1" });
    expect(url).toContain("/upload?");
    expect(url).toContain("encrypted_query_param=param1");
    expect(url).toContain("filekey=key1");
  });
});

describe("botAgent sanitization", () => {
  it("returns default for empty input", () => {
    expect(sanitizeBotAgent("")).toBe("ClaudeWeixinBridge/0.1.0");
    expect(sanitizeBotAgent(undefined)).toBe("ClaudeWeixinBridge/0.1.0");
  });

  it("accepts valid product tokens", () => {
    expect(sanitizeBotAgent("MyBot/1.2.0")).toBe("MyBot/1.2.0");
    expect(sanitizeBotAgent("MyBot/1.2.0 (region=cn)")).toBe("MyBot/1.2.0 (region=cn)");
  });

  it("drops invalid tokens", () => {
    expect(sanitizeBotAgent("invalid")).toBe("ClaudeWeixinBridge/0.1.0");
  });

  it("builds baseInfo", () => {
    const info = buildBaseInfo();
    expect(info.channel_version).toBe("0.1.0");
    expect(info.bot_agent).toBeDefined();
  });
});

describe("MIME type mapping", () => {
  it("maps common extensions", () => {
    expect(getMimeFromFilename("photo.png")).toBe("image/png");
    expect(getMimeFromFilename("doc.pdf")).toBe("application/pdf");
    expect(getMimeFromFilename("video.mp4")).toBe("video/mp4");
    expect(getMimeFromFilename("archive.zip")).toBe("application/zip");
  });

  it("returns octet-stream for unknown", () => {
    expect(getMimeFromFilename("file.xyz")).toBe("application/octet-stream");
  });

  it("maps MIME to extension", () => {
    expect(getExtensionFromMime("image/png")).toBe(".png");
    expect(getExtensionFromMime("video/mp4")).toBe(".mp4");
  });
});

describe("ID generation", () => {
  it("generates prefixed IDs", () => {
    const id = generateId("test");
    expect(id).toMatch(/^test:\d+-[0-9a-f]{8}$/);
  });

  it("generates temp file names", () => {
    const name = tempFileName("weixin", ".png");
    expect(name).toMatch(/^weixin-\d+-[0-9a-f]{8}\.png$/);
  });
});

describe("Redaction utilities", () => {
  it("truncates long strings", () => {
    expect(truncate("short", 10)).toBe("short");
    const long = "a".repeat(300);
    const result = truncate(long, 10);
    expect(result).toContain("…(len=300)");
  });

  it("redacts tokens", () => {
    expect(redactToken(undefined)).toBe("(none)");
    expect(redactToken("abc")).toBe("****(len=3)");
    expect(redactToken("abcdefghijklmnop")).toContain("abcdef…");
  });

  it("redacts sensitive fields in JSON bodies", () => {
    const body = JSON.stringify({ context_token: "secret123", text: "hello" });
    const redacted = redactBody(body);
    expect(redacted).not.toContain("secret123");
    expect(redacted).toContain("<redacted>");
  });

  it("redacts URL query strings", () => {
    const url = "https://example.com/path?token=secret&foo=bar";
    expect(redactUrl(url)).not.toContain("secret");
    expect(redactUrl(url)).toContain("<redacted>");
  });
});
