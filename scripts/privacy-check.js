#!/usr/bin/env node
const cp = require('node:child_process');
const fs = require('node:fs');
const {isReviewedPublicAsset}=require('../lib/public-asset-policy');
const git = args => cp.execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const ZERO = /^0+$/;
const rules = [
  ['private-address', /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/],
  ['api-key', /\bsk-[a-zA-Z0-9_-]{16,}\b/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}/],
  ['github-key', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['local-identity', /(?:\/Users\/[^/\s]+|[A-Za-z]:\\Users\\[^\\\s]+|@[A-Za-z0-9_-]+\.local\b)/],
  ['hardware-address', /\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b/],
  ['device-identifier', /\b(?:sensor|switch|light|climate|camera|binary_sensor)\.[a-zA-Z0-9_]*\d{6,}[a-zA-Z0-9_]*\b/],
  ['credential-url', /(?:rtsp|https?):\/\/(?!USER(?::PASSWORD|:PASS)?@)[^\s/"']+:[^\s/"']+@/]
];
function scan(name, content) {
  const findings = [];
  // Only reviewed public asset bytes; renamed or modified binaries remain blocked.
  if (isReviewedPublicAsset(name,content)) return findings;
  content = Buffer.isBuffer(content) ? content.toString('utf8') : content;
  if (/(?:^|\/)(?:config\.json|accounts\.json(?:\..*)?|\.env(?:\..*)?|memory\.json|.*\.sqlite(?:-wal|-shm|-journal)?|.*\.log|.*\.bak)$/.test(name) && !/(?:^|\/)\.env\.example$/.test(name)) findings.push('private-file');
  if (/(?:^|\/)product-analytics-state\.json(?:\.|$)/.test(name)) findings.push('private-file');
  if (/(?:^|\/)household-care\.json(?:\.|$)/.test(name)) findings.push('private-file');
  if (/(?:^|\/)(?:runtime|backups|face-data|member-features|identity-models|identity-env[^/]*|snapshots|audio|home3d-data)\//.test(name)) findings.push('private-directory');
  if (content.includes('\0') || /\.(?:png|jpe?g|webp|gif|mp4|wav|zip|gz|pdf|glb)$/i.test(name)) findings.push('manual-binary-review-required');
  for (const [rule, pattern] of rules) if (pattern.test(content)) findings.push(rule);
  return findings;
}
function commitsFor(local, remote) {
  // A privacy rewrite may deliberately remove the old remote commit locally.
  // Scan the entire proposed history in that case, rather than skipping checks.
  const remoteExists = !ZERO.test(remote) && cp.spawnSync('git', ['cat-file', '-e', remote + '^{commit}'], { stdio: 'ignore' }).status === 0;
  const exclusions = ZERO.test(remote) ? ['--not', '--remotes'] : remoteExists ? ['^' + remote] : [];
  return git(['rev-list', local, ...exclusions]).trim().split('\n').filter(Boolean);
}
function main() {
  const args = process.argv.slice(2);
  const modes = ['--working-tree', '--pre-push', '--release-history'];
  if (args.length > 1 || (args.length === 1 && !modes.includes(args[0]))) throw Error('Invalid privacy mode');
  const mode = args[0];
  let commits = [];
  if (mode === '--working-tree') {
    const names = new Set([...git(['diff', '--name-only', '-z', 'HEAD']).split('\0'), ...git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0')].filter(Boolean));
    const findings = [];
    for (const name of names) {
      if (!fs.existsSync(name)) continue;
      if (fs.lstatSync(name).isSymbolicLink()) { findings.push(name + ': unsupported-object'); continue; }
      for (const rule of scan(name, fs.readFileSync(name))) findings.push(name + ': ' + rule);
    }
    if (findings.length) { console.error('Privacy check BLOCKED (values redacted):\n' + findings.join('\n')); process.exitCode = 1; }
    else console.log('Working tree privacy scan passed for ' + names.size + ' changed/new paths; manual review required.');
    return;
  }
  if (mode === '--release-history') {
    // Release checks cover all reachable history, even commits already on a remote.
    if (git(['rev-parse', '--is-shallow-repository']).trim() !== 'false') throw Error('Complete history required');
    commits = git(['rev-list', 'HEAD']).trim().split('\n').filter(Boolean);
    if (!commits.length) throw Error('Release history unavailable');
  } else if (mode === '--pre-push') {
    for (const line of fs.readFileSync(0, 'utf8').trim().split('\n').filter(Boolean)) {
      const [, local, , remote] = line.split(/\s+/);
      if (!local || !remote) throw Error('Invalid push input');
      if (!ZERO.test(local)) commits.push(...commitsFor(local, remote));
    }
  } else {
    commits = git(['rev-list', 'HEAD', '--not', '--remotes']).trim().split('\n').filter(Boolean);
  }
  const findings = [], seen = new Set();
  for (const commit of new Set(commits)) {
    const changed = new Set(git(['diff-tree', '--root', '-m', '--no-commit-id', '--name-only', '-r', '-z', commit]).split('\0').filter(Boolean));
    const identity = git(['show', '-s', '--format=%an <%ae>%n%cn <%ce>%n%B', commit]);
    for (const rule of scan('commit-metadata', identity)) findings.push(commit.slice(0, 8) + ' metadata: ' + rule);
    for (const record of git(['ls-tree', '-r', '-z', commit]).split('\0').filter(Boolean)) {
      const separator = record.indexOf('\t');
      if (separator < 0) throw Error('Invalid tree record');
      const header = record.slice(0, separator), name = record.slice(separator + 1), [objectMode, type, oid] = header.split(' ');
      if (mode !== '--release-history' && !changed.has(name)) continue;
      const versionKey = JSON.stringify([name, objectMode, type, oid]);
      if (seen.has(versionKey)) continue; seen.add(versionKey);
      if (type !== 'blob' || objectMode === '120000') { findings.push(commit.slice(0,8) + ' ' + name + ': unsupported-object'); continue; }
      const content = cp.execFileSync('git', ['show', oid], { maxBuffer: 64 * 1024 * 1024 });
      for (const rule of scan(name, content)) findings.push(commit.slice(0, 8) + ' ' + name + ': ' + rule);
    }
  }
  if (findings.length) { console.error('Privacy check BLOCKED (values redacted):\n' + findings.join('\n')); process.exitCode = 1; }
  else console.log('Privacy check passed for ' + new Set(commits).size + (mode === '--release-history' ? ' reachable release-history commits.' : ' outgoing commits.') + ' Manual review still required.');
}
if (require.main === module) { try { main(); } catch { console.error('Privacy check failed; push blocked. Verify Git objects and scanner availability.'); process.exitCode = 1; } }
module.exports = { scan, commitsFor };
