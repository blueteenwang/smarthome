# 容器基础镜像来源与可复现边界

2026-11-08 的基础镜像记录固定现有 `node:22-bookworm-slim` 官方多平台索引，不切换 Node 主版本或 Debian 系列；2026-11-25 新增本地摄像头检测依赖合同，见本文末节。基础镜像来源已固定，**不代表整个项目镜像已经可重复构建，也不代表已经完成实际构建或运行验收**。

## 官方查询记录

2026-11-08 08:43:46 UTC，通过 Docker 官方公开 registry 的匿名拉取授权读取 `library/node:22-bookworm-slim` 清单：

- 查询：[官方标签清单](https://registry-1.docker.io/v2/library/node/manifests/22-bookworm-slim)。该 API 需要标准匿名 pull bearer；授权只用于本次公开读取，未保存令牌。
- 返回类型：`application/vnd.oci.image.index.v1+json`，不是某一平台的镜像清单。
- 响应头 `Docker-Content-Digest` 与原始响应字节重新计算的 SHA-256 相同：
  `sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d`。
- Dockerfile 固定为 `node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d`。固定索引而非 amd64 子清单，保留构建器按目标平台选择清单的能力。

该索引声明的运行平台及子清单如下。这里只证明官方索引中存在这些描述符，不证明本项目或可选本机识别组件已经在这些平台运行成功。

| 平台 | 官方子清单摘要 | 本轮额外检查 |
| --- | --- | --- |
| linux/amd64 | `sha256:aaa4b5baf1ecff3b283486bb1f90405cdda225a3e6f79660d2c559fa510a7292` | 按摘要读取官方清单；核对响应头、字节哈希及索引声明大小 |
| linux/arm64/v8 | `sha256:a09c611805f0d53d16ca876bd550ec9a4ae0bce65036d270659892d068f59a7c` | 按摘要读取官方清单；核对响应头、字节哈希及索引声明大小 |
| linux/arm/v7 | `sha256:99e1c1277805ed43a50c528243cef2f542e33eb13f7a79b16565c3d81ac04fd5` | 仅核对索引描述符 |
| linux/ppc64le | `sha256:41e553f87bd39ab31a3cffe61a2c850afc1dace5af85909d37e635e0521d3d83` | 仅核对索引描述符 |

`unknown/unknown` 描述符带 `attestation-manifest` 注解，属于证明材料，未计为运行平台。

## 仓库中的公开证据

`docs/container-source/` 保存本次公开来源记录：

- `node-22-bookworm-slim.source.json`：查询时间、官方 URL、响应头摘要、重新计算的摘要、平台描述符及子清单核验记录。
- `node-22-bookworm-slim.index.json`：registry 索引的原始响应字节。不要重新格式化，否则原始字节哈希会变化。
- `node-22-bookworm-slim.linux-amd64.manifest.json` 与 `node-22-bookworm-slim.linux-arm64.manifest.json`：按摘要读取的官方子清单原始字节。

这些是公开镜像元数据，没有项目配置、家庭数据、凭据或图像层。`.dockerignore` 排除 `docs/`，因此证据保存在源码仓库中，不宣称已包含在应用镜像里。

`node scripts/verify-container-source.js` 显式执行离线校验；也可通过 `require('./scripts/verify-container-source').verifyContainerSource({root})` 集成到发布检查。导入模块本身不读文件、不访问网络。`fetchedAt` 只记录获取清单时间，不代表构建完成。

`node --test test/container-source.test.js` 验证上述校验器，离线核对 Dockerfile 的唯一固定来源、OCI 多平台索引、原始字节哈希、目标平台描述符和子清单。离线哈希只能检查记录一致性，不能独立证明来源身份；官方来源核验是上述在线查询事实，测试不会重新访问 registry，也不以当前可变标签替换已固定摘要。

## 尚未解决的浮动来源

| 来源 | 当前状态 | 对可复现性的限制 |
| --- | --- | --- |
| Debian apt | Dockerfile 仍执行 `apt-get update`，系统包及传递依赖未锁版本，未使用固定快照仓库 | 不同时间的 ffmpeg、curl、tini、证书和时区数据等可能不同；固定基础镜像不能固定这些后续安装结果 |
| 可选识别的 apt 包 | `WITH_LOCAL_IDENTITY=true` 时额外安装 Python 等包，仍未锁版本与仓库快照 | 可选构建的安装结果仍会变化；本轮未执行该构建 |
| 可选 Python 依赖 | `scripts/install-identity.py` 使用 `numpy<3`、`opencv-python-headless>=4.10,<5`、`sherpa-onnx>=1.12,<2`，没有完整版本及哈希锁 | 包及传递依赖、各平台 wheel 可用性仍会变化 |
| 可选识别模型 | 两个 OpenCV 模型来自 `main` 路径，另一个模型来自公开 release 附件 | 下载后计算清单哈希不等于下载前用可信固定哈希验证；没有锁定全部上游内容 |
| 构建工具与产物 | 尚未固定并验收构建器、构建时间和完整产物比特级一致性 | 本轮不声称两次构建能得到相同最终镜像摘要 |

没有为了通过检查而伪造版本、下载哈希或依赖锁。上述身份组件的浮动来源仍保持记录；本地摄像头检测的新增安装路径见下节。本轮不安装 Docker 或虚拟机，也未拉取图像层。

## 未完成的验收与后续更新

当前工作环境没有 Docker 命令。本轮未执行 Docker build、容器启动、健康检查、amd64/arm64 实机验证或可选识别构建；这些仍须在具有 Docker 的目标环境使用虚构配置验收。官方基础镜像包含平台描述符，不能替代上述项目级验证。

固定摘要也会固定基础镜像的旧补丁状态，不自动跟随标签更新。后续更新应重新查询官方标签索引，核验原始字节与所需平台，成套更新 Dockerfile 和公开证据，再运行静态检查及目标环境构建验证。本轮没有外部发布镜像。

## 本地摄像头检测依赖（2026-11-25）

源码已加入可选 `onnxruntime-node@1.31.1` 与 `sharp@0.35.5`，由 `package-lock.json` 记录 npm 包及传递依赖完整性；这不证明各平台原生二进制均能加载。原生 CPU 检测不调用云模型，缺失时以未就绪状态降级，保留核心服务。

原生运行安装：

```sh
ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run camera-detection:setup -- --data-dir ./runtime
```

`--data-dir` 与 `HOMESENSE_DATA_DIR` 一致。`ONNXRUNTIME_NODE_INSTALL=skip` 避免安装脚本额外下载非必要运行包；实际 CPU 原生模块仍须在目标平台核验。模型安装命令显式下载公开 ONNX Model Zoo 的 `ssd_mobilenet_v1_12.onnx`，写入该数据目录的 `models/`，固定大小 **29,461,455 字节**，校验 SHA-256：

`b8fba5e404077d4048d27fcd1667e85e27e192eb9bf51e696c46a3acd7d21058`

模型 URL 虽指向上游 `main`，下载前的固定摘要与大小检查使变更后的内容不能被静默安装；这不替代上游许可证、训练数据和发布审查。安装器导入无下载副作用，不上传家庭画面。检测产生的短期目标不作为成员身份或执行授权。安装位置/朝向/高度/俯角/FOV的纯数学自动投影与可选四点精调共用该检测链，不额外安装另一套模型或增加云请求；两种映射都缺失时只报告检测数量。

Dockerfile 已加入 `ONNXRUNTIME_NODE_INSTALL=skip npm ci --omit=dev`、模型安装脚本与 `WITH_LOCAL_CAMERA_DETECTION` 构建参数（默认 `true`）；模型放在 `/opt/homesense-camera/models/`，通过 `HOMESENSE_DETECTOR_MODEL` 读取。设置构建参数为 `false` 时不下载模型，空间目标检测显示未就绪；不改变现有基础镜像摘要。

本节只记录源码与安装合同，**没有声称执行 Docker build、镜像启动、跨架构原生加载或真实住宅连续定位验收**。需在目标 Docker 环境完成 npm 原生包加载、模型校验、暂停/恢复、权限和数据挂载验证后，才能更新对应验收结论。
