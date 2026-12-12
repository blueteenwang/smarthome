# =============================================================================
# Smart Home AI Dashboard — Linux container image for compatible Docker hosts
# =============================================================================
# Base: node:22-bookworm-slim
#   - 包含 Node.js 22 LTS + 内置 SQLite + glibc + apt 包管理
#   - 比 alpine 大 ~80MB，但可直接 apt 装 ffmpeg（无需自己编 musl 兼容的 ffmpeg）
#   - 官方索引包含 linux/arm64 与 linux/amd64；项目镜像仍需目标平台构建与运行验收
#
# 装 ffmpeg：用 Debian 官方的 ffmpeg，含 libx264 / libx265 / 必要 demuxer/muxer
#   - 安装体积与运行资源需求以实际构建和视频负载为准
#
# 运行时只暴露 8090 端口；配置、媒体缓存与 SQLite 账本走 volume 挂载
# =============================================================================

# 公开来源与未固定依赖见 docs/CONTAINER_SOURCE.md
FROM node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d

# 系统层依赖：ffmpeg 必装，curl 可选（健康检查用），ca-certificates 必装（DashScope HTTPS）
# tini 让 PID 1 处理 SIGTERM/SIGINT 干净退出（ffmpeg 子进程才会被 reap）
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        ffmpeg \
        ca-certificates \
        tini \
        curl \
        tzdata && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

# 时区 — 群晖默认 UTC，HA 时间日志会差 8 小时
ENV TZ=Asia/Shanghai
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

# 工作目录
WORKDIR /app

# 复制项目源码
# 注意：.dockerignore 把无关文件（before/, redesign/, *.bak, .DS_Store）排除掉
COPY server.js package.json package-lock.json LICENSE COMMERCIAL_LICENSE.md ./
RUN ONNXRUNTIME_NODE_INSTALL=skip npm ci --omit=dev --no-audit --no-fund
COPY lib ./lib
COPY vendor ./vendor
COPY automation-learning.mjs automation-workspace.js automation-workspace.css ./
COPY index-world.html ./
COPY index.html ./
COPY login.html setup.html setup-onboarding.mjs setup-onboarding.css ./
COPY account.html product-analytics.mjs product-analytics-schema.mjs product-analytics-flow.mjs product-analytics-receipts.mjs ./
COPY preferences.html ./
COPY lighting.html household-care.js ./
COPY usage.html usage-charts.js ./
COPY workspace.css design-system.css appearance.js ./
COPY device-model.js device-controls.js television-media.js device-feedback-policy.js family-navigation.js home-onboarding.js home-overview-state.js home-live-facts.js device-controls.css home-appearance-model.js home-device-identity.js home-layout-model.js ./
COPY home3d ./home3d
COPY cameras.html camera-preview.js ./
COPY spaces.html space-management.js ./
COPY ui-integration.js ./
COPY feature-theme.css ./
COPY interaction.js interaction.css ./
COPY mse-test.html ./
COPY scripts ./scripts
COPY config.json.example ./config.json.example

# config.json 不进镜像 — 走 volume 挂载，避免泄露 token / RTSP 密码
# 首次启动由container-entrypoint创建安全空白配置，网页向导完成HA连接；已有配置不覆盖。

# 持久化目录：snapshots/ + audio/ 容器创建时为空，由代码运行时写入
RUN mkdir -p /app/snapshots /app/audio /app/runtime /app/config && \
    chown -R node:node /app

# Public, checksum-verified person/pet detector; inference stays on this host.
ARG WITH_LOCAL_CAMERA_DETECTION=true
RUN if [ "$WITH_LOCAL_CAMERA_DETECTION" = "true" ]; then \
      node -e "require('onnxruntime-node'); require('sharp')" && \
      node scripts/install-camera-detection.js --data-dir /opt/homesense-camera && \
      chown -R node:node /opt/homesense-camera; \
    fi
ENV HOMESENSE_DETECTOR_MODEL=/opt/homesense-camera/models/ssd_mobilenet_v1_12.onnx

# Optional on-device member identity; public models, never household samples.
ARG WITH_LOCAL_IDENTITY=false
RUN if [ "$WITH_LOCAL_IDENTITY" = "true" ]; then \
      apt-get update && apt-get install -y --no-install-recommends python3 python3-venv libglib2.0-0 && \
      python3 scripts/install-identity.py --data-dir /opt/homesense-identity && \
      apt-get clean && rm -rf /var/lib/apt/lists/*; \
    fi
ENV HOMESENSE_IDENTITY_PYTHON=/opt/homesense-identity/identity-env/bin/python
ENV HOMESENSE_IDENTITY_MODELS=/opt/homesense-identity/identity-models

# 用 node 用户跑，避免 root（群晖 docker 通常用 PUID=1026/PGID=100，可在 compose 里 override）
USER node

# 暴露后端端口（与 config.json 里 server.port 默认 8090 对齐）
EXPOSE 8090

# 健康检查：30s 一次打 /healthz，2 次失败认为不健康
# 群晖 Container Manager 会读这个状态显示绿/黄/红
HEALTHCHECK --interval=30s --timeout=8s --start-period=20s --retries=2 \
    CMD ["curl", "-fsS", "--max-time", "5", "http://127.0.0.1:8090/healthz"]

# tini 作 PID 1 — 转发信号给 node，node 退出后 ffmpeg 子进程也会随 OOM/SIGKILL 一起死，避免僵尸
ENTRYPOINT ["/usr/bin/tini", "--"]

CMD ["node", "scripts/container-entrypoint.js"]
