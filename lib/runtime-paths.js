const path = require('node:path');

/** Pure path resolution; callers explicitly create private runtime directories. */
function resolveRuntimePaths({sourceDir, env = process.env}) {
  const source = path.resolve(sourceDir);
  const dataDir = path.resolve(env.HOMESENSE_DATA_DIR || env.HAVENMIND_DATA_DIR || env.NOVA_DATA_DIR || source);
  const snapshotDir = path.join(dataDir, 'snapshots');
  const audioDir = path.join(dataDir, 'audio');
  return {
    dataDir,
    snapshotDir,
    snapshotPath: path.join(snapshotDir, 'latest.jpg'),
    audioDir,
    audioPath: path.join(audioDir, 'latest.wav'),
    faceHelperPath: env.HOMESENSE_FACE_HELPER ? path.resolve(env.HOMESENSE_FACE_HELPER) : path.join(source, '.local', 'bin', 'face-vision'),
  };
}
module.exports = {resolveRuntimePaths};
