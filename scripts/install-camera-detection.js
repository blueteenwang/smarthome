#!/usr/bin/env node
// Explicit installation of a public model. Import performs no IO or downloads.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const MODEL = Object.freeze({
  name: 'ssd_mobilenet_v1_12.onnx',
  url: 'https://media.githubusercontent.com/media/onnx/models/main/validated/vision/object_detection_segmentation/ssd-mobilenetv1/model/ssd_mobilenet_v1_12.onnx',
  sha256: 'b8fba5e404077d4048d27fcd1667e85e27e192eb9bf51e696c46a3acd7d21058',
  size: 29461455,
});
async function install({ dataDir = path.resolve('runtime'), fetchModel = fetch } = {}) {
  const dir = path.join(dataDir, 'models'), target = path.join(dir, MODEL.name);
  const valid = bytes => bytes.length === MODEL.size && createHash('sha256').update(bytes).digest('hex') === MODEL.sha256;
  if (fs.existsSync(target) && valid(fs.readFileSync(target))) return { installed: true, reused: true, model: MODEL.name };
  const response = await fetchModel(MODEL.url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok || !response.body) throw Error('公开检测模型下载失败，请重试');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MODEL.size) throw Error('模型大小不符，未安装');
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  if (!valid(bytes)) throw Error('模型校验失败，未安装');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = target + '.' + randomUUID() + '.tmp';
  try { fs.writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 }); fs.renameSync(temporary, target); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  return { installed: true, reused: false, model: MODEL.name };
}
async function main(args = process.argv.slice(2)) {
  if (args.length && (args.length !== 2 || args[0] !== '--data-dir' || !args[1])) throw Error('用法: npm run camera-detection:setup -- --data-dir RUNTIME');
  return install({ dataDir: path.resolve(args[1] || process.env.HOMESENSE_DATA_DIR || 'runtime') });
}
if (require.main === module) main().then(result => console.log(JSON.stringify(result))).catch(() => { console.error('本地检测模型未安装，请检查网络后重试。'); process.exitCode = 1; });
module.exports = { MODEL, install, main };
