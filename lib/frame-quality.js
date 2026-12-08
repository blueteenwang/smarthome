const { spawn: defaultSpawn } = require('node:child_process');

// Conservative rejection of undecodable, blank and vertically smeared images.
// This is an input gate, not a claim that every accepted image is trustworthy.
function assessPixels(pixels, width = 128, height = 96) {
  if (pixels.length !== width * height) return { usable: false, reason: 'decode_failed' };
  let sum = 0, squares = 0;
  for (const value of pixels) { sum += value; squares += value * value; }
  const mean = sum / pixels.length, variance = squares / pixels.length - mean * mean;
  if (variance < 4) return { usable: false, reason: 'blank_frame' };
  // Corruption often starts partway down a frame. Check overlapping lower bands;
  // normal edges/curtains alone must not reject a whole room image.
  for (const start of [0, 0.25, 0.5, 0.65]) {
    const first = Math.floor(height * start);
    let dx = 0, dy = 0, count = 0, quietRows = 0;
    for (let y = first + 1; y < height; y++) {
      let rowDy = 0;
      for (let x = 1; x < width; x++) {
        dx += Math.abs(pixels[y * width + x] - pixels[y * width + x - 1]);
        const delta = Math.abs(pixels[y * width + x] - pixels[(y - 1) * width + x]);
        dy += delta; rowDy += delta; count++;
      }
      if (rowDy / (width - 1) < 2.5) quietRows++;
    }
    const horizontal = dx / count, vertical = dy / count;
    if (horizontal > 5 && horizontal > 7 * Math.max(vertical, 0.1) &&
        quietRows / (height - first - 1) > 0.9)
      return { usable: false, reason: 'vertical_smear' };
  }
  return { usable: true, reason: 'passed' };
}

function inspectFrame(frame, { spawn = defaultSpawn, timeoutMs = 4000 } = {}) {
  return new Promise(resolve => {
    let child, timer, finished = false, errors = '', chunks = [], bytes = 0;
    const finish = result => { if (finished) return; finished = true; clearTimeout(timer); resolve(result); };
    try {
      child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-err_detect', 'explode',
        '-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-vf', 'scale=128:96',
        '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
      timer = setTimeout(() => { finish({ usable: false, reason: 'quality_timeout' }); child.kill('SIGKILL'); }, timeoutMs);
      child.on('error', () => finish({ usable: false, reason: 'quality_unavailable' }));
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => { bytes += chunk.length; if (bytes <= 128 * 96) chunks.push(chunk); });
      child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-1000); });
      child.on('close', code => finish(code !== 0 || errors.trim() || bytes !== 128 * 96
        ? { usable: false, reason: 'decode_failed' } : assessPixels(Buffer.concat(chunks))));
      child.stdin.end(frame);
    } catch { finish({ usable: false, reason: 'quality_unavailable' }); }
  });
}
module.exports = { assessPixels, inspectFrame };
