import { spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { logger } from "./util/logger.js";

export type ChatOptions = {
  /** Text message from user */
  text: string;
  /** Local paths to media files (images, PDFs, audio, video) */
  mediaPaths?: string[];
  /** MIME types corresponding to mediaPaths (e.g. "image/png", "audio/wav") */
  mediaTypes?: string[];
};

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);

export type ClaudeResponse = {
  text: string;
};

type UserSession = {
  dir: string;
  turnCount: number;
};

export class ClaudeClient {
  private sessions = new Map<string, UserSession>();
  private systemPrompt: string;
  private claudeBin: string;
  private defaultWorkingDir: string;
  private sessionsDir: string;
  private accountWorkingDirs = new Map<string, string>();
  private queues = new Map<string, Promise<ClaudeResponse>>();

  constructor(opts: {
    systemPrompt?: string;
    claudeBin?: string;
    workingDir?: string;
    accountWorkingDirs?: Record<string, string>;
  }) {
    this.systemPrompt = opts.systemPrompt || "你是一个友好且乐于助人的AI助手，通过微信与用户交流。请用简洁自然的中文回复。";
    this.claudeBin = opts.claudeBin || "claude";
    this.defaultWorkingDir = opts.workingDir || process.cwd();
    this.sessionsDir = path.join(
      process.env.BRIDGE_STATE_DIR?.trim() || path.join(os.homedir(), ".claude-weixin-bridge"),
      "sessions",
    );
    if (opts.accountWorkingDirs) {
      for (const [accountId, dir] of Object.entries(opts.accountWorkingDirs)) {
        this.accountWorkingDirs.set(accountId, dir);
      }
    }

    this.verifyClaudeCli().then(ok => {
      if (!ok) logger.error("claude CLI not found in PATH. The bridge will not work.");
    });
  }

  private async verifyClaudeCli(): Promise<boolean> {
    return new Promise(resolve => {
      const child = spawn(this.claudeBin, ["--version"], { timeout: 5000, stdio: "pipe" });
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    });
  }

  private sessionKey(accountId: string, userId: string): string {
    return `${accountId}:${userId}`;
  }

