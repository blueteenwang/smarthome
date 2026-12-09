# 开发版部署与发布检查

HomeSense 是 Node.js 家庭智能应用。仓库提供直接运行和容器构建配置；这些配置不等于已发布镜像或完整平台支持承诺，不限定宿主机品牌或型号。

本文对应 v0.3 开发代码。安装前核对所用分支、版本和配置模板；不要将开发功能当作已发布稳定能力。

## Docker 启动包与网页向导

首选新的开箱启动包路径：无需编辑JSON、无需手动生成访问令牌。完整包生成与各平台启动方式见[使用说明](distribution/docker-starter/使用说明.md)。首次会自动构建本机镜像，现有正式预构建镜像仍须通过发布检查后另行提供。

容器入口在配置缺失时生成安全空白，原配置存在时保持；缺少访问令牌时在私有运行目录创建随机令牌。首次网页初始化使用**另一个**随机码，从本机启动窗口或容器日志获取。码只在没有管理员时有效；已有账号、损坏配置或账号文件不会被初始化为新家庭。

网页流程：打开 `/setup` → 创建管理员并自动登录 → 填 HA 地址与长期访问令牌 → 测试、保存及回读确认 → 首页。管理员建好但中断连接步骤时，重新进入 `/setup` 并登录可继续；错误会保留当前输入，不需要重新创建账号。HA配置继续使用原管理员设置接口，后续设置仍在原设置入口维护。

命名卷 `homesense-starter_homesense-config` 与 `homesense-starter_homesense-runtime` 需成套备份。不要 `down -v`，不与旧版绑定挂载目录混用；从旧Compose迁移需先停服备份并显式导入数据，不能直接新建空卷冒充升级成功。以下原生/手工Compose方式仍为高级部署路径。

## 运行条件与平台边界

| 项目 | 实际要求 |
| --- | --- |
| 直接运行 | package.json声明Node.js >=22.5，实际选用版本须支持本项目使用的node:sqlite并通过检查；本轮本机使用v24.18.0 |
| 容器运行 | 可运行本项目 Linux 镜像的 Docker 环境；使用 Compose 时需安装相应插件 |
| 视频和音频处理 | 相应功能需要 ffmpeg；Dockerfile 已安装 |
| 设备状态和控制 | 当前通过可访问的 Home Assistant 实例及其访问令牌提供 |
| AI 画面理解与语言解析 | 需要兼容应用请求格式的模型服务，可在本机、局域网或云端运行 |
| 资源容量 | 取决于视频路数、分辨率、编码、推理方式与并发量，没有经过测量的统一最低内存或具体机型要求 |

核心服务与 Docker 路径不限定宿主机品牌。macOS、Linux、Windows 可按运行环境选择方式，但目前没有完整的平台/硬件验收矩阵，不能承诺每一种组合都已经测试。Windows 使用 Linux 容器环境运行项目镜像；原生运行需要单独检查 Node、ffmpeg 与平台相关功能。

当前可选成员识别使用本机Python组件；旧Apple Vision名册只读，已退出新增登记、识别与启动编译。音频采集和语音输出仍有macOS相关路径。Node运行范围不证明这些辅助能力已在所有平台验收。容器硬件解码还取决于实际设备、驱动、ffmpeg与映射，本指南不承诺具体设备解码能力。

## 模型接口：本地与云端均可

本项目使用的是 **OpenAI 兼容的模型请求格式**，不是要求购买 OpenAI 服务，也不是 OpenAPI 规范。DashScope 是可选供应商，不是部署前置条件。

`ai.baseUrl` 当前是完整的 Chat Completions 请求地址，必须包含服务要求的路径；`ai.model` 用于画面理解，需要支持图片输入；`ai.commandModel` 用于语言指令解析。

本地 Ollama 的配置形式：

```json
{
  "ai": {
    "baseUrl": "http://127.0.0.1:11434/v1/chat/completions",
    "apiKey": "ollama",
    "model": "YOUR_INSTALLED_VISION_MODEL",
    "commandModel": "YOUR_INSTALLED_TEXT_MODEL"
  }
}
```

