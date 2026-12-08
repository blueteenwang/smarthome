# 可选：本地照片实景视角

这是单张照片的**可见表面深度估计**，保留原照片的纹理，支持原机位查看和微小视差（当前视图限制约 ±2°）。它不能恢复家具背面、墙后空间或完整房间，也不能证明模型推测的尺寸和视场角准确。鱼眼、超广角、玻璃和细小植物容易失真。它与通用户型示意模型分开，不会移动 HA 设备或改变自动化权限。

本工具不随家庭服务启动，不添加默认容器依赖，不监听端口，不自动下载、安装或上传照片。当前已验证 macOS Apple M4 的 MPS 路径；CPU 和其他硬件的耗时需要另行实测。

## 1. 可选安装

下载依赖及公开权重需要网络；这一步只有入站下载，不处理家庭照片。安装在被 Git 忽略的本机目录，不将环境、权重、照片、生成模型或日志提交到仓库。

以下以已安装 Python 3.10 的 macOS 为例。先按 [PyTorch 官方说明](https://pytorch.org/get-started/locally/)选择相符的 Python 和平台安装包；不要安装 MoGe 项目的全部默认依赖（MoGe-3 需要不同的运行环境，本工具只使用 MoGe-2）。

```sh
RECON_DIR="runtime/local-reconstruction"
mkdir -p "$RECON_DIR"
python3.10 -m venv "$RECON_DIR/venv"
"$RECON_DIR/venv/bin/python" -m pip install --only-binary=:all: torch torchvision numpy scipy pillow opencv-python-headless trimesh huggingface-hub

git clone https://github.com/microsoft/MoGe.git "$RECON_DIR/MoGe"
git -C "$RECON_DIR/MoGe" checkout 74fbce054ebed49800de42d0ad0e83495065719a

git clone https://github.com/EasternJournalist/utils3d-moge.git "$RECON_DIR/utils3d"
git -C "$RECON_DIR/utils3d" checkout 62f09d58509485564e24d5d9f6aac9ee9ebc0c37
```

Linux CPU 用户应先按 PyTorch 官方页面选择 CPU wheel 源，避免无意安装大型 CUDA 运行库。本工具不提供 CUDA 推理参数。源码需保持固定提交且没有 tracked 文件修改，诊断会检查这两项。

所用模型是 [MoGe-2 ViT-S normal](https://huggingface.co/Ruicheng/moge-2-vits-normal)，固定 revision 为 `26b477f41595707c5db6770294c0d1721e8ed4ed`。将该 revision 的 `model.pt` 下载到上述目录。模型为 MIT，MoGe 代码为 MIT，其中 DINOv2 源码为 Apache-2.0；使用时保留上游许可文件。

- 权重大小：140,550,416 字节。
- SHA-256：`79a16621928c2bf0ed04659218c55c01075e950507f40bb3332fb4c873d3e1dc`。
- CLI 会核对固定字节大小和摘要；不会接受任意其他模型或自行下载缺失权重。
- 本机实验环境约 953 MB，权重约 134 MiB；不同平台和依赖版本可能不同。

## 2. 无照片诊断

```sh
"$RECON_DIR/venv/bin/python" scripts/reconstruct-room-photo.py --check \
  --model "$RECON_DIR/model.pt" \
  --moge-source "$RECON_DIR/MoGe" \
  --utils-source "$RECON_DIR/utils3d"
```

输出 `ready: true` 才表示依赖、固定源码版本和权重摘要符合要求。检查不打开照片、不创建输出，也不安装依赖。未就绪退出码为 2；`--help` 不要求安装机器学习库。

## 3. 离线生成

```sh
"$RECON_DIR/venv/bin/python" scripts/reconstruct-room-photo.py \
  --image "local-input.jpg" \
  --output "$RECON_DIR/output-001" \
  --model "$RECON_DIR/model.pt" \
  --moge-source "$RECON_DIR/MoGe" \
  --utils-source "$RECON_DIR/utils3d" \
  --device auto
```

输入支持 JPEG、PNG、WebP，最多 1600 万像素。输出必须是不存在的新目录，已有目录不会覆盖。生成阶段禁用 Python 网络连接、DNS 和遥测设置；照片只在本机处理。

输出包括 `visible-surface.glb` 和不含绝对路径、原始文件名或 EXIF 的 `report.json`。输入 EXIF 旋转会应用到图像，纹理重新编码去掉元数据；默认保留原分辨率纹理，最长边超过 2048 时缩小。生成物本身仍含家庭影像和几何，必须私有保存。

几何推理默认最长边 640，网格默认最长边 512、最多 15 万采样点，且不超过 30 万三角形。只拒绝跨越较大深度跳变的三角连接，不将整圈边缘像素抹掉。`--edge-threshold` 默认为 `0.08`，允许 `0.01–0.12`：更小会留下更多缝隙，更大可能产生错误连接。覆盖率是原机位 UV 三角面积指标，不是识别或还原准确率，也不保证新机位效果。有限侧移仍会暴露前景遮挡后的缺失区域，不能称为全景或完整房间漫游。

GLB 为自包含、静态、原照片照明的 unlit 材质，包含明确的原始拍摄机位。它不支持宣称“开灯后真实重光照”。调用方应限制每次进程执行时长、检查退出码及 `report.status === complete`，再通过已有模型校验和导入流程查看；不要将未完成输出自动应用到家庭空间。

## 4. 已知实测与验收边界

本机单张 1600×900 照片实验，640×360 推理：第一次进程总耗时约 138 秒，主要在首次安装后 macOS 二进制库加载校验；其中神经网络推理约 3.2 秒。后续独立进程总耗时约 3 秒、推理约 0.8–1.1 秒。这些是单机观测，不包含首次依赖或权重下载，也不构成其他照片、硬件或版本的性能承诺。

必须对照原图检查比例、轮廓、窗户、家具和深度缝隙，并检查有限视差；可见表面模型通过结构校验，不代表几何已真实还原。全屋拼接、真实尺寸标定、多角度融合和背面补全不属于本工具的已完成能力。
