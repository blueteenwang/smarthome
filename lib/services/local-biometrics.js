const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { writeJsonAtomic } = require("../atomic-json");
function cosine(a, b) {
  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    a.length !== b.length ||
    !a.length
  )
    return -1;
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) return -1;
    dot += a[i] * b[i];
    aa += a[i] ** 2;
    bb += b[i] ** 2;
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : -1;
}
function createLocalBiometrics({
  dataDir,
  modelDir,
  python,
  now = Date.now,
  extract,
} = {}) {
  const directory = path.join(dataDir, "member-features");
  const samples = new Map(),
    generation = new Map(),
    repeated = new Map();
  let busy = false;
  const featureFile = (memberId, kind) =>
    path.join(
      directory,
      crypto
        .createHash("sha256")
        .update(memberId + ":" + kind)
        .digest("hex") + ".json",
    );
  function available(kind) {
    return Boolean(
      python &&
        fs.existsSync(python) &&
        (kind === "face"
          ? ["face_detection_yunet.onnx", "face_recognition_sface.onnx"].every(
              (f) => fs.existsSync(path.join(modelDir, f)),
            )
          : fs.existsSync(path.join(modelDir, "speaker.onnx"))),
    );
  }
  function status() {
    return {
      localOnly: true,
      face: available("face"),
      voice: available("voice"),
      note: "声音只作辅助证据；相似分数不代表准确概率",
    };
  }
  async function embedding(kind, bytes) {
    if (extract) return extract(kind, bytes);
    if (!available(kind)) throw Error("本地识别组件尚未安装，请查看部署文档");
    // Pipe samples through memory; a terminated process must not leave raw
    // enrollment media behind in persistent storage or a backup.
    return new Promise((resolve, reject) => {
      const child = execFile(
        python,
        [
          path.resolve(__dirname, "../../scripts/identity-local.py"),
          kind,
          "-",
          modelDir,
        ],
        { timeout: 20000, maxBuffer: 128 * 1024 },
        (error, stdout) => {
          if (error)
            return reject(
              Error("本地识别未完成，请检查清晰度、单人画面或语音长度"),
            );
          try {
            resolve(JSON.parse(stdout));
          } catch {
            reject(Error("本地识别结果无效"));
          }
        },
      );
      child.stdin.on("error", () => {});
      child.stdin.end(bytes);
    });
  }
  function validate(result, kind) {
    if (
      result?.kind !== kind ||
      !Array.isArray(result.vector) ||
      result.vector.length < 16 ||
      result.vector.length > 4096 ||
      !result.vector.every(Number.isFinite) ||
      !result.vector.some((v) => v !== 0)
    )
      throw Error("识别特征无效");
    if (kind === "face" && result.count !== 1)
      throw Error("登记时画面必须只有一张清晰人脸");
    if (kind === "voice" && !(result.duration >= 3 && result.duration <= 30))
      throw Error("请提供3–30秒单人清晰语音");
  }
  function load(memberId, kind) {
    const key = memberId + ":" + kind;
    if (!samples.has(key)) {
      let values = [];
      try {
        values =
          JSON.parse(fs.readFileSync(featureFile(memberId, kind))).samples ||
          [];
      } catch (e) {
        if (e.code !== "ENOENT") throw Error("本地特征无法读取，请重新登记");
      }
      samples.set(key, values);
    }
    return samples.get(key);
  }
  async function enroll(memberId, kind, bytes, {assertAuthorized=()=>{}} = {}) {
    assertAuthorized();
    if (
      !["face", "voice"].includes(kind) ||
      !Buffer.isBuffer(bytes) ||
      bytes.length < 1000 ||
      bytes.length > 8 * 1024 * 1024
    )
      throw Error("样本需为1KB–8MB");
    if (busy) throw Error("本地识别忙，请稍后重试");
    const key = memberId + ":" + kind,
      version = generation.get(key) || 0;
    busy = true;
    try {
      const result = await embedding(kind, bytes);
      assertAuthorized();
      validate(result, kind);
      if ((generation.get(key) || 0) !== version) throw Error("登记已取消");
      const before = load(memberId, kind);
      const values = [
        ...before,
        { vector: result.vector, engine: result.engine, at: now() },
      ].slice(-5);
      assertAuthorized();
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.chmodSync(directory, 0o700);
      writeJsonAtomic(featureFile(memberId, kind), { samples: values });
      samples.set(key, values);
      repeated.clear();
      return {
        sampleCount: values.length,
        localOnly: true,
        originalsRetained: false,
        rollback: () => {
          writeJsonAtomic(featureFile(memberId, kind), { samples: before });
          samples.set(key, before);
        },
      };
    } finally {
      busy = false;
    }
  }
  function clear(memberId, kind) {
    const key = memberId + ":" + kind;
    generation.set(key, (generation.get(key) || 0) + 1);
    try {
      fs.unlinkSync(featureFile(memberId, kind));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    samples.delete(key);
    repeated.clear();
  }
  async function recognize(kind, bytes, members, scopeKey) {
    if (busy || !members.length) return null;
    busy = true;
    try {
      const result = await embedding(kind, bytes);
      if (kind === "face" && result.count !== 1) {
        repeated.delete(scopeKey + ":" + kind);
        return { memberIds: [], ambiguous: result.count > 1, verified: false };
      }
      validate(result, kind);
      const ranked = members
        .map((memberId) => ({
          memberId,
          score: Math.max(
            -1,
            ...load(memberId, kind)
              .filter((s) => s.engine === result.engine)
              .map((s) => cosine(s.vector, result.vector)),
          ),
        }))
        .sort((a, b) => b.score - a.score);
      const threshold = kind === "face" ? 0.55 : 0.75,
        margin = kind === "face" ? 0.12 : 0.15;
      const best = ranked[0];
      if (
        !best ||
        best.score < threshold ||
        best.score - (ranked[1]?.score ?? -1) < margin
      ) {
        repeated.delete(scopeKey + ":" + kind);
        return { memberIds: [], verified: false };
      }
      const key = scopeKey + ":" + kind,
        previous = repeated.get(key),
        at = now();
      const stable =
        previous?.memberId === best.memberId &&
        at - previous.at >= 1500 &&
        at - previous.at < 20000;
      if (!previous || at - previous.at >= 1500)
        repeated.set(key, { memberId: best.memberId, at });
      if (repeated.size > 200) repeated.delete(repeated.keys().next().value);
      return {
        memberIds: [best.memberId],
        verified: kind === "face" && stable,
        score: best.score,
      };
    } finally {
      busy = false;
    }
  }
  return {
    status,
    enroll,
    clear,
    recognize,
    count: (memberId, kind) => load(memberId, kind).length,
  };
}
module.exports = { createLocalBiometrics, cosine };
