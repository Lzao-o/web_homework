# 我爱上课部署到阿里云 ECS（子域名 + 现有网站共存）

目标服务器：`47.104.227.180`  
假设子域名：`kb.example.com`（全文替换成你的真实子域名）  
SSH 私钥：本地 `.pem` 文件  
应用目录：`/srv/keban`  
应用端口：`3001`（如被占用改成 `3101`）  
数据库：MongoDB，库名 `keban`  

> 这份方案的原则：**只新增，不改现有网站**。  
> - 现有网站继续用原来的 Nginx/Apache 配置和默认站点；  
> - 我爱上课用独立子域名 + 独立 server 块；  
> - Node 22 装在 `/opt/node22`，不替换系统 Node；  
> - MongoDB 用独立数据库 `keban`，不碰现有库；  
> - 改完先 `nginx -t`，再 `reload`，不 `restart`。

---

## 0. 先确认 4 件事

### 0.1 域名 DNS

在域名 DNS 服务商（阿里云/DNSPod/Cloudflare）添加：

| 类型 | 主机记录 | 记录值 | TTL |
|---|---|---|---|
| A | `kb` | `47.104.227.180` | 600 |

验证（本地电脑，不是在服务器）：

```bash
dig +short kb.example.com
# 应输出 47.104.227.180
```

如果用了 Cloudflare 代理（橙云），先改成“仅 DNS”，否则 Let's Encrypt 的 HTTP 验证可能失败。

### 0.2 阿里云 ICP 备案

服务器在阿里云中国大陆地域时，域名必须完成 ICP 备案，否则 80/443 可能被运营商/阿里云拦截。  
如果现有网站已经用这个主域名正常访问，子域名一般沿用主域名的备案；到阿里云“ICP 备案”控制台确认即可。

### 0.3 阿里云安全组

ECS 控制台 → 实例 → 安全组 → 入方向，确认：

- `22/tcp`：你的公网 IP（不要长期 `0.0.0.0/0`）
- `80/tcp`：`0.0.0.0/0`
- `443/tcp`：`0.0.0.0/0`

**不要**开放 `3001`、`27017`。应用和数据库都只监听 `127.0.0.1`。

如果系统防火墙也开着，确认 80/443 放行（**不要**为了部署直接 `ufw enable`，先看现有规则）：

```bash
sudo ufw status
sudo firewall-cmd --state 2>/dev/null && sudo firewall-cmd --list-all
# 已启用时按需放行：
# sudo ufw allow 'Nginx Full'
# sudo firewall-cmd --permanent --add-service=http --add-service=https && sudo firewall-cmd --reload
```

### 0.4 先看现有网站是什么

SSH 登录后执行，把输出保存下来：

```bash
cat /etc/os-release
df -h
free -h
ss -lntp | grep -E ':(80|443|3001|27017)\b'
systemctl is-active nginx apache2 httpd 2>/dev/null
nginx -v 2>&1
docker ps --format 'table {{.Names}}\t{{.Ports}}' 2>/dev/null
```

判断：

- 80/443 是 `nginx`：按本文 Nginx 方案；
- 是 `apache2`/`httpd`：按文末 Apache 方案；
- 是 `docker-proxy`：现有网站跑在容器里，**不要停容器**；需要在现有反向代理（Nginx Proxy Manager/Traefik/宝塔）里加站点，或把 80 让给宿主 Nginx；
- 是宝塔面板：直接在面板“网站 → 添加站点 → 反向代理”里加，别手改面板托管的配置。

改 Nginx 前先备份：

```bash
sudo tar -czf /root/nginx-backup-$(date +%F-%H%M).tar.gz /etc/nginx
```

---

## 1. 本地准备

### 1.1 修私钥权限并登录

```bash
chmod 600 ~/Downloads/你的密钥.pem
ssh -i ~/Downloads/你的密钥.pem root@47.104.227.180
```

如果 root 登录被禁，试 `ubuntu@` 或 `ecs-user@`。登录后：

```bash
whoami
sudo -i
```

> `.pem` 只是 SSH 私钥，不是 HTTPS 证书；HTTPS 证书用 Let's Encrypt 另配。