先在 Ollama 安装所选模型，模型名应与实际安装结果一致；视觉模型、语音模型的输入能力需分别确认。兼容 HTTP 格式不保证所有供应商支持相同模型、图片或音频请求。

也可明确选择云端图片/文字服务。模型名、输入模态和凭据以实际服务为准，模板不是模型可用性保证。真实凭据只保存在部署环境。

当前请求路径必须分开核对：

| 通道 | 当前地址与边界 |
| --- | --- |
| 图片理解、文字解析等 | 对应模块使用ai.baseUrl；填写本机地址只改变这些请求 |
| 环境音频分析 | audio-transcription固定请求DashScope，不跟随ai.baseUrl |
| 语音ASR | speech.asrTranscribe固定请求DashScope，不跟随ai.baseUrl |
| 可选成员样本识别 | 本机Python组件；不能由此推断其他模型通道均离线 |

新模板audio.enabled=false、voiceControl.enabled=false，缺失开关不自动启用。需要发送音频到上述云端路径时才明确开启；已有配置中的true不会因模板更新自动重写，升级时须核对。仅修改ai.baseUrl不能作为全应用本地推理或隐私保证；启用任何通道前核对输入、地址和数据去向。

容器中的 localhost 指向容器自身。模型、HA 或摄像头位于容器外时，应填写该容器实际可达的服务地址；不要照搬固定网关或假定 host 网络在所有平台可用。

## 方式一：直接运行

```sh
git clone https://github.com/blueteenwang/smarthome.git
cd smarthome
cp config.json.example config.json
```

编辑本机 config.json，配置自己的 HA、模型与按需启用的摄像头/语音参数。模板是字段示例，不是可直接连接的运行配置。安装符合条件的 Node.js；启用媒体处理时确保 ffmpeg 可执行。

```sh
npm start
```

默认访问 `http://127.0.0.1:8090/`。Windows 原生命令行可使用其对应的文件复制命令完成配置。

可以通过 HOMESENSE_CONFIG_PATH 指定配置文件，通过 HOMESENSE_DATA_DIR 指定私有运行目录。默认本机监听；需要局域网监听时设置 HOMESENSE_HOST，并设置至少24字符的 HOMESENSE_ACCESS_TOKEN。不要将访问令牌发到 Issue 或截图。

### 本机预览版本隔离

开发中可用 `node scripts/stage-preview.js stage --source-dir <项目绝对路径> --target-dir <仓库外全新目录>` 生成只读代码候选，再用 `node scripts/stage-preview.js verify --bundle-dir <候选目录>` 核对内容。目标父目录须已存在、由本人管理且没有符号链接；不支持覆盖已有候选。工具锁定自身的并发写入，但不提供针对任意外部进程竞争的原生原子防覆盖保证。

候选只包含精确白名单中的公开源码及页面；已知文件缺失、未知文件混入、链接、二进制或复制期间源码变化都会失败。新增公开模块须同时更新白名单。清单记录内容摘要，不表示隐私审核、许可证或正式发布验收已完成，也不能抵御攻击者同时改写程序和清单。

启动候选时仍须显式设置外部 `HOMESENSE_CONFIG_PATH` 和可写的 `HOMESENSE_DATA_DIR`；快照、音频与数据库存入该私有运行目录。可选旧身份辅助程序用 `HOMESENSE_FACE_HELPER` 指定已有外部可执行文件，不复制到候选；ffmpeg、ffprobe及可选身份运行环境需要另行核对。未配置HA可先启动和登录，不会取得HA来源或自动执行许可。

候选生成不会停止或切换现有服务。实际切换前须保留原代码版本、离线一致的数据备份、启动参数和依赖路径，并验证恢复；仅有数据备份不足以证明旧代码可回退。不要让两个实例同时使用同一运行数据库。隔离合成启动与页面资源检查不能替代真实家庭联调或目标平台镜像验收。

