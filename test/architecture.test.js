const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { inspectArchitecture } = require("../scripts/architecture-check");

test("architecture gate rejects cycles, entry imports and reverse HTTP dependencies", (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "homesense-architecture-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "lib/services"), { recursive: true });
  fs.mkdirSync(path.join(root, "lib/routes"), { recursive: true });
  fs.writeFileSync(path.join(root, "server.js"), "module.exports = {};");
  fs.writeFileSync(
    path.join(root, "lib/services/fixture.js"),
    "require('../routes/fixture'); require('../../server');",
  );
  fs.writeFileSync(
    path.join(root, "lib/routes/fixture.js"),
    "require('../services/fixture');",
  );
  const result = inspectArchitecture(root);
  assert.ok(result.failures.some((x) => x.includes("dependency cycle")));
  assert.ok(
    result.failures.some((x) =>
      x.includes("must not import the application entry"),
    ),
  );
  assert.ok(result.failures.some((x) => x.includes("must not depend on HTTP")));
});

test("architecture gate checks size, syntax and missing modules without executing code", (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "homesense-architecture-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "lib"));
  fs.writeFileSync(
    path.join(root, "server.js"),
    "throw Error('must never execute');\n" + "\n".repeat(901),
  );
  fs.writeFileSync(path.join(root, "lib/broken.js"), "const x = ;");
  fs.writeFileSync(
    path.join(root, "lib/missing.js"),
    "require('./nonexistent-fixture')",
  );
  const result = inspectArchitecture(root);
  assert.ok(result.failures.some((x) => x.includes("exceeds")));
  assert.ok(result.failures.some((x) => x.includes("syntax error")));
  assert.ok(
    result.failures.some((x) => x.includes("missing local dependency")),
  );
});