### 1.2 服务器建目录，然后本地打包代码

先在服务器上创建运行用户和目录：

```bash
sudo useradd -m -s /bin/bash keban 2>/dev/null || true
sudo mkdir -p /srv/keban
sudo chown -R keban:keban /srv/keban
```

然后在本地项目目录执行（排除依赖、数据库、上传和密钥）：

```bash
cd /home/lzao/Workspace/Web/web_homework

rsync -avz --progress \
  -e "ssh -i ~/Downloads/你的密钥.pem" \
  --exclude node_modules \
  --exclude .git \
  --exclude .env \
  --exclude .local-data \
  --exclude dist \
  --exclude server/uploads \
  --exclude .memsearch \
  ./ root@47.104.227.180:/srv/keban/
```

如果服务器没有 `rsync`：

```bash
sudo apt-get update && sudo apt-get install -y rsync   # Debian/Ubuntu
# 或 sudo dnf install -y rsync
```

### 1.3 本地导出 MongoDB 和上传文件（要保留现有内容时做）

先确认本地数据库在跑：

```bash
cd /home/lzao/Workspace/Web/web_homework
npm run db:local          # 另开终端；如果已经在跑就跳过
mongosh "mongodb://127.0.0.1:27018/keban" --quiet --eval 'db.runCommand({ping:1})'
```

导出：

```bash
mkdir -p /tmp/keban-deploy
mongodump \
  --uri="mongodb://127.0.0.1:27018" \
  --db=keban \
  --gzip \
  --archive=/tmp/keban-deploy/keban-db.gz

tar -czf /tmp/keban-deploy/keban-uploads.tar.gz \
  -C /home/lzao/Workspace/Web/web_homework \
  server/uploads

scp -i ~/Downloads/你的密钥.pem \
  /tmp/keban-deploy/keban-db.gz \
  /tmp/keban-deploy/keban-uploads.tar.gz \
  root@47.104.227.180:/tmp/
```

**重要**：迁移后管理员密码仍是本地库里原来的密码。`.env` 里的 `ADMIN_PASSWORD` 只在“首次创建站长”时生效，不会覆盖已有站长。  
如果本地站长密码已经忘了，先在本地确认能登录，或者这次干脆空库部署（第 6 步不导入数据）。

---

## 2. 安装 Node 22（不影响系统 Node）

不要 `apt install nodejs`，避免把现有网站依赖的 Node 版本换掉。用独立目录：

```bash
cd /tmp
NODE_VER=v22.14.0          # 可换成 nodejs.org 上最新的 v22 LTS
ARCH=$(uname -m)           # x86_64 或 aarch64
case "$ARCH" in
  x86_64) NODE_ARCH=linux-x64 ;;
  aarch64) NODE_ARCH=linux-arm64 ;;
  *) echo "未知架构: $ARCH"; exit 1 ;;
esac

curl -fsSLO "https://nodejs.org/dist/${NODE_VER}/node-${NODE_VER}-${NODE_ARCH}.tar.xz"
sudo mkdir -p /opt/node22
sudo tar -xJf "node-${NODE_VER}-${NODE_ARCH}.tar.xz" -C /opt/node22 --strip-components=1

/opt/node22/bin/node -v
/opt/node22/bin/npm -v
```

项目要求 `>=22.12.0`，所以 Node 22.14 可用。  
如果服务器是 ARM，`NODE_ARCH=linux-arm64` 已处理。

---

## 3. 安装/复用 MongoDB

### 3.1 先检查是否已有 MongoDB

```bash
mongosh --quiet --eval 'db.runCommand({ping:1})' 2>&1
ss -lntp | grep 27017
```

- 如果已有 MongoDB 在 27017：**不要重装、不要重启现有 mongod、不要随便打开 authorization**；直接复用它，新建 `keban` 库/用户。
- 如果没有：按 3.2 安装。

### 3.2 安装 MongoDB 8.0（Ubuntu/Debian）

