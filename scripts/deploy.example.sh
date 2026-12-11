#!/usr/bin/env bash
# 复制为项目根目录的 deploy.sh 后填写真实值；deploy.sh 已被 .gitignore 忽略。
# 首次部署请先按 docs/deploy.md 完成用户、数据库、.env 和 systemd 配置。
set -euo pipefail

PROJECT="${PROJECT:-$(cd "$(dirname "$0")/.." && pwd)}"
SERVER="${SERVER:-root@YOUR_SERVER_IP}"
KEY="${KEY:-$HOME/.ssh/your-key.pem}"
REMOTE="${REMOTE:-/srv/keban}"
SERVICE="${SERVICE:-keban}"
DOMAIN="${DOMAIN:-https://YOUR_DOMAIN}"

cd "$PROJECT"

echo "========================================"
echo "       我爱上课 Deployment"
echo "========================================"

echo "[1/5] Checking local build..."
npm run build

echo "[2/5] Synchronizing project files..."
rsync -az --delete \
  -e "ssh -i $KEY" \
  --exclude node_modules \
  --exclude .git \
  --exclude '.env*' \
  --exclude .local-data \
  --exclude .memsearch \
  --exclude dist \
  --exclude server/uploads \
  --exclude migration \
  --exclude '*.pem' \
  --exclude '*.log' \
  --exclude deploy.sh \
  ./ "$SERVER:$REMOTE/"

echo "[3/5] Preparing server environment..."
ssh -i "$KEY" "$SERVER" "REMOTE='$REMOTE' SERVICE='$SERVICE' bash -s" <<'REMOTE_SCRIPT'
set -euo pipefail
cd "$REMOTE"
chown -R keban:keban "$REMOTE"

echo "[4/5] Installing dependencies and building..."
runuser -u keban -- env \
  HOME=/home/keban \
  PATH=/opt/node22/bin:/usr/local/bin:/usr/bin:/bin \
  bash -c 'npm ci && npm run build'

echo "[5/5] Restarting service..."
systemctl restart "$SERVICE"
sleep 3
systemctl is-active "$SERVICE"
curl -fsS --retry 5 --retry-connrefused \
  http://127.0.0.1:3001/api/health

REMOTE_SCRIPT

echo "========================================"
echo "Deployment completed successfully!"
echo "Website: $DOMAIN"
echo "========================================"
