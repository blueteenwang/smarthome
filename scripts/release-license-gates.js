const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const LICENSE_NAMES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'];
function readLicense(file) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) return null;
    const bytes = fs.readFileSync(file), text = bytes.toString('utf8').trim();
    if (text.length < 120 || /\b(?:TODO|TBD|PLACEHOLDER)\b|待补|未声明/i.test(text)) return null;
    return bytes;
  } catch { return null; }
}
/** Records required documents; content checks do not certify ownership or legal validity. */
function inspectReleaseLicenseGates({ root = path.resolve(__dirname, '..') } = {}) {
  const project = LICENSE_NAMES.some(name => readLicense(path.join(root, name)));
  let core = false;
  try {
    const vendor = path.join(root, 'vendor/memory-core');
    const declaration = JSON.parse(fs.readFileSync(path.join(vendor, 'SNAPSHOT.json'), 'utf8')).source.license;
    if (declaration.status === 'declared' && LICENSE_NAMES.includes(declaration.path) && /^[a-f0-9]{64}$/.test(declaration.sha256)) {
      const bytes = readLicense(path.join(vendor, declaration.path));
      core = Boolean(bytes && createHash('sha256').update(bytes).digest('hex') === declaration.sha256);
    }
  } catch { /* Missing or damaged declarations cannot pass a release check. */ }
  return [
    { id: 'project-license-recorded', stage: 'license', ok: project, reason: project ? 'document-recorded-human-review-required' : 'missing-or-placeholder' },
    { id: 'memory-core-license-recorded', stage: 'license', ok: core, reason: core ? 'declared-document-hash-matches-human-review-required' : 'missing-undeclared-or-content-mismatch' },
  ];
}
function releaseVerdict({ checks, preflight = false }) {
  const failures = checks.filter(check => !check.ok && (!preflight || check.stage !== 'license'));
  return { exitCode: failures.length ? 1 : 0, result: failures.length ? 'BLOCKED' : 'CHECKS_PASSED',
    mode: preflight ? 'technical-preflight' : 'automated-release-checks', releaseReady: false, manualReviewRequired: true };
}
module.exports = { inspectReleaseLicenseGates, releaseVerdict };