```bash
sudo apt-get update
sudo apt-get install -y gnupg curl

curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc \
  | sudo gpg --dearmor -o /usr/share/keyrings/mongodb-server-8.0.gpg

. /etc/os-release
echo "deb [ arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu ${VERSION_CODENAME}/mongodb-org/8.0 multiverse" \
  | sudo tee /etc/apt/sources.list.d/mongodb-org-8.0.list

sudo apt-get update
sudo apt-get install -y mongodb-org
sudo systemctl enable --now mongod
sudo systemctl status mongod --no-pager
```

RHEL / CentOS / Alibaba Cloud Linux 3：

```bash
sudo tee /etc/yum.repos.d/mongodb-org-8.0.repo >/dev/null <<'EOF'
[mongodb-org-8.0]
name=MongoDB Repository
baseurl=https://repo.mongodb.org/yum/redhat/8/mongodb-org/8.0/x86_64/
gpgcheck=1
enabled=1
gpgkey=https://www.mongodb.org/static/pgp/server-8.0.asc
EOF

sudo dnf install -y mongodb-org
sudo systemctl enable --now mongod
```

默认 `bindIp: 127.0.0.1`，不要改成 `0.0.0.0`。

### 3.3 创建数据库账号（新装的 Mongo）

```bash
MONGO_ADMIN_PW=$(openssl rand -hex 16)
APP_DB_PW=$(openssl rand -hex 16)

sudo tee /root/keban-secrets.txt >/dev/null <<EOF
MONGO_ADMIN_PW=$MONGO_ADMIN_PW
APP_DB_PW=$APP_DB_PW
EOF
sudo chmod 600 /root/keban-secrets.txt

# 先建管理员（此时还没开认证）
mongosh --quiet --eval "db.getSiblingDB('admin').createUser({user:'mongoAdmin',pwd:'$MONGO_ADMIN_PW',roles:[{role:'root',db:'admin'}]})"

# 建我爱上课专用用户（readWrite 足够，不需要 root）
mongosh --quiet --eval "db.getSiblingDB('keban').createUser({user:'keban',pwd:'$APP_DB_PW',roles:[{role:'readWrite',db:'keban'}]})"
```

如果服务器已有带认证的 MongoDB，用现有管理员账号建应用用户，例如：

```bash
mongosh "mongodb://管理员:密码@127.0.0.1:27017/admin" --quiet --eval \
"db.getSiblingDB('keban').createUser({user:'keban',pwd:'<APP_DB_PW>',roles:[{role:'readWrite',db:'keban'}]})"
```

### 3.4 开启认证（仅新装实例）

```bash
sudo cp /etc/mongod.conf /etc/mongod.conf.bak

sudo python3 - <<'PY'
from pathlib import Path
p = Path('/etc/mongod.conf')
s = p.read_text()
if 'authorization:' in s:
    s = s.replace('authorization: disabled', 'authorization: enabled')
elif 'security:' in s:
    s = s.replace('security:', 'security:\n  authorization: enabled', 1)
else:
    s = s.rstrip() + '\nsecurity:\n  authorization: enabled\n'
p.write_text(s)
PY

sudo systemctl restart mongod
sudo systemctl status mongod --no-pager
```

验证：

```bash
APP_DB_PW=$(grep '^APP_DB_PW=' /root/keban-secrets.txt | cut -d= -f2)
mongosh "mongodb://keban:${APP_DB_PW}@127.0.0.1:27017/keban?authSource=keban" \
  --quiet --eval 'db.stats().db'
# 输出 keban
```

> 如果现有网站也连这个 MongoDB，**不要**直接打开认证，否则可能把它弄挂。那种情况保持现状，我爱上课用独立库、同实例即可；需要的话再单独加一个 27018 实例。

### 3.5 导入本地数据（要迁移时）

如果刚开了认证，先取回管理员密码（新开 shell 时变量会丢）：

```bash
MONGO_ADMIN_PW=$(grep '^MONGO_ADMIN_PW=' /root/keban-secrets.txt | cut -d= -f2)
```

新装/已开认证的实例：

```bash
mongorestore \
  --uri="mongodb://mongoAdmin:${MONGO_ADMIN_PW}@127.0.0.1:27017/?authSource=admin" \
  --gzip \
  --archive=/tmp/keban-db.gz
```

