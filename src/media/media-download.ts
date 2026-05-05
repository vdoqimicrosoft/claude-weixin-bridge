import type { WeixinInboundMediaOpts } from "../messaging/inbound.js";
import { logger } from "../util/logger.js";
import { getMimeFromFilename } from "./mime.js";
import { downloadAndDecryptBuffer, downloadPlainCdnBuffer } from "../cdn/pic-decrypt.js";
import { silkToWav } from "./silk-transcode.js";
import type { WeixinMessage } from "../api/types.js";
import { MessageItemType } from "../api/types.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function resolveMediaDir(): string {
  return process.env.BRIDGE_STATE_DIR
    ? path.join(process.env.BRIDGE_STATE_DIR, "media", "inbound")
    : path.join(os.homedir(), ".claude-weixin-bridge", "media", "inbound");
}

async function saveMediaBuffer(buf: Buffer, contentType?: string, subdir?: string, originalFilename?: string): Promise<{ path: string }> {
  const dir = subdir ? path.join(resolveMediaDir(), subdir) : resolveMediaDir();
  fs.mkdirSync(dir, { recursive: true });
  const ext = contentType ? `.${contentType.split("/")[1] ?? "bin"}` : ".bin";
  const name = originalFilename ?? `media-${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`;
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, buf);
  return { path: filePath };
}

export async function downloadMediaFromItem(
  item: WeixinMessage["item_list"] extends (infer T)[] | undefined ? T : never,
  deps: { cdnBaseUrl: string; log: (msg: string) => void; errLog: (msg: string) => void; label: string },
): Promise<WeixinInboundMediaOpts> {
  const { cdnBaseUrl, log, errLog, label } = deps;
  const result: WeixinInboundMediaOpts = {};

  if (item.type === MessageItemType.IMAGE) {
    const img = item.image_item;
    if (!img?.media?.encrypt_query_param && !img?.media?.full_url) return result;
    const aesKeyBase64 = img.aeskey ? Buffer.from(img.aeskey, "hex").toString("base64") : img.media.aes_key;
    try {
      const buf = aesKeyBase64
        ? await downloadAndDecryptBuffer(img.media.encrypt_query_param ?? "", aesKeyBase64, cdnBaseUrl, `${label} image`, img.media.full_url)
        : await downloadPlainCdnBuffer(img.media.encrypt_query_param ?? "", cdnBaseUrl, `${label} image-plain`, img.media.full_url);
      const saved = await saveMediaBuffer(buf, undefined, "inbound");
      result.decryptedPicPath = saved.path;
    } catch (err) {
      logger.error(`${label} image download/decrypt failed: ${String(err)}`);
      errLog(`weixin ${label} image download/decrypt failed: ${String(err)}`);
    }
  } else if (item.type === MessageItemType.VOICE) {
    const voice = item.voice_item;
    if ((!voice?.media?.encrypt_query_param && !voice?.media?.full_url) || !voice?.media?.aes_key) return result;
    try {
      const silkBuf = await downloadAndDecryptBuffer(voice.media.encrypt_query_param ?? "", voice.media.aes_key, cdnBaseUrl, `${label} voice`, voice.media.full_url);
      const wavBuf = await silkToWav(silkBuf);
      if (wavBuf) {
        const saved = await saveMediaBuffer(wavBuf, "audio/wav", "inbound");
        result.decryptedVoicePath = saved.path;
        result.voiceMediaType = "audio/wav";
      } else {
        const saved = await saveMediaBuffer(silkBuf, "audio/silk", "inbound");
        result.decryptedVoicePath = saved.path;
        result.voiceMediaType = "audio/silk";
      }
    } catch (err) {
      logger.error(`${label} voice download/transcode failed: ${String(err)}`);
      errLog(`weixin ${label} voice download/transcode failed: ${String(err)}`);
    }
  } else if (item.type === MessageItemType.FILE) {
    const fileItem = item.file_item;
    if ((!fileItem?.media?.encrypt_query_param && !fileItem?.media?.full_url) || !fileItem?.media?.aes_key) return result;
    try {
      const buf = await downloadAndDecryptBuffer(fileItem.media.encrypt_query_param ?? "", fileItem.media.aes_key, cdnBaseUrl, `${label} file`, fileItem.media.full_url);
      const mime = getMimeFromFilename(fileItem.file_name ?? "file.bin");
      const saved = await saveMediaBuffer(buf, mime, "inbound", fileItem.file_name ?? undefined);
      result.decryptedFilePath = saved.path;
      result.fileMediaType = mime;
    } catch (err) {
      logger.error(`${label} file download failed: ${String(err)}`);
      errLog(`weixin ${label} file download failed: ${String(err)}`);
    }
  } else if (item.type === MessageItemType.VIDEO) {
    const videoItem = item.video_item;
    if ((!videoItem?.media?.encrypt_query_param && !videoItem?.media?.full_url) || !videoItem?.media?.aes_key) return result;
    try {
      const buf = await downloadAndDecryptBuffer(videoItem.media.encrypt_query_param ?? "", videoItem.media.aes_key, cdnBaseUrl, `${label} video`, videoItem.media.full_url);
      const saved = await saveMediaBuffer(buf, "video/mp4", "inbound");
      result.decryptedVideoPath = saved.path;
    } catch (err) {
      logger.error(`${label} video download failed: ${String(err)}`);
      errLog(`weixin ${label} video download failed: ${String(err)}`);
    }
  }

  return result;
}
