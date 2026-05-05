import os from "node:os";
import path from "node:path";

export function resolveStateDir(): string {
  return (
    process.env.BRIDGE_STATE_DIR?.trim() ||
    path.join(os.homedir(), ".claude-weixin-bridge")
  );
}