当前已有本地账号。首次仅本机访问进入/setup创建管理员，之后在/login登录；本人偏好与统一自动化需要带memberId的账号会话。高级局域网部署未配置独立初始化码时仍须离线创建管理员；开箱入口自动生成独立初始化码后允许同源网页初始化。

离线初始化时，先在终端或服务管理器中临时设置HOMESENSE_ADMIN_USER和HOMESENSE_ADMIN_PASSWORD，并确保HOMESENSE_DATA_DIR与将要启动的服务相同；密码须符合账号校验（至少8字符）。随后执行：

```sh
node scripts/init-admin.js
```

初始化成功后清除上述两项临时环境变量，再启动服务。不要把初始化密码放入源码、命令示例、共享日志或截图。直接npm start不会自动读取Compose用的.env；原生运行所需HOMESENSE_*由实际进程环境提供。HOMESENSE_ACCESS_TOKEN是高权限兼容凭据，不是成员账号，不能代替要求成员会话的新接口。

## 方式二：Docker Compose

适用于具备兼容 Docker 环境的 Linux、macOS、Windows 与 NAS。Docker 镜像运行 Linux 应用环境。

```sh
git clone https://github.com/blueteenwang/smarthome.git
cd smarthome
mkdir -p config runtime snapshots audio
cp config.json.example config/config.json
cp .env.example .env
```

编辑 config/config.json 和 .env。容器默认使用 UID 1000 的 node 用户，挂载目录和配置文件必须允许实际运行用户读写。根据宿主机权限设置所有者或 Compose user；没有适用于所有 NAS 的固定 UID，不要通过全员可写权限解决问题。

```sh
docker compose build
```

首次启动前，在同一个runtime挂载目录初始化管理员。先临时设置HOMESENSE_ADMIN_USER和HOMESENSE_ADMIN_PASSWORD，完成build后执行一次性进程：

```sh
docker compose run --rm --no-deps \
  -e HOMESENSE_ADMIN_USER -e HOMESENSE_ADMIN_PASSWORD \
  homesense node scripts/init-admin.js
```

清除两项初始化环境变量，再启动：

```sh
docker compose up -d
docker compose ps
docker compose logs --tail 100 homesense
```

这些命令按当前脚本与Compose路径编写，本轮环境无Docker，尚未实际容器验收。已初始化的部署不重复运行初始化脚本。

访问 `http://HOST:8090/login`，将HOST替换为部署设备可达地址，使用刚创建的本地账号。Compose要求的HOMESENSE_ACCESS_TOKEN仍需保密，不应发给成员。

健康检查：

```sh
curl -fsS http://127.0.0.1:8090/healthz
```

该接口只表示服务存活，不代表 HA、模型和摄像头均已连接。

| 挂载 | 内容 |
| --- | --- |
| ./config → /app/config | 连接与模型配置；不再保存生效自动化定义 |
| ./runtime → /app/runtime | 账号/会话、统一自动化/运行/反馈库、个人偏好库与家庭状态等私有资料 |
| ./snapshots → /app/snapshots | 图片缓存 |
| ./audio → /app/audio | 音频缓存 |

## NAS 与群晖的可选说明

NAS 只是部署宿主机的一种。先确认设备架构、容器运行环境和目录权限，是否支持本项目镜像以实际构建与运行结果为准。不同 CPU 型号不能用“型号大于等于某款”表达兼容性。

群晖用户可在设备支持的容器管理工具中导入 Compose 项目。界面、套件名称和可用功能依系统版本而异，本文不限定 DSM 版本、SSH 或固定存储路径。源码构建可在其他兼容设备完成，NAS 不一定需要启用 SSH。

跨设备导入镜像时，构建目标必须匹配运行端架构。不能假定所有 Mac 都是 arm64，也不能假定所有 NAS 都是 x86。项目 CI 配置了 amd64/arm64 发布路径，但在实际标签构建成功前，不应将镜像当作已发布产物。

## 排查问题

