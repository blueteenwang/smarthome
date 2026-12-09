#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
if ! command -v docker >/dev/null 2>&1; then
  echo '请先安装并启动 Docker Desktop，或在 NAS 上启用容器管理器。'; exit 1
fi
if ! docker info >/dev/null 2>&1; then echo 'Docker 尚未启动或当前账号无权访问，请启动后重试。'; exit 1; fi
if ! docker compose version >/dev/null 2>&1; then echo '需要 Docker Compose v2，请升级容器管理器后重试。'; exit 1; fi
port=${1:-8090}
case "$port" in ''|*[!0-9]*) echo '端口必须为1到65535的数字';exit 1;; esac
if [ "$port" -lt 1 ] || [ "$port" -gt 65535 ];then echo '端口必须为1到65535的数字';exit 1;fi
export HOMESENSE_PORT="$port"
echo '正在准备并启动 HomeSense。首次启动会下载基础镜像并自动构建，请保持网络连接。'
if ! docker compose up -d --build; then echo '启动失败。请检查网络、Docker状态或端口占用；可运行 ./start.sh 18090 使用其他端口。';exit 1;fi
printf '%s\n' '等待应用准备…'
ready=false
for attempt in $(seq 1 60);do
  if docker compose exec -T homesense curl -fsS --max-time 2 http://127.0.0.1:8090/healthz >/dev/null 2>&1;then ready=true;break;fi
  sleep 2
done
if [ "$ready" != true ];then echo '应用尚未就绪，请运行 docker compose logs --tail 60 检查本机日志；分享前去除私有信息。';exit 1;fi
entry=/
if docker compose exec -T homesense node -e 'fetch("http://127.0.0.1:8090/api/auth/setup-status").then(r=>r.json()).then(x=>process.exit(x.needsSetup?0:1)).catch(()=>process.exit(2))';then
  entry=/setup
  docker compose logs --no-log-prefix homesense | sed -n '/^首次初始化码：/p' | tail -1
else
  echo '已有管理员，请使用原账号登录；如HA尚未连接，可访问/setup继续。'
fi
echo "已启动：http://localhost:$port$entry"
echo 'NAS或其他电脑访问时，请把localhost替换为运行这台服务的设备地址。'
if command -v open >/dev/null 2>&1;then open "http://localhost:$port$entry";fi
