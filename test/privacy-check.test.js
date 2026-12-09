const test = require('node:test');
const assert = require('node:assert/strict');
const { scan } = require('../scripts/privacy-check');
test('privacy scan blocks credentials, addresses, private files and binary review without disclosing values', () => {
  assert.ok(scan('example.txt', ['192','168','42','19'].join('.')).includes('private-address'));
  assert.ok(scan('example.txt', 'sk-' + 'a'.repeat(32)).includes('api-key'));
  assert.ok(scan('config.json', '{}').includes('private-file'));
  assert.ok(scan('household-care.json', '{}').includes('private-file'));
  assert.ok(scan('member-features/fixture.json', '{}').includes('private-directory'));
  assert.ok(scan('identity-env/bin/python', '').includes('private-directory'));
  assert.ok(scan('runtime/events.json', '{}').includes('private-directory'));
  assert.ok(scan('home3d-data/layout.json', '{}').includes('private-directory'));
  assert.ok(scan('photo.png', 'image').includes('manual-binary-review-required'));
  assert.deepEqual(scan('config.json.example', 'http://192.168.X.X:8123 YOUR_TOKEN'), []);
  assert.deepEqual(scan('.env.example', 'TOKEN=YOUR_TOKEN'), []);
});

test("automation SQLite journals are private",()=>{assert.ok(scan("automation-store.sqlite-journal", "synthetic").includes("private-file"));});

test('public reference binary approval requires exact bytes at its reviewed path',()=>{
 const fs=require('node:fs'),bytes=fs.readFileSync('vendor/models/reference-sofa.glb');
 assert.deepEqual(scan('vendor/models/reference-sofa.glb',bytes),[]);
 const changed=Buffer.from(bytes);changed[changed.length-1]^=1;
 assert.ok(scan('vendor/models/reference-sofa.glb',changed).includes('manual-binary-review-required'));
 assert.ok(scan('vendor/models/other.glb',bytes).includes('manual-binary-review-required'));
 assert.ok(scan('vendor/models/reference-sofa.glb',Buffer.from('unreviewed model')).includes('manual-binary-review-required'));
 assert.ok(scan('vendor/models/other.glb','unreviewed model').includes('manual-binary-review-required'));
});

