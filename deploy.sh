#!/usr/bin/env bash
set -euo pipefail

# ── Claude WeChat Bridge - Ubuntu 一键部署脚本 ──

PROJECT_DIR="/opt/claude-weixin-bridge"
SERVICE_USER="ubuntu"

echo "=== 1/5 安装 Node.js 22 ==="
if command -v node &>/dev/null && [[ "$(node -v)" == v22.* ]]; then
  echo "Node.js 22 已安装: $(node -v)"
else
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
  echo "Node.js 安装完成: $(node -v)"
fi

echo "=== 2/5 安装项目依赖并构建 ==="
cd "$PROJECT_DIR"
npm install
npm run build

echo "=== 3/5 安装 Claude Code CLI ==="
if command -v claude &>/dev/null; then
  echo "Claude Code CLI 已安装: $(claude --version)"
else
  npm install -g @anthropic-ai/claude-code
  echo "Claude Code CLI 安装完成"
fi

echo "=== 4/5 配置 systemd 服务 ==="
cat > /tmp/claude-weixin-bridge.service <<EOF
[Unit]
Description=Claude WeChat Bridge
After=network.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$PROJECT_DIR
ExecStart=/usr/bin/node dist/main.js start
Restart=on-failure
RestartSec=5
Environment=LOG_LEVEL=INFO

[Install]
WantedBy=multi-user.target
EOF
sudo mv /tmp/claude-weixin-bridge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable claude-weixin-bridge

echo "=== 5/5 启动服务 ==="
sudo systemctl start claude-weixin-bridge

echo ""
echo "✅ 部署完成！"
echo ""
echo "常用命令："
echo "  查看日志:  sudo journalctl -u claude-weixin-bridge -f"
echo "  重启服务:  sudo systemctl restart claude-weixin-bridge"
echo "  停止服务:  sudo systemctl stop claude-weixin-bridge"
echo ""
echo "⚠️  首次使用需绑定微信："
echo "  npm run login   # 在项目目录下执行，扫码绑定"
