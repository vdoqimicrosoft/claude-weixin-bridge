import { describe, it, expect } from "vitest";
import { buildCdnDownloadUrl, buildCdnUploadUrl, ENABLE_CDN_URL_FALLBACK } from "../src/cdn/cdn-url.js";

describe("CDN URL edge cases", () => {
  const cdnBase = "https://novac2c.cdn.weixin.qq.com/c2c";

  describe("ENABLE_CDN_URL_FALLBACK", () => {
    it("is true by default", () => {
      expect(ENABLE_CDN_URL_FALLBACK).toBe(true);
    });
  });

  describe("buildCdnDownloadUrl", () => {
    it("encodes special characters in encryptedQueryParam", () => {
      const url = buildCdnDownloadUrl("abc=123&foo=bar", cdnBase);
      expect(url).toContain("encrypted_query_param=abc%3D123%26foo%3Dbar");
    });

    it("handles base64-like params", () => {
      const param = "AQIDBAUGBwgJ/+abcdef==";
      const url = buildCdnDownloadUrl(param, cdnBase);
      expect(url).toContain("encrypted_query_param=");
      expect(url).toContain(cdnBase);
      expect(url).toContain("/download?");
    });

    it("handles empty param", () => {
      const url = buildCdnDownloadUrl("", cdnBase);
      expect(url).toBe(`${cdnBase}/download?encrypted_query_param=`);
    });
  });

  describe("buildCdnUploadUrl", () => {
    it("builds correct URL with both params", () => {
      const url = buildCdnUploadUrl({ cdnBase, uploadParam: "upload-abc", filekey: "key-123" });
      expect(url).toContain("/upload?");
      expect(url).toContain("encrypted_query_param=upload-abc");
      expect(url).toContain("filekey=key-123");
    });

    it("encodes special characters", () => {
      const url = buildCdnUploadUrl({ cdnBase, uploadParam: "a&b=c", filekey: "k/e y" });
      expect(url).toContain("encrypted_query_param=a%26b%3Dc");
      expect(url).toContain("filekey=k%2Fe%20y");
    });

    it("uses correct base URL", () => {
      const customBase = "https://custom.cdn.example.com";
      const url = buildCdnUploadUrl({ cdnBaseUrl: customBase, uploadParam: "p", filekey: "k" });
      expect(url).toContain("custom.cdn.example.com");
      expect(url).toContain("/upload?");
    });
  });
});
