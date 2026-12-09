// Compile product scripts and check local script references without running the UI.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const pages = [
  "login.html",
  "setup.html",
  "index-world.html",
  "account.html",
  "cameras.html",
  "spaces.html",
  "preferences.html",
  "lighting.html",
  "usage.html",
];
const scripts = new Set([
  "ui-integration.js",
  "interaction.js",
  ...fs
    .readdirSync("home3d")
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => "home3d/" + f),
]);
let failures = 0;
for (const file of pages) {
  try {
    const html = fs.readFileSync(file, "utf8");
    for (const match of html.matchAll(
      /<script\b([^>]*)>([\s\S]*?)<\/script>/g,
    )) {
      const src = match[1].match(/\bsrc=["']([^"']+)["']/);
      if (src && src[1].startsWith("/")) scripts.add(src[1].slice(1));
      else if (!src) new vm.Script(match[2], { filename: file });
    }
  } catch {
    console.error(file + ": missing file or invalid script");
    failures++;
  }
}
for (const file of scripts) {
  try {
    const code = fs.readFileSync(path.resolve(file), "utf8");
    if (file.endsWith(".mjs")) {
      if (
        spawnSync(process.execPath, ["--check", file], { encoding: "utf8" })
          .status !== 0
      )
        throw Error("module syntax");
      for (const match of code.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const target = match[1].startsWith("/")
          ? match[1].slice(1)
          : path.join(path.dirname(file), match[1]);
        if (!fs.existsSync(target)) throw Error("missing module");
      }
    } else new vm.Script(code, { filename: file });
  } catch {
    console.error(file + ": missing file or invalid script");
    failures++;
  }
}
// Follow shared CSS imports as well as page links so container packaging cannot silently lose the palette.
const styles = new Set();
function checkStyle(file) {
  if (styles.has(file)) return;
  styles.add(file);
  try {
    const css = fs.readFileSync(file, 'utf8');
    for (const match of css.matchAll(/@import\s+url\(["']([^"']+)["']\)/g))
      checkStyle(match[1].startsWith('/') ? match[1].slice(1) : path.join(path.dirname(file), match[1]));
  } catch {
    console.error(file + ': missing shared stylesheet'); failures++;
  }
}
for (const file of pages) {
  const html = fs.readFileSync(file, 'utf8');
  for (const match of html.matchAll(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/g))
    if (match[1].startsWith('/')) checkStyle(match[1].slice(1));
}

// Settings polish must not change geometry/typography of unrelated card components.
const workspace = fs
  .readFileSync("workspace.css", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");
for (const match of workspace.matchAll(/(?:^|[{}])\s*([^{}]+)\{/g)) {
  for (const selector of match[1].split(",")) {
    if (/^\.card(?:\s+(?:h[1-6]|p))?$/.test(selector.trim())) {
      console.error(
        "workspace.css: scope card styling to its feature; global card overrides can break device layouts",
      );
      failures++;
    }
  }
}
if (failures) process.exitCode = 1;
else
  console.log(
    "UI script check passed: " +
      pages.length +
      " product pages and " +
      scripts.size +
      " shared scripts. Browser interaction checks are still required.",
  );