如果复用现有 **未开认证** 的 MongoDB，则不要带账号：

```bash
mongorestore --uri="mongodb://127.0.0.1:27017" --gzip --archive=/tmp/keban-db.gz
```

上传文件：

```bash
sudo tar -xzf /tmp/keban-uploads.tar.gz -C /srv/keban
sudo chown -R keban:keban /srv/keban/server/uploads
```

如果 `mongorestore` 报版本不兼容（本地是 9.0，服务器 8.0），用 JSON 兜底：

```bash
# 本地导出
for c in users sessions courses tasks entries resources files; do
  mongoexport --uri="mongodb://127.0.0.1:27018" --db=keban --collection=$c --out=/tmp/keban-deploy/$c.json
done
scp -i ~/Downloads/你的密钥.pem /tmp/keban-deploy/*.json root@47.104.227.180:/tmp/

# 服务器导入（已开认证时用管理员 URI；未开认证则去掉账号）
ADMIN_URI="mongodb://mongoAdmin:${MONGO_ADMIN_PW}@127.0.0.1:27017/?authSource=admin"
for c in users sessions courses tasks entries resources files; do
  mongoimport --uri="$ADMIN_URI" --db=keban --collection=$c --file=/tmp/$c.json
done
```

---

## 4. 创建运行用户、上传代码

```bash
sudo useradd -m -s /bin/bash keban 2>/dev/null || true
sudo mkdir -p /srv/keban
sudo chown -R keban:keban /srv/keban
```

本地重新 rsync（如果第 1 步已经传过，可跳过）：

```bash
cd /home/lzao/Workspace/Web/web_homework
rsync -avz --progress \
  -e "ssh -i ~/Downloads/你的密钥.pem" \
  --exclude node_modules --exclude .git --exclude .env \
  --exclude .local-data --exclude dist --exclude server/uploads \
  --exclude .memsearch \
  ./ root@47.104.227.180:/srv/keban/
```

服务器上：

```bash
sudo chown -R keban:keban /srv/keban
sudo -u keban mkdir -p /srv/keban/server/uploads
```

---

## 5. 配置 `.env`

```bash
sudo -u keban nano /srv/keban/.env
```

内容（把 `<...>` 换成真实值）：

```dotenv
MONGODB_URI=mongodb://keban:<APP_DB_PW>@127.0.0.1:27017/keban?authSource=keban
MONGODB_DATABASE=keban

ADMIN_USERNAME=admin
ADMIN_PASSWORD=<新站长密码，或迁移时保留原密码>
COOKIE_SECURE=true
UPLOAD_DIR=/srv/keban/server/uploads

DEEPSEEK_API_KEY=<你的 DeepSeek Key>
DEEPSEEK_MODEL=deepseek-flash

PORT=3001
```

说明：

- `COOKIE_SECURE=true`：HTTPS 配好后必须为 true；如果先用 HTTP 测登录，临时改 false，测完改回。
- `ADMIN_USERNAME` 必须和迁移库里已有的站长用户名一致（通常是 `admin`），否则启动会报“数据库已有另一位站长”。
- 迁移库已有站长时，`ADMIN_PASSWORD` 不生效，登录用原密码。
- 如果 3001 被现有网站占用：改成 `PORT=3101`，后面 Nginx 也改 3101。
- `.env` 不要提交 git：

```bash
sudo chown keban:keban /srv/keban/.env
sudo chmod 600 /srv/keban/.env
```

---

## 6. 安装依赖并构建

```bash
sudo -u keban env \
  HOME=/home/keban \
  PATH=/opt/node22/bin:/usr/local/bin:/usr/bin:/bin \
  bash -c 'cd /srv/keban && npm ci && npm run build'
```

检查：

```bash
ls -l /srv/keban/dist/index.html
```

如果 1G 内存机器构建 OOM，先加 1G swap，或本地构建后把 `dist/` 传上去。

---

## 7. systemd 常驻