- 启动立即退出：检查配置是否存在、JSON 是否有效、Node 是否支持 node:sqlite，以及挂载权限。
- HA 不可达：从应用运行环境检查地址与访问权限，容器网络与宿主机网络分别排查。
- 模型失败：检查完整请求地址、模型名、认证方式与输入模态，不要只检查供应商名称。
- 视频处理负载高：先降低输入分辨率、帧率或使用合适子码流，再验证硬件解码路径；不承诺固定内存配额适用所有设备。
- 摄像头失败：分别检查地址、网络、认证和编码；切换网络模式不能自动解决认证问题。
- 贴日志前删除凭据、内部地址、设备标识和家庭画面。

## 升级与备份

参考 [v0.3 备份、迁移与回退](docs/UPGRADE_0.3.md)。停止服务后备份配置和完整持久化运行数据（包括账号会话文件accounts.json.sessions.json），保留旧版本与镜像，再执行升级。不要直接删除旧容器中尚未导出的家庭数据。

```sh
docker compose stop
```

备份须包含完整配置和运行数据；仅复制源码或几个旧版 JSON 会遗漏账号会话、个人偏好、账单、自动化数据库及布局素材。不能确认旧容器数据已全部挂载时，停服后先将旧容器 `/app` 完整导出到不存在的私有目录，再执行 `data-admin backup/migrate`；外部配置或数据目录也需一并整理。具体命令及核对清单见 [备份、迁移与回退](docs/UPGRADE_0.3.md)。备份工具无法检测尚未导出的原始文件，返回成功后仍需核对清单。

备份及完整容器导出包含敏感数据，只保存在私有位置。顶层独立的 `snapshots/`、`audio/` 缓存不在备份清单；`runtime/` 会整目录复制，其中缓存也随其保留。上传照片、视频、户型素材随 `home3d-data` 保留。代码仓库只保存模板、文档与虚构测试数据。

## 可选本地成员身份

基础部署继续保持一个服务，手动身份确认与照明观察无需安装识别组件。若需本机匹配样子与声音，可使用Python3.10–3.13运行 `scripts/install-identity.py --data-dir <实际数据目录>`；不要把家庭样本放在源码或镜像中。运行目录保存本人同意、特征与计划，账号与成员为唯一登记入口。

Docker可通过 `--build-arg WITH_LOCAL_IDENTITY=true`选择安装公开模型和本地依赖；默认基础镜像不下载它们。也可设置 `HOMESENSE_IDENTITY_PYTHON`、`HOMESENSE_IDENTITY_MODELS` 使用已有本地环境。安装不要求NAS或特定品牌设备。本轮只实际验证macOS/Python3.10，本机未完成可选Docker构建或全部硬件组合验收；完整协议与边界见 [成员身份与持续照顾](docs/MEMBER_IDENTITY_AND_CARE.md)。

## 已有部署升级：自动化定义存储

当前首次启动先建立旧文件栅栏，再在同一个automation-store.sqlite内建立V2统一定义。旧rule/照顾作者接口已退出，统一入口为自动化页面/API；旧kind ID通过别名保留，不作为另一个写入来源。迁移后的定义仅保留off或suggest，不继承自动执行许可；照明重启或共同暂停后也需重新明确授权。

升级前停止旧服务并备份整套配置/数据，不与旧进程并行控制同一家庭。回退须使用V2离线导出和原有多阶段回退流程，保留新版完整档案、运行及反馈；旧规则总开关关闭、照明仅观察，不因回退恢复授权。不能仅替换镜像或用旧JSON覆盖新版数据库。具体命令、中断恢复、当前修订号和限制见 [自动化存储迁移说明](docs/AUTOMATION_STORAGE.md) 及 [V2定义合同](docs/AUTOMATION_AGGREGATE.md)。

使用`data-admin restore`恢复较早备份后，新版保留账号、记忆、账单和布局，但将备份中的自动执行规则转为仅建议，需在原自动化页重新授权，避免恢复后来已撤销的许可。恢复标记和数据库回执需一起保留，损坏时会阻止启动；不要通过删除标记跳过审核。HA来源对照也随整套数据备份，连接地址或令牌改变后需重新核对设备归属。


## 依赖来源与可重复性

