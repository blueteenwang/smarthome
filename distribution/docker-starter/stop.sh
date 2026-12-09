#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
if [ ! -f ./docker-env.sh ]; then echo '启动包不完整，请重新下载并完整解压启动包。'; exit 1; fi
. ./docker-env.sh
homesense_require_docker || exit 1
docker compose stop
echo 'HomeSense已停止。配置与数据仍保存在Docker卷中。'
