// Synthetic shell environments only: never starts a real application or Docker daemon.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const starter = path.resolve(__dirname, '../distribution/docker-starter');
function fixture(t, {cli = 'path', app = false, ready = false, context = 'default', host = '', launchReady = true, compose = true, platform = 'Darwin', unavailableFinder = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-starter-environment-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const bin = path.join(root, 'bin'), home = path.join(root, 'home'), state = path.join(root, 'state'), launch = path.join(root, 'starter');
  for (const dir of [bin, home, state, launch]) fs.mkdirSync(dir);
  for (const name of ['dirname', 'seq', 'sed', 'tail']) {
    const result = spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'synthetic', name], {encoding: 'utf8'});
    assert.equal(result.status, 0); fs.symlinkSync(result.stdout.trim(), path.join(bin, name));
  }
  const script = (file, source) => {fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, '#!/bin/sh\n' + source, {mode: 0o755});};
  script(path.join(bin, 'uname'), 'case "$1" in -m) echo arm64;; *) echo "$SYNTHETIC_PLATFORM";; esac\n');
  script(path.join(bin, 'open'), 'printf "open %s\\n" "$*" >> "$SYNTHETIC_STATE/events"\nif [ "$SYNTHETIC_LAUNCH_READY" = 1 ]; then : > "$SYNTHETIC_STATE/ready"; fi\n');
  script(path.join(bin, 'sleep'), 'printf "sleep\\n" >> "$SYNTHETIC_STATE/events"\n');
  const docker = `printf "docker %s\\n" "$*" >> "$SYNTHETIC_STATE/events"
case "$1" in
  info) [ -f "$SYNTHETIC_STATE/ready" ]; exit $?;;
  context) echo "$SYNTHETIC_CONTEXT"; exit 0;;
  compose)
    case "$2" in
      version) [ "$SYNTHETIC_COMPOSE" = 1 ]; exit $?;;
      up|stop) exit 0;;
      exec) case "$*" in *healthz*) exit 0;; *) exit 1;; esac;;
      logs) exit 0;;
    esac;;
esac
exit 1
`;
  if (cli !== 'missing') script(cli === 'home' ? path.join(home, '.docker/bin/docker') : cli === 'app' ? path.join(home, 'Applications/Docker.app/Contents/Resources/bin/docker') : path.join(bin, 'docker'), docker);
  if (app) fs.mkdirSync(path.join(home, 'Applications/Docker.app'), {recursive: true});
  if (ready) fs.writeFileSync(path.join(state, 'ready'), 'synthetic readiness');
  for (const name of ['start.sh', 'stop.sh', 'docker-env.sh']) {
    const source = path.join(starter, name); assert.ok(fs.existsSync(source), name + ' must be distributed');
    fs.copyFileSync(source, path.join(launch, name));
  }
  // Only replace external discovery dependencies in the copied fixture, never the source.
  // The daemon/readiness/Compose flow remains the actual distributed shell implementation.
  fs.appendFileSync(path.join(launch, 'docker-env.sh'), '\nhomesense_docker_app() { if [ -d "$HOME/Applications/Docker.app" ]; then printf "%s\\n" "$HOME/Applications/Docker.app"; else return 1; fi; }\n');
  if (unavailableFinder) fs.appendFileSync(path.join(launch, 'docker-env.sh'), '\nhomesense_find_docker() { return 1; }\n');
  const env = {PATH: bin, HOME: home, SYNTHETIC_STATE: state, SYNTHETIC_CONTEXT: context,
    SYNTHETIC_PLATFORM: platform, SYNTHETIC_LAUNCH_READY: launchReady ? '1' : '0', SYNTHETIC_COMPOSE: compose ? '1' : '0'};
  if (host) env.DOCKER_HOST = host;
  return {
    run(name = 'start.sh', args = []) { return spawnSync('/bin/sh', [path.join(launch, name), ...args], {env, encoding: 'utf8', timeout: 10000, maxBuffer: 1024 * 1024}); },
    sourceOnly() { return spawnSync('/bin/sh', ['-c', '. "$1"', 'synthetic', path.join(starter, 'docker-env.sh')], {env, encoding: 'utf8', timeout: 10000}); },
    events() {try {return fs.readFileSync(path.join(state, 'events'), 'utf8');} catch {return ''; }},
  };
}

