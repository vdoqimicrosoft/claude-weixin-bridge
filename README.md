# Claude WeChat Bridge

基于 [@tencent-weixin/openclaw-weixin](https://github.com/tencent-weixin/openclaw-weixin) 改造，将微信 iLink 协议桥接到 Claude Code，实现微信消息与 Claude 的双向通信。

## 本地运行（5 分钟上手）

### 1. 安装依赖

确保已安装 Node.js >= 22：

```bash
node -v   # 确认版本 >= 22
```

克隆项目并安装：

```bash
git clone <repo-url> claude-weixin-bridge
cd claude-weixin-bridge
npm install
```

### 2. 安装 Claude Code CLI

```bash
npm install -g @anthropic-ai/claude-code
claude auth login    # 浏览器登录 Anthropic 账号
claude --version     # 确认可用
```

> 需要有效的 Anthropic API 订阅（Max / Pro / Team 均可）。

### 3. 构建

```bash
npm run build
```

### 4. 绑定微信

```bash
npm run login
```

终端会显示二维码，用微信扫码 → 手机确认 → 登录成功。

### 5. 启动桥接

```bash
npm start
```

现在用微信给绑定的账号发消息，Claude 会自动回复。

---

## 所有命令

| 命令 | 说明 |
|------|------|
| `npm start` | 启动桥接服务 |
| `npm run login` | 微信扫码登录/绑定新账号 |
| `npm run setup` | 安装外部工具依赖（OCR、文件转换等） |
| `npm run build` | 编译 TypeScript |
| `npm run clean` | 清理构建产物 |
| `npm run typecheck` | 类型检查（不输出文件） |
| `npm test` | 运行全部测试 |
| `npm run test:watch` | 监听模式运行测试 |

### 开发模式（改代码无需重新构建）

```bash
npm run dev:login    # 开发模式下登录
npm run dev:start    # 开发模式下启动
```

### 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `BRIDGE_STATE_DIR` | 状态数据根目录 | `~/.claude-weixin-bridge` |
| `BRIDGE_CONFIG` | 配置文件路径 | `~/.claude-weixin-bridge/config.json` |
| `LOG_LEVEL` | 日志级别（DEBUG/INFO/WARN/ERROR） | `INFO` |
| `LOG_DIR` | 日志文件目录 | `~/.claude-weixin-bridge/logs` |

---

## 多微信账号绑定

项目原生支持多账号，每个账号可独立配置工作目录和系统提示词。

### 绑定多个账号

多次执行 `npm run login`，每个微信号各自扫码绑定。所有账号信息存储在：

```
~/.claude-weixin-bridge/weixin/accounts.json       # 账号 ID 列表
~/.claude-weixin-bridge/weixin/accounts/<id>.json   # 单个账号的 token 数据
```

### 多账号配置

在 `~/.claude-weixin-bridge/config.json` 中按账号 ID 设置独立配置：

```json
{
  "accounts": {
    "<bot-account-id>": {
      "workingDir": "/path/to/project-for-this-bot",
      "systemPrompt": "此账号的自定义系统提示词",
      "allowedUsers": ["user1@im.wechat"]
    }
  }
}
```

- `workingDir`：该账号对应的 Claude 工作目录（代码库路径）
- `systemPrompt`：该账号的 Claude 系统提示词（未设置则使用全局默认）
- `allowedUsers`：允许使用此账号的微信用户白名单（空列表表示允许所有用户）

---

## 部署到 Ubuntu 服务器

### 一键部署（推荐）

上传项目后，执行 `deploy.sh` 即可自动完成安装、构建、启动：

```bash
cd /opt/claude-weixin-bridge
bash deploy.sh
```

首次部署后需绑定微信：

```bash
npm run login
```

服务已配置开机自启，服务器重启后自动运行。

---

### 手动部署

如果不使用一键脚本，可按以下步骤操作：

1. **安装 Node.js 22**

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
```

2. **上传项目**

```bash
# 在本地打包（排除 node_modules）
tar czf claude-weixin-bridge.tar.gz --exclude=node_modules .
# 上传到服务器
scp claude-weixin-bridge.tar.gz user@server:/opt/
# 在服务器上解压
ssh user@server "mkdir -p /opt/claude-weixin-bridge && cd /opt && tar xzf claude-weixin-bridge.tar.gz -C /opt/claude-weixin-bridge"
```

3. **构建项目**

```bash
cd /opt/claude-weixin-bridge
npm install
npm run build
```

4. **安装 Claude Code CLI 并认证**

```bash
npm install -g @anthropic-ai/claude-code
```

认证方式二选一：

- **方式 A：浏览器登录**（需要 GUI）
  ```bash
  claude auth login
  ```

- **方式 B：API Key**（服务器推荐）
  ```bash
  export ANTHROPIC_API_KEY=sk-ant-xxx
  ```
  将 Key 写入环境变量即可，无需浏览器。

> 需要有效的 Anthropic 订阅（Max / Pro / Team 均可）。

5. **绑定微信账号**

```bash
npm run login
```

在终端中扫描二维码完成绑定。多账号同样多次执行 `npm run login` 即可。

6. **配置 systemd 服务**

创建 `/etc/systemd/system/claude-weixin-bridge.service`：

```ini
[Unit]
Description=Claude WeChat Bridge
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/claude-weixin-bridge
ExecStart=/usr/bin/node dist/main.js start
Restart=on-failure
RestartSec=5
Environment=LOG_LEVEL=INFO

[Install]
WantedBy=multi-user.target
```

启动服务：

```bash
sudo systemctl daemon-reload
sudo systemctl enable claude-weixin-bridge
sudo systemctl start claude-weixin-bridge
```

查看日志：

```bash
sudo journalctl -u claude-weixin-bridge -f
```