```bash
sudo tee /etc/systemd/system/keban.service >/dev/null <<'EOF'
[Unit]
Description=Keban Campus
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=keban
Group=keban
WorkingDirectory=/srv/keban
Environment=NODE_ENV=production
Environment=PATH=/opt/node22/bin:/usr/local/bin:/usr/bin:/bin
EnvironmentFile=/srv/keban/.env
ExecStart=/opt/node22/bin/node server/index.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now keban
sleep 2
sudo systemctl status keban --no-pager
curl -sS http://127.0.0.1:3001/api/health
```

期望：

```json
{"mode":"mongodb","aiConfigured":true}
```

看日志：

```bash
sudo journalctl -u keban -n 100 --no-pager
```

---

## 8. Nginx 子域名反向代理

> 如果 80/443 是 Apache，跳到 8.2；如果是宝塔/Docker，见 8.3。

### 8.1 Nginx（Ubuntu/Debian）

先确认现有配置在哪里：

```bash
nginx -T 2>/dev/null | grep -n "include .*sites-enabled\|include .*conf.d\|server_name"
```

创建独立站点文件（RHEL 没有 `sites-available` 目录，先建出来；或者直接写 `conf.d`）：

```bash
sudo mkdir -p /etc/nginx/sites-available
sudo tee /etc/nginx/sites-available/keban.conf >/dev/null <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name kb.example.com;

    # 资料上传可能较大；应用层已不限制，这里给 200MB 兜底
    client_max_body_size 200m;

    # AI 生成可能接近 45 秒，留足超时
    proxy_connect_timeout 10s;
    proxy_send_timeout 60s;
    proxy_read_timeout 60s;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
EOF

sudo ln -sf /etc/nginx/sites-available/keban.conf /etc/nginx/sites-enabled/keban.conf
sudo nginx -t
sudo systemctl reload nginx
```

RHEL/CentOS 没有 `sites-enabled`，改用：

```bash
sudo cp /etc/nginx/sites-available/keban.conf /etc/nginx/conf.d/keban.conf
sudo nginx -t && sudo systemctl reload nginx
```

先测 HTTP：

```bash
curl -I http://kb.example.com
curl -sS http://kb.example.com/api/health
```

如果 502：`curl 127.0.0.1:3001/api/health`、`journalctl -u keban`。

### 8.2 Apache

```bash
sudo a2enmod proxy proxy_http headers

sudo tee /etc/apache2/sites-available/keban.conf >/dev/null <<'EOF'
<VirtualHost *:80>
    ServerName kb.example.com
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:3001/
    ProxyPassReverse / http://127.0.0.1:3001/
    LimitRequestBody 209715200
</VirtualHost>
EOF

sudo a2ensite keban.conf
sudo apachectl configtest
sudo systemctl reload apache2
```

### 8.3 宝塔 / Docker

- 宝塔：面板 → 网站 → 添加站点，域名填子域名；站点设置 → 反向代理 → `http://127.0.0.1:3001`；SSL 用面板申请。
- Docker 占用 80：不要停容器；在现有反向代理（Nginx Proxy Manager/Traefik）里加 Proxy Host，指向 `宿主机IP:3001`；或把 80 让给宿主 Nginx（风险高，需看现有容器配置）。

---

## 9. HTTPS

### 9.1 Nginx

```bash
sudo apt-get update
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d kb.example.com --redirect --agree-tos -m 你的邮箱@example.com
```

### 9.2 Apache

```bash
sudo apt-get install -y certbot python3-certbot-apache
sudo certbot --apache -d kb.example.com --redirect --agree-tos -m 你的邮箱@example.com
```

### 9.3 生效后

确认 `.env` 里：

```dotenv
COOKIE_SECURE=true
```

然后重启应用：

```bash
sudo systemctl restart keban
sudo certbot renew --dry-run
curl -I https://kb.example.com
```

如果浏览器登录后立刻掉登录：检查是不是还在用 `http://` 访问，或 `COOKIE_SECURE` 配错。

---

## 10. 验收清单

```bash
# 1. 应用本机
curl -sS http://127.0.0.1:3001/api/health

# 2. 域名 HTTPS
curl -sS https://kb.example.com/api/health

# 3. 只有本机监听
ss -lntp | grep -E ':(3001|27017)\b'
# 期望都是 127.0.0.1，不是 0.0.0.0

# 4. 现有网站没被影响
curl -I https://你的现有域名.com

# 5. 日志
sudo journalctl -u keban -f
```

