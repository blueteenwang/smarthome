#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
docker compose stop
echo 'HomeSense已停止。配置与数据仍保存在Docker卷中。'
