const fs = require("node:fs");
const path = require("node:path");

function ensureFaceHelper({
  helperPath: FACE_HELPER_PATH,
  sourcePath: FACE_HELPER_SOURCE,
  execFileSync,
}) {
  if (fs.existsSync(FACE_HELPER_PATH)) return true;
  try {
    fs.mkdirSync(path.dirname(FACE_HELPER_PATH), { recursive: true });
    execFileSync(
      "/usr/bin/swiftc",
      [
        FACE_HELPER_SOURCE,
        "-o",
        FACE_HELPER_PATH,
        "-framework",
        "Vision",
        "-framework",
        "CoreGraphics",
        "-framework",
        "ImageIO",
      ],
      { timeout: 60000 },
    );
    return true;
  } catch (e) {
    console.error("[Face] Local Vision helper unavailable:", e.message);
    return false;
  }
}

module.exports = { ensureFaceHelper };