浏览器里再验：

- 登录站长账号；
- 课表 18 门课是否在（如果迁移了数据）；
- 资料库 3 份 Markdown 是否在；
- 上传一个 >40MB 的资料文件（验证 Nginx 不再 413）；
- 和 AI 小助手对话（验证 `aiConfigured:true`）；
- 手机端访问，确认移动端布局正常。

---

## 11. 备份、更新、回滚

### 11.1 备份

```bash
sudo mkdir -p /var/backups/keban

mongodump \
  --uri="$(grep '^MONGODB_URI=' /srv/keban/.env | cut -d= -f2-)" \
  --gzip \
  --archive=/var/backups/keban/db-$(date +%F).gz

tar -czf /var/backups/keban/uploads-$(date +%F).tar.gz \
  -C /srv/keban server/uploads

# 保留 7 天
find /var/backups/keban -type f -mtime +7 -delete
```

建议加到 root cron，并把 `/srv/keban/.env` 离线备份（不要放公网目录）。

### 11.2 更新代码

```bash
# 本地
rsync -avz --progress \
  -e "ssh -i ~/Downloads/你的密钥.pem" \
  --exclude node_modules --exclude .git --exclude .env \
  --exclude .local-data --exclude dist --exclude server/uploads \
  ./ root@47.104.227.180:/srv/keban/

# 服务器
sudo chown -R keban:keban /srv/keban
sudo -u keban env HOME=/home/keban PATH=/opt/node22/bin:$PATH \
  bash -c 'cd /srv/keban && npm ci && npm run build'
sudo systemctl restart keban
```

### 11.3 回滚

```bash
sudo systemctl disable --now keban
sudo rm -f /etc/nginx/sites-enabled/keban.conf
sudo nginx -t && sudo systemctl reload nginx
# 现有网站不受影响；数据库保留，需要时再恢复
```

RHEL/CentOS 的站点文件在 `conf.d` 的话，删对应文件：

```bash
sudo rm -f /etc/nginx/conf.d/keban.conf
sudo nginx -t && sudo systemctl reload nginx
```

如果 Nginx 被改坏：

```bash
sudo tar -xzf /root/nginx-backup-*.tar.gz -C /
sudo nginx -t && sudo systemctl reload nginx
```

---

## 12. 常见问题

| 现象 | 排查 |
|---|---|
| 502 Bad Gateway | `systemctl status keban`；`curl 127.0.0.1:3001/api/health`；`journalctl -u keban -n 100` |
| 413 Request Entity Too Large | 调大 `client_max_body_size`，reload Nginx |
| 504 Gateway Timeout | AI 慢；调大 `proxy_read_timeout`；应用内已有 45s 超时 |
| 登录后马上退出 | `COOKIE_SECURE=true` 但用 http 访问；或 Nginx 没传 `X-Forwarded-Proto` |
| MongoServerSelectionError | `systemctl status mongod`；URI 的 `authSource`、密码特殊字符 URL 编码 |
| EADDRINUSE | `ss -lntp | grep 3001`；换 `PORT=3101` 并同步 Nginx |
| 构建 OOM | 加 swap，或本地 build 后传 `dist/` |
| certbot 失败 | 先 `dig` 确认 DNS；确认 80 端口放行；大陆域名确认已备案 |
| 现有网站打不开 | 先 `nginx -t`；用备份恢复；检查是不是误删了默认 server |
| 上传 403/500 | `chown -R keban:keban /srv/keban/server/uploads`；看磁盘 `df -h` |

---

## 13. 需要你补充的信息

把下面几项发我，我可以把这份步骤改成**完全可复制的精确版**：

1. 真实子域名（例如 `keban.xxx.com`）；
2. 第 0.4 步 `ss -lntp` 和 `systemctl is-active nginx apache2 httpd` 的输出；
3. 服务器系统（`/etc/os-release` 的 `ID`/`VERSION_ID`）；
4. 是否要迁移本地现有的 18 门课/3 份资料；
5. 3001 是否被占用（`ss -lntp | grep 3001`）。
