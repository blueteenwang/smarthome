// Automated gate only: never publishes, grants devices, or certifies legal/field readiness.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { inspectReleaseLicenseGates, releaseVerdict } = require('./release-license-gates');
function main(args = process.argv.slice(2), { spawn = spawnSync } = {}) {
  if (args.some(arg => arg !== '--preflight') || args.length > 1) {
    console.error('Usage: node scripts/release-check.js [--preflight]'); return 2;
  }
  const root = path.resolve(__dirname, '..');
  const preflight = args.includes('--preflight'), checks = [];
  function run(id, command, argv) {
    const result = spawn(command, argv, { encoding: 'utf8', cwd: root, stdio: 'inherit' }), ok = result.status === 0;
    checks.push({ id, stage: 'technical', ok });
    console.log((ok ? 'PASS ' : 'BLOCKED ') + id);
    if (!ok && id === 'automated-tests' && (result.stdout || result.stderr)) console.error(result.stdout || result.stderr);
    return ok;
  }
  run('automated-tests', process.execPath, ['--test', ...fs.readdirSync(path.join(root, 'test')).filter(name => /\.test\.(?:js|mjs)$/.test(name)).map(name => 'test/' + name)]);
  run('architecture', process.execPath, ['scripts/architecture-check.js']);
  run('privacy-working-tree', process.execPath, ['scripts/privacy-check.js', '--working-tree']);
  run('diff-format', 'git', ['diff', '--check']);
  run('browser-script-syntax', process.execPath, ['scripts/ui-check.js']);
  run('memory-snapshot-content', process.execPath, ['scripts/verify-memory-snapshot.js', '--vendor-only']);
  run('container-source-content', process.execPath, ['scripts/verify-container-source.js']);
  const licenses = inspectReleaseLicenseGates({ root }); checks.push(...licenses);
  for (const check of licenses) console.log((check.ok ? 'PASS ' : preflight ? 'PENDING ' : 'BLOCKED ') + check.id + ': ' + check.reason);
  if (run('docker-available', 'docker', ['info'])) {
    if (run('container-build', 'docker', ['build', '-t', 'homesense:test', '.']))
      run('container-smoke', process.execPath, ['scripts/container-smoke.js']);
  }
  const verdict = releaseVerdict({ checks, preflight });
  console.log(JSON.stringify(verdict));
  console.log('PENDING human rights/release review, target deployment and long-term real-home evidence. Nothing was published.');
  return verdict.exitCode;
}
if (require.main === module) process.exitCode = main();
module.exports = { main };