  private getOrCreateSession(accountId: string, userId: string): UserSession {
    const key = this.sessionKey(accountId, userId);
    let session = this.sessions.get(key);
    if (!session) {
      const safeAccount = accountId.replace(/[\\/:*?"<>|]/g, "_");
      const safeUser = userId.replace(/[\\/:*?"<>|]/g, "_");
      const dir = path.join(this.sessionsDir, safeAccount, safeUser);
      fs.mkdirSync(dir, { recursive: true });
      session = { dir, turnCount: 0 };
      this.sessions.set(key, session);
      logger.info(`claude: created session dir=${dir} for account=${accountId} user=${userId}`);
    }
    return session;
  }

  /**
   * Separate image paths (passed as native file args to Claude CLI for multimodal)
   * from other media (referenced as text descriptions since Claude can't process them natively).
   */
  private buildPrompt(opts: ChatOptions): { textPrompt: string; imagePaths: string[] } {
    const parts: string[] = [];
    const imagePaths: string[] = [];

    if (opts.mediaPaths && opts.mediaPaths.length > 0) {
      for (let i = 0; i < opts.mediaPaths.length; i++) {
        const p = opts.mediaPaths[i];
        const mime = opts.mediaTypes?.[i] || "application/octet-stream";
        if (!fs.existsSync(p)) {
          logger.warn(`claude: media file not found: ${p}`);
          continue;
        }
        const ext = path.extname(p).toLowerCase();
        if (mime.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) {
          imagePaths.push(p);
        } else if (mime.startsWith("audio/") || [".wav", ".mp3", ".ogg", ".silk"].includes(ext)) {
          parts.push(`[用户发了一段语音/音频，文件路径: ${p}]`);
        } else if (mime.startsWith("video/") || [".mp4", ".mov", ".webm"].includes(ext)) {
          parts.push(`[用户发了一段视频，文件路径: ${p}]`);
        } else {
          parts.push(`[用户发了一个文件，文件路径: ${p}]`);
        }
      }
    }

    if (opts.text.trim()) {
      parts.push(opts.text.trim());
    }

    return { textPrompt: parts.join("\n"), imagePaths };
  }

  private invokeOnce(accountId: string, userId: string, opts: ChatOptions): Promise<ClaudeResponse> {
    const session = this.getOrCreateSession(accountId, userId);
    const isFirstMessage = session.turnCount === 0;
    session.turnCount++;

    const workingDir = this.accountWorkingDirs.get(accountId) || this.defaultWorkingDir;
    const { textPrompt, imagePaths } = this.buildPrompt(opts);

    logger.info(`claude: invoking CLI for account=${accountId} user=${userId} turn=${session.turnCount} input=${textPrompt.length} chars images=${imagePaths.length} otherMedia=${(opts.mediaPaths?.length ?? 0) - imagePaths.length} cwd=${workingDir}`);

    const args = [
      "--print",
      "--output-format", "text",
      "--system-prompt", this.systemPrompt,
      "--dangerously-skip-permissions",
    ];

    // Allow Claude to access media file directories
    if (opts.mediaPaths && opts.mediaPaths.length > 0) {
      const dirs = new Set<string>();
      for (const p of opts.mediaPaths) {
        const dir = path.dirname(p);
        if (fs.existsSync(dir)) dirs.add(dir);
      }
      for (const dir of dirs) {
        args.push(`--add-dir=${dir}`);
      }
    }

    if (!isFirstMessage) {
      args.push("--continue");
    }

    // Pass image paths as separate args so Claude CLI treats them as multimodal input
    for (const imgPath of imagePaths) {
      args.push(imgPath);
    }

    args.push(textPrompt);

    return new Promise<ClaudeResponse>((resolve, reject) => {
      const child = spawn(this.claudeBin, args, {
        cwd: workingDir,
        env: { ...process.env },
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
      child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

      const timeout = setTimeout(() => {
        child.kill("SIGTERM");
        reject(new Error("Claude CLI timeout (600s)"));
      }, 600_000);

      child.on("error", (err) => {
        clearTimeout(timeout);
        logger.error(`claude: spawn error for account=${accountId} user=${userId}: ${String(err)}`);
        reject(new Error(`Claude CLI spawn error: ${err.message}`));
      });

      child.on("close", (code) => {
        clearTimeout(timeout);

        if (stderr.trim()) {
          logger.debug(`claude stderr for account=${accountId} user=${userId}: ${stderr.trim().slice(0, 500)}`);
        }

        const text = stdout.trim();

        if (code !== 0 && !text) {
          const errMsg = stderr.trim() || `exit code ${code}`;
          logger.error(`claude: error for account=${accountId} user=${userId}: ${errMsg}`);
          reject(new Error(`Claude CLI error: ${errMsg}`));
          return;
        }

        if (!text) {
          logger.warn(`claude: empty response for account=${accountId} user=${userId}`);
          resolve({ text: "(empty response)" });
          return;
        }

        logger.info(`claude: response for account=${accountId} user=${userId} (${text.length} chars)`);
        resolve({ text });
      });
    });
  }

  async chat(accountId: string, userId: string, textOrOpts: string | ChatOptions): Promise<ClaudeResponse> {
    const opts: ChatOptions = typeof textOrOpts === "string" ? { text: textOrOpts } : textOrOpts;
    const key = this.sessionKey(accountId, userId);
    const prev = this.queues.get(key) || Promise.resolve({ text: "" } as ClaudeResponse);
    const next = prev.then(
      () => this.invokeOnce(accountId, userId, opts),
      () => this.invokeOnce(accountId, userId, opts),
    );
    this.queues.set(key, next.catch(() => ({ text: "" } as ClaudeResponse)));
    return next;
  }

  clearConversation(accountId: string, userId: string): void {
    const key = this.sessionKey(accountId, userId);
    const session = this.sessions.get(key);
    if (session) {
      try { fs.rmSync(session.dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    this.sessions.delete(key);
    this.queues.delete(key);
    logger.info(`claude: cleared session for account=${accountId} user=${userId}`);
  }

  get activeSessionCount(): number {
    return this.sessions.size;
  }
}
