import { loadConfig } from "./config.js";
import { resolveAccount, listAccountIds } from "./auth/accounts.js";
import { startQrLogin, waitForQrLogin, displayQRCode } from "./auth/login-qr.js";
import { restoreContextTokens } from "./messaging/inbound.js";
import { monitorWeixin } from "./monitor/monitor.js";
import { ClaudeClient } from "./claude-client.js";
import { logger } from "./util/logger.js";
import { execSync } from "node:child_process";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];

  if (command === "login") {
    await runLogin();
    return;
  }

  if (command === "start") {
    await runStart();
    return;
  }

  if (command === "setup") {
    runSetup(args[1]);
    return;
  }

  printHelp();
}

function printHelp(): void {
  console.log(`
claude-weixin-bridge - Bridge WeChat iLink to Claude Code

Usage:
  cwb login          Scan QR code to login with WeChat
  cwb start          Start the bridge (polls WeChat, responds via Claude Code)
  cwb setup          Install tool dependencies (OCR, file conversion, PDF, etc.)
  cwb setup check    Check which tools are installed
  cwb help           Show this help

Requirements:
  claude CLI must be installed and authenticated (run 'claude' once to login).

Environment:
  BRIDGE_STATE_DIR    Optional. State directory (default: ~/.claude-weixin-bridge)
  BRIDGE_CONFIG       Optional. Path to config.json
  LOG_LEVEL           Optional. DEBUG, INFO, WARN, ERROR (default: INFO)

Config (~/.claude-weixin-bridge/config.json):
  {
    "systemPrompt": "System prompt for Claude (global default)",
    "claudeBin": "claude",
    "workingDir": "/default/project/path",
    "allowedUsers": [],
    "accounts": {
      "<bot-account-id>": {
        "workingDir": "/path/to/project-for-this-bot",
        "systemPrompt": "Custom prompt for this bot",
        "allowedUsers": ["user1@im.wechat"]
      }
    }
  }

Multiple WeChat accounts share one Claude Code instance.
Each account can have its own working directory (codebase) and system prompt.
Conversations are fully isolated: account + user + session directory.
`);
}

async function runLogin(): Promise<void> {
  console.log("Starting WeChat QR code login...\n");
  const startResult = await startQrLogin();

  if (!startResult.qrcodeUrl) {
    console.error(`Failed: ${startResult.message}`);
    process.exit(1);
  }

  console.log(startResult.message);
  await displayQRCode(startResult.qrcodeUrl);
  console.log("");

  const waitResult = await waitForQrLogin({ sessionKey: startResult.sessionKey, timeoutMs: 480_000 });

  if (waitResult.connected) {
    console.log(`\n✅ ${waitResult.message}`);
    console.log(`   Account ID: ${waitResult.accountId}`);
    console.log(`   Run 'cwb start' to begin the bridge.`);
  } else {
    console.error(`\n❌ ${waitResult.message}`);
    process.exit(1);
  }
}

async function runStart(): Promise<void> {
  const config = loadConfig();

  const accountIds = listAccountIds();
  if (accountIds.length === 0) {
    console.error("Error: No WeChat accounts configured.");
    console.error("  Run 'cwb login' first to scan QR code.");
    process.exit(1);
  }

  // Build per-account working dir map
  const accountWorkingDirs: Record<string, string> = {};
  for (const accountId of accountIds) {
    const accountCfg = config.accounts[accountId];
    if (accountCfg?.workingDir) {
      accountWorkingDirs[accountId] = accountCfg.workingDir;
    }
  }

  console.log(`claude-weixin-bridge starting...`);
  console.log(`  Claude CLI: ${config.claudeBin}`);
  console.log(`  Default working dir: ${config.workingDir}`);
  console.log(`  Accounts (${accountIds.length}):`);
  for (const accountId of accountIds) {
    const accountCfg = config.accounts[accountId];
    const workDir = accountWorkingDirs[accountId] || config.workingDir;
    const prompt = accountCfg?.systemPrompt ? " (custom prompt)" : "";
    const users = accountCfg?.allowedUsers?.length
      ? ` allowed: ${accountCfg.allowedUsers.join(", ")}`
      : config.allowedUsers.length
        ? ` allowed: ${config.allowedUsers.join(", ")}`
        : " allowed: all";
    console.log(`    ${accountId} → ${workDir}${prompt}${users}`);
  }

  const claudeClient = new ClaudeClient({
    systemPrompt: config.systemPrompt,
    claudeBin: config.claudeBin,
    workingDir: config.workingDir,
    accountWorkingDirs,
  });

  const abortController = new AbortController();

  process.on("SIGINT", () => {
    console.log("\nShutting down...");
    abortController.abort();
  });
  process.on("SIGTERM", () => {
    abortController.abort();
  });

  const monitors = accountIds.map(async (accountId) => {
    const account = resolveAccount(accountId);
    if (!account.configured) {
      console.error(`  Account ${accountId} is not configured (no token). Skipping.`);
      return;
    }

    // Merge account-level config with global config
    const accountCfg = config.accounts[accountId];
    const mergedConfig = {
      ...config,
      ...(accountCfg?.systemPrompt ? { systemPrompt: accountCfg.systemPrompt } : {}),
      ...(accountCfg?.allowedUsers ? { allowedUsers: accountCfg.allowedUsers } : {}),
    };

    restoreContextTokens(accountId);
    console.log(`  Starting monitor for ${accountId} (${account.baseUrl})`);

    try {
      await monitorWeixin({
        baseUrl: account.baseUrl,
        cdnBaseUrl: account.cdnBaseUrl,
        token: account.token,
        accountId: account.accountId,
        config: mergedConfig,
        claudeClient,
        abortSignal: abortController.signal,
      });
    } catch (err) {
      if ((err as Error).message !== "aborted") {
        logger.error(`Monitor for ${accountId} crashed: ${String(err)}`);
        console.error(`  Monitor for ${accountId} crashed: ${String(err)}`);
      }
    }
  });

  await Promise.allSettled(monitors);
  console.log("All monitors stopped.");
}

function runSetup(subcommand?: string): void {
  const tools = [
    { name: "tesseract", check: "tesseract --version", desc: "OCR" },
    { name: "libreoffice", check: "libreoffice --version", desc: "File conversion" },
    { name: "pdftotext", check: "pdftotext -v 2>&1", desc: "PDF text extraction" },
  ];

  if (subcommand === "check") {
    console.log("Checking tool dependencies...\n");
    for (const tool of tools) {
      try {
        execSync(tool.check, { timeout: 5000, stdio: "pipe" });
        console.log(`  ✅ ${tool.name} (${tool.desc}) — installed`);
      } catch {
        console.log(`  ❌ ${tool.name} (${tool.desc}) — not found`);
      }
    }
    return;
  }

  console.log("Installing tool dependencies...\n");
  console.log("Please install the following tools manually:\n");
  for (const tool of tools) {
    console.log(`  ${tool.name} — ${tool.desc}`);
  }
  console.log("\nRun 'cwb setup check' to verify installation.");
}

main().catch((err) => {
  console.error(`Fatal error: ${String(err)}`);
  process.exit(1);
});