test('sourcing the Docker helper has no engine, application or network side effects', t => {
  const f = fixture(t, {app: true}), result = f.sourceOnly();
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stdout, ''); assert.equal(result.stderr, '');
  assert.equal(f.events(), '');
});

test('invalid ports are rejected before Docker discovery or Desktop startup', t => {
  for (const port of ['0', '65536', 'not-a-port']) {
    const f = fixture(t, {app: true}), result = f.run('start.sh', [port]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /端口/); assert.equal(f.events(), '');
  }
});

test('missing Docker CLI gives an actionable installation path without attempting compose', t => {
  const f = fixture(t, {cli: 'missing', platform: 'Linux'}), result = f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /https:\/\//);
  assert.match(result.stdout + result.stderr, /Linux/);
  assert.doesNotMatch(f.events(), /docker compose|open /);
});

test('a Mac without an available CLI receives Apple silicon installation guidance', t => {
  const f = fixture(t, {cli: 'missing', unavailableFinder: true}), result = f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /https:\/\/docs\.docker\.com\/desktop/);
  assert.match(result.stdout + result.stderr, /Apple Silicon|Apple 芯片|M[1234]|arm64/i);
  assert.doesNotMatch(f.events(), /docker compose|open /);
});

test('Docker installed in the home CLI directory works even when it is absent from PATH', t => {
  const f = fixture(t, {cli: 'home', ready: true}), result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(f.events(), /docker compose up -d --build/);
  assert.doesNotMatch(f.events(), /open .*Docker/);
});

test('the CLI bundled in a home-directory Docker Desktop application is discovered without PATH changes', t => {
  const f = fixture(t, {cli: 'app', ready: true}), result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(f.events(), /docker compose up -d --build/);
  assert.doesNotMatch(f.events(), /open .*Docker/);
});

test('an installed stopped Docker Desktop is opened and checked before compose starts', t => {
  const f = fixture(t, {app: true}), result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const events = f.events();
  assert.match(events, /open .*Docker/);
  assert.ok(events.indexOf('open ') < events.indexOf('docker compose up -d --build'));
  assert.ok(events.lastIndexOf('docker info', events.indexOf('docker compose up')) > events.indexOf('open '));
});

test('the Docker Desktop context also permits startup without switching its selection', t => {
  const f = fixture(t, {app: true, context: 'desktop-linux'}), result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(f.events(), /open .*Docker/); assert.match(f.events(), /docker compose up/);
  assert.doesNotMatch(f.events(), /docker context use/);
});

test('a failed Docker Desktop start stops after bounded readiness checks without compose', t => {
  const f = fixture(t, {app: true, launchReady: false}), result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(f.events(), /open .*Docker/);
  assert.doesNotMatch(f.events(), /docker compose/);
  const attempts = f.events().split('\n').filter(line => line === 'docker info').length;
  assert.ok(attempts > 1 && attempts <= 130, 'readiness attempts must have a finite budget');
});

test('a remote Docker context is never replaced or started by a local Desktop action', t => {
  const f = fixture(t, {app: true, context: 'synthetic-remote'}), result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.doesNotMatch(f.events(), /open |docker context use|docker compose/);
});

test('an explicit DOCKER_HOST cannot silently trigger or switch local Docker Desktop', t => {
  const f = fixture(t, {app: true, host: 'tcp://synthetic-engine.invalid:2376'}), result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.doesNotMatch(f.events(), /open |docker context use|docker compose/);
});

test('a missing Compose plugin blocks application startup after Docker is ready', t => {
  const f = fixture(t, {ready: true, compose: false}), result = f.run();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, /Compose/);
  assert.doesNotMatch(f.events(), /docker compose up/);
});

test('stopping a running home-directory Docker installation preserves volumes', t => {
  const f = fixture(t, {cli: 'home', ready: true}), result = f.run('stop.sh');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(f.events(), /docker compose stop/);
  assert.doesNotMatch(f.events(), /down|volume rm|open .*Docker/);
});
