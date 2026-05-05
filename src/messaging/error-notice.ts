import { logger } from "../util/logger.js";
import { sendMessageWeixin } from "./send.js";

export async function sendWeixinErrorNotice(params: {
  to: string; contextToken: string | undefined; message: string;
  baseUrl: string; token?: string; errLog: (m: string) => void;
}): Promise<void> {
  if (!params.contextToken) {
    logger.warn(`sendWeixinErrorNotice: no contextToken for to=${params.to}, sending without context`);
  }
  try {
    await sendMessageWeixin({ to: params.to, text: params.message, opts: {
      baseUrl: params.baseUrl, token: params.token, contextToken: params.contextToken,
    }});
  } catch (err) {
    params.errLog(`[weixin] sendWeixinErrorNotice failed to=${params.to}: ${String(err)}`);
  }
}
