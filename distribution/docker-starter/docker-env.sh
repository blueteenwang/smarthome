#!/bin/sh
# Shared Docker discovery. Sourcing this file never starts an application.
homesense_docker_app() {
  for homesense_app in /Applications/Docker.app "$HOME/Applications/Docker.app"; do
    if [ -d "$homesense_app" ]; then printf '%s\n' "$homesense_app"; return 0; fi
  done
  return 1
}
homesense_find_docker() {
  if command -v docker >/dev/null 2>&1; then return 0; fi
  if [ "$(uname -s)" = Darwin ]; then
    for homesense_bin in "$HOME/.docker/bin" "$HOME/Applications/Docker.app/Contents/Resources/bin" /Applications/Docker.app/Contents/Resources/bin /usr/local/bin /opt/homebrew/bin; do
      if [ -x "$homesense_bin/docker" ]; then PATH="$homesense_bin:$PATH"; export PATH; return 0; fi
    done
  fi
  return 1
}
homesense_require_docker() {
  if homesense_find_docker; then return 0; fi
  echo '没有找到 Docker 命令。HomeSense 启动包包含应用，但仍需要先安装容器引擎。'
  if [ "$(uname -s)" = Darwin ]; then
    case "$(uname -m)" in arm64) echo '这台 Mac 请下载 Apple silicon 版本的 Docker Desktop。';; *) echo '请下载与这台 Mac 芯片匹配的 Docker Desktop。';; esac
    echo '安装说明：https://docs.docker.com/desktop/setup/install/mac-install/'
    echo '将 Docker 拖入应用程序文件夹并打开，完成首次设置后重新运行 ./start.sh。'
  else
    echo 'Linux 请安装 Docker Engine 和 Compose v2；NAS 请启用支持 Compose v2 的容器管理器。'
    echo '安装说明：https://docs.docker.com/engine/install/'
  fi
  return 1
}
homesense_ready_docker() {
  if docker info >/dev/null 2>&1; then return 0; fi
  homesense_context=$(docker context show 2>/dev/null || true)
  if [ "$(uname -s)" = Darwin ] && [ -z "${DOCKER_HOST:-}" ] && { [ "$homesense_context" = default ] || [ "$homesense_context" = desktop-linux ]; }; then
    homesense_app=$(homesense_docker_app || true)
    if [ -n "$homesense_app" ] && command -v open >/dev/null 2>&1; then
      echo '正在打开 Docker Desktop，等待容器引擎准备（最多约2分钟）…'
      if open -a "$homesense_app" >/dev/null 2>&1; then
        homesense_attempt=0
        while [ "$homesense_attempt" -lt 60 ]; do
          if docker info >/dev/null 2>&1; then return 0; fi
          homesense_attempt=$((homesense_attempt + 1)); sleep 2
        done
      fi
      echo 'Docker Desktop 尚未就绪。请完成窗口中的首次设置，确认引擎启动后重试。'
      return 1
    fi
  fi
  echo '已找到 Docker 命令，但容器引擎不可用。请启动引擎并确认当前账号、Docker context 或 DOCKER_HOST 配置可访问。'
  return 1
}