const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const scanner = path.resolve('scripts/privacy-check.js');
function historyFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-release-history-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const repo = path.join(root, 'repo'); fs.mkdirSync(repo);
  const identity = { GIT_AUTHOR_NAME:'Synthetic Reviewer', GIT_AUTHOR_EMAIL:'synthetic@example.invalid',
    GIT_COMMITTER_NAME:'Synthetic Reviewer', GIT_COMMITTER_EMAIL:'synthetic@example.invalid' };
  const git = (args, extra = {}) => {
    const r = spawnSync('git', args, {cwd:repo,encoding:'utf8',env:{...process.env,...identity,...extra}});
    assert.equal(r.status,0,r.stderr); return r.stdout.trim();
  };
  git(['init','-b','main']);
  const commit = (message='Synthetic change', extra={}) => { git(['add','-A']); return git(['commit','-m',message],extra); };
  fs.writeFileSync(path.join(repo,'README.md'),'Synthetic public documentation'); commit();
  const run = (args=['--release-history'], cwd=repo, input) => spawnSync(process.execPath,[scanner,...args],{cwd,encoding:'utf8',input});
  return {root,repo,git,commit,run};
}
test('release history scans clean root and remote-reachable commits instead of only outgoing changes',t=>{
  const f=historyFixture(t);f.git(['update-ref','refs/remotes/origin/main','HEAD']);
  const ordinary=f.run([]);assert.equal(ordinary.status,0);assert.match(ordinary.stdout,/0 outgoing commits/);
  const release=f.run();assert.equal(release.status,0);assert.match(release.stdout,/1 reachable release-history commits/);
});
test('release history blocks an already remote secret even after its file was deleted',t=>{
  const f=historyFixture(t),secret='sk-'+'s'.repeat(32);
  fs.writeFileSync(path.join(f.repo,'historical.txt'),secret);f.commit();
  fs.unlinkSync(path.join(f.repo,'historical.txt'));f.commit();f.git(['update-ref','refs/remotes/origin/main','HEAD']);
  assert.equal(f.run([]).status,0,'default outgoing contract is unchanged');
  const result=f.run();assert.equal(result.status,1);assert.match(result.stderr,/historical\.txt: api-key/);
  assert.ok(!result.stderr.includes(secret));assert.equal(result.stdout,'');
});
test('release history scans root contents, symlinks and author metadata without exposing values',t=>{
  for(const kind of ['root-file','symlink','metadata']){
    const f=historyFixture(t),secret='sk-'+'m'.repeat(32);
    if(kind==='root-file'){f.git(['checkout','--orphan','synthetic-private-root']);f.git(['rm','-rf','.']);fs.writeFileSync(path.join(f.repo,'private.txt'),secret);f.commit();}
    if(kind==='symlink'){fs.symlinkSync('README.md',path.join(f.repo,'linked.txt'));f.commit();}
    if(kind==='metadata'){fs.writeFileSync(path.join(f.repo,'more.txt'),'Synthetic');f.commit('Synthetic metadata',{GIT_AUTHOR_NAME:'Synthetic '+secret});}
    f.git(['update-ref','refs/remotes/origin/main','HEAD']);const result=f.run();
    assert.equal(result.status,1);assert.match(result.stderr,kind==='metadata'?/metadata: api-key/:kind==='symlink'?/unsupported-object/:/private\.txt: api-key/);
    assert.ok(!result.stderr.includes(secret));
  }
});
test('historical symlink mode cannot hide behind a current regular blob with identical bytes',t=>{
  const f=historyFixture(t),file=path.join(f.repo,'mode-change.txt');
  fs.symlinkSync('README.md',file);f.commit();fs.unlinkSync(file);fs.writeFileSync(file,'README.md');f.commit();
  f.git(['update-ref','refs/remotes/origin/main','HEAD']);const result=f.run();
  assert.equal(result.status,1);assert.match(result.stderr,/mode-change\.txt: unsupported-object/);
});
test('release history refuses shallow repositories, missing HEAD and mixed or unknown modes',t=>{
  const f=historyFixture(t),shallow=path.join(f.root,'shallow');
  const clone=spawnSync('git',['clone','--depth','1','file://'+f.repo,shallow],{encoding:'utf8'});assert.equal(clone.status,0,clone.stderr);
  const result=f.run(['--release-history'],shallow);assert.equal(result.status,1);assert.equal(result.stdout,'');assert.match(result.stderr,/Privacy check failed/);
  const empty=path.join(f.root,'empty');fs.mkdirSync(empty);assert.equal(spawnSync('git',['init',empty],{encoding:'utf8'}).status,0);
  assert.equal(f.run(['--release-history'],empty).status,1);
  for(const args of [['--unknown'],['--release-history','--working-tree'],['--release-history','--pre-push'],['--release-history','--release-history'],['--working-tree','--pre-push']]){
    const r=f.run(args);assert.equal(r.status,1);assert.equal(r.stdout,'');assert.match(r.stderr,/Privacy check failed/);
  }
});

test('working-tree and pre-push modes preserve their explicit existing scopes',t=>{
  const f=historyFixture(t),remote=f.git(['rev-parse','HEAD']);f.git(['update-ref','refs/remotes/origin/main',remote]);
  const zero='0'.repeat(remote.length),push=(local,base)=>'refs/heads/main '+local+' refs/heads/main '+base+'\n';
  assert.equal(f.run(['--pre-push'],f.repo,push(remote,remote)).status,0);
  fs.writeFileSync(path.join(f.repo,'new.txt'),'sk-'+'p'.repeat(32));
  assert.equal(f.run(['--working-tree']).status,1);
  f.commit();const head=f.git(['rev-parse','HEAD']);
  assert.equal(f.run(['--pre-push'],f.repo,push(head,remote)).status,1);
  assert.equal(f.run(['--pre-push'],f.repo,push(zero,head)).status,0,'deleting a ref adds no objects');
});

// Rewritten remote IDs may be absent locally; every proposed commit still needs review.
test('privacy rewrite push with missing remote commit scans the complete proposed history',t=>{
 const f=historyFixture(t), missing='f'.repeat(40);
 let head=f.git(['rev-parse','HEAD']);
 const input=()=>`refs/heads/main ${head} refs/heads/main ${missing}\n`;
 assert.equal(f.run(['--pre-push'],f.repo,input()).status,0);
 const secret='sk-'+'z'.repeat(32);
 fs.writeFileSync(path.join(f.repo,'historical.txt'),secret);f.commit();
 fs.unlinkSync(path.join(f.repo,'historical.txt'));f.commit();head=f.git(['rev-parse','HEAD']);
 f.git(['update-ref','refs/remotes/origin/main','HEAD']);
 const result=f.run(['--pre-push'],f.repo,input());
 assert.equal(result.status,1);assert.match(result.stderr,/historical\.txt: api-key/);assert.ok(!result.stderr.includes(secret));
});
