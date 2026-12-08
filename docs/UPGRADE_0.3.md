# v0.3 安装、升级和回退

当前为未发布开发版本。先在测试目录验证，保留旧部署和镜像。

## 新安装

在项目目录执行：

```sh
mkdir -p config runtime snapshots audio
cp config.json.example config/config.json
cp .env.example .env
```

填写 `config/config.json` 和 `.env`，确保四个挂载目录对容器用户（默认 UID 1000）可写；NAS 可在 compose 中设置运行用户为目录拥有者。不要通过开放所有人权限解决问题。

```sh
docker compose build
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:8090/healthz
```

本地非 Docker 运行仍兼容根目录 `config.json`。可设置 `HOMESENSE_CONFIG_PATH` 与 `HOMESENSE_DATA_DIR` 分别指定配置和持久化目录。

## 旧版升级

先停止旧服务。停止是备份 SQLite 和多文件数据一致性的前提，工具的确认参数不会自动停止服务。

```sh
docker compose stop
```

先确定一个包含**完整配置及持久化数据**的私有源目录，再运行工具。本机部署可使用现有部署目录；默认容器部署须同时包含 `config/`、`runtime/` 和原 `.env`。若通过环境变量将配置或数据放到了其他目录，先停服并将这些实际目录整理为上述结构；不要仅备份源码目录。

如果旧容器曾把数据直接写在 `/app`、不能确认哪些文件已挂载，先保留旧容器，将 `/app` 完整导出到一个**不存在的私有目录**，不要只复制旧版的几个 JSON：

```sh
# 将 homesense 替换为旧容器名称；不要先删除容器。
# 以下源路径适用于 /app 部署，外部配置/数据路径需另外一并导出。
docker cp homesense:/app /absolute/private-old-container-export
node scripts/data-admin.js backup /absolute/private-old-container-export /absolute/private-backup --service-stopped
node scripts/data-admin.js migrate /absolute/private-old-container-export /absolute/new-deployment --service-stopped
```

完整导出也会包含旧代码，必须留在私有位置；`data-admin` 只将支持的配置与数据纳入备份，不将代码当作家庭数据。若配置和运行资料已完整位于宿主机部署目录，使用下面这一组命令即可，不需要重复容器导出：

```sh
node scripts/data-admin.js backup /absolute/old-deployment /absolute/private-backup --service-stopped
node scripts/data-admin.js migrate /absolute/old-deployment /absolute/new-deployment --service-stopped
```

目标目录必须不存在，且必须位于源目录之外。迁移会先在同父私有暂存目录复制完整的受支持资料，校验源和目标摘要后再交付；复制、校验或交付失败不会留下可误启动的部分迁移目标，可以排除故障后对同一目标路径重试。不要启动隐藏暂存目录；迁移不会重置既有账号或擅自增加权限，普通迁移与备份恢复后的重新授权语义不同。核对备份清单覆盖原有账号与会话、个人记忆、账单、自动化定义与运行记录、共同暂停、家庭状态与反馈、成员特征及 `home3d-data` 中的布局和上传素材；未曾启用的功能可以没有对应文件。不能用工具返回成功代替原目录与备份清单核对：工具无法发现尚未导出到源目录的资料。

备份包含 SQLite（含 WAL）、配置和私有家庭资料。顶层独立的 `snapshots/`、`audio/` 不在备份清单；`runtime/` 会整目录复制，存放在其中的缓存也会一并保留。保留原目录、原代码与镜像，完成恢复核验前不要删除旧容器或数据。以上是支持的操作步骤，不代表已在目标 Docker/NAS 上完成验收。

将新版源码、Dockerfile、compose 和原有 `.env` 放入新部署目录；保留迁移生成的 config/runtime。确认目录权限，按新安装步骤构建启动。检查规则、反馈、历史和人脸数据，并手工验证已授权规则。不要同时启动新旧两个实例控制同一家庭。

## 回退

停止新版，保留新版数据用于排查。校验并恢复到另一个全新目录：

```sh
node scripts/data-admin.js restore /absolute/private-backup /absolute/restored-deployment --service-stopped
```

恢复工具先在同父私有暂存目录完成文件清单、SHA-256和待审核标记校验，再交付指定的新目录，拒绝覆盖已有目标；失败不会留下可启动的部分恢复目标。意外终止残留的隐藏暂存不是恢复结果，不要启动或发布其中资料。应在私有可信父目录恢复，常规并发保护不等于抵御恶意本机进程在最终检查后替换目录。用原版本源码、原 compose、原 `.env` 和原镜像启动恢复目录。回退使用升级前快照，新版运行期间产生的数据不会自动合并。

使用当前版本启动经 `data-admin restore` 恢复的目录时，原自动执行定义降为仅建议，必须在自动化页重新明确授权；共同暂停及运行记录保留。不要删除恢复审核标记或数据库回执。旧版本可能不认识这些保护；如需回到旧自动化存储格式，先按 [自动化存储迁移说明](AUTOMATION_STORAGE.md) 完成停服导出和回退，不能只替换代码或镜像。

## 发布

主分支与 PR 执行测试及 Docker 构建。标签镜像发布默认关闭；只有仓库所有者明确设置 `HOMESENSE_ALLOW_RELEASE=true` 且推送 `v*` 标签时，才会进入发布门禁。门禁要求普通检查、非预检版 `release:check` 和完整可达历史隐私扫描全部通过，再允许发布 GHCR 多架构镜像；未设置变量、许可未确定、历史不完整或隐私扫描失败均不能发布。这一变量不等于已经配置人工审核保护，正式启用前仍须完成权属、隐私人工审阅及目标部署验收；首次发布后需核对镜像包访问权限。compose 默认使用本地版本镜像，`HOMESENSE_VERSION` 可选择本地版本。正式发布前还需在真实 Docker/NAS 环境验证安装、重启持久化与回退。
