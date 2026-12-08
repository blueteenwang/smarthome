const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

/** Dependency-free guardrails. Syntax is compiled but application code is never run. */
function inspectArchitecture(root = path.resolve(__dirname, "..")) {
  const failures = [];
  const files = ["server.js"];
  function collect(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), {
      withFileTypes: true,
    })) {
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) collect(file);
      else if (entry.name.endsWith(".js")) files.push(file);
    }
  }
  collect("lib");
  const graph = new Map();
  for (const file of files) {
    const code = fs.readFileSync(path.join(root, file), "utf8");
    const limit =
      file === "server.js" ? 900 : file.startsWith("lib/routes/") ? 700 : 1100;
    if (code.split("\n").length > limit)
      failures.push(`${file}: exceeds ${limit} lines; split by responsibility`);
    try {
      new vm.Script(code, { filename: file });
    } catch {
      failures.push(`${file}: syntax error`);
    }
    const edges = [];
    for (const match of code.matchAll(
      /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    )) {
      if (!match[1].startsWith(".")) continue;
      const base = path.posix.normalize(
        path.posix.join(path.posix.dirname(file), match[1]),
      );
      const target = [base, base + ".js", base + "/index.js"].find(
        (candidate) =>
          fs.existsSync(path.join(root, candidate)) &&
          fs.statSync(path.join(root, candidate)).isFile(),
      );
      if (!target) {
        failures.push(`${file}: missing local dependency ${base}`);
        continue;
      }
      if (target === "server.js")
        failures.push(`${file}: modules must not import the application entry`);
      if (
        /^lib\/(services|adapters)\//.test(file) &&
        /^lib\/(routes|http)\//.test(target)
      )
        failures.push(
          `${file}: service/adapter must not depend on HTTP layers`,
        );
      edges.push(target);
    }
    graph.set(file, edges);
  }
  const done = new Set(),
    visiting = new Set();
  function walk(file, trail) {
    if (visiting.has(file)) {
      failures.push("dependency cycle: " + [...trail, file].join(" -> "));
      return;
    }
    if (done.has(file)) return;
    visiting.add(file);
    for (const next of graph.get(file) || []) walk(next, [...trail, file]);
    visiting.delete(file);
    done.add(file);
  }
  for (const file of files) walk(file, []);
  return { files: files.length, failures };
}
if (require.main === module) {
  const result = inspectArchitecture();
  if (result.failures.length) {
    result.failures.forEach((message) => console.error(message));
    process.exitCode = 1;
  } else
    console.log(
      `Architecture check passed: ${result.files} files; syntax, size, local dependencies and layer cycles.`,
    );
}
module.exports = { inspectArchitecture };