以下记录仓库当前事实，不是正式发行清单。镜像和可选识别安装尚未在本轮目标环境构建，不能给出已验证的统一硬件或平台矩阵。

| 项目 | 当前来源/标识 | 待收口事项 |
| --- | --- | --- |
| HomeSense | package.json为0.3.0、private:true；未声明npm dependencies | 开发标识不等于正式版本；根目录尚无LICENSE |
| Node与系统包 | Dockerfile将node:22-bookworm-slim固定到基础索引摘要；apt安装ffmpeg等 | 基础索引及目标平台子清单已离线核验；apt解析仍浮动，项目镜像尚无本轮成功构建、启动与摘要记录 |
| memory-core | vendor快照源地址与更新记录见[快照说明](vendor/memory-core/README.md)；源包0.1.0开发版 | 两核心文件已与独立源逐字节比对，摘要见[质量记录](docs/QUALITY_REVIEW.md)；正式tag/commit与许可未固定，独立源也未见LICENSE |
| Three.js | 本地静态源码导出REVISION=180；[vendor/three/LICENSE](vendor/three/LICENSE)为MIT | 保留已有许可；仍需在发行清单记录这些快照的上游版本/来源与校验值，不能据REVISION猜测其他文件版本 |
| 可选身份依赖 | install-identity.py使用numpy、opencv-python-headless、sherpa-onnx范围版本 | 尚无锁定后的依赖清单与本轮目标构建证据 |
| 可选身份模型 | 安装脚本从指定URL下载，包含main分支地址；下载后记录SHA-256 | 未预置固定期望摘要，下载后的记录不等于校验了预先批准的模型版本；需固定来源、摘要与许可记录后再作正式可重复构建声明 |

默认运行使用仓库内核快照，不要求访问私有memory-core仓库或配置远程服务。可选远程记忆使用HOMESENSE_MEMORY_URL与受限HOMESENSE_MEMORY_APP_TOKEN；旧远程不支持新协议时明确失败，不降级为无幂等写入。

## 当前验收范围与最后审阅

本轮已完成自动检查、隔离HTTP/浏览器任务，以及本机迁移统计、启动和认证检查；没有执行真实设备。data-admin的隔离V2备份/恢复保留定义、幂等记录、不可变反馈与个人偏好；这些证据不代表目标Docker/NAS重建恢复或长期家庭效果已经通过。当前环境无docker命令，release:check的容器门槛尚未通过；该脚本已收集.test.js与.test.mjs，测试通过也不等于对外发布。

最后审阅分别处理：

- 可自主核对：文档/静态资源/Docker COPY一致性、依赖来源和实际文件摘要、测试与故障恢复记录、私有资料排除规则。
- 需要目标环境：实际镜像构建摘要、架构匹配、重启持久化与成套恢复；未测组合保持未知，不能填入支持表。
- 需要权利人与发布负责人决定：主项目和memory-core的许可、正式发行版本与依赖快照、是否以及向何处对外发布。本轮不选择许可证、不创建发布或上传资料。
- 发布前逐项审阅：全部待发布文件、待推送提交与元数据，第三方许可与模型来源、说明图片，以及凭据/家庭资料排除；工作区自动扫描不代替该人工审阅。


### 发布前检查的范围

在源码目录执行 `npm run release:check`。检查同时覆盖 JS/MJS 测试、架构、浏览器脚本、工作区隐私、记忆快照内容、容器来源记录和许可资料；缺少项目或核心许可资料、Docker不可用、构建或启动失败时返回非零。`npm run release:check -- --preflight` 只略过许可资料阻断，仍检查技术门槛，不能代表正式可发布。

来源校验可以离线执行：`node scripts/verify-memory-snapshot.js --vendor-only` 与 `node scripts/verify-container-source.js`。前者只证明仓库内快照与清单一致，不会声称已核验独立源工程。维护者更新快照时可另用 `--source-dir` 逐字节对照，不增加普通部署所需仓库或连接配置。许可文件和摘要匹配也不替代权利与发布审阅，脚本不会发布或授予设备权限。
