const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawnSync}=require('node:child_process');
const {createAutomationDefinitionStore}=require('../lib/automation-definition-store');
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'auto-cli-')),configPath=path.join(dir,'config.json');fs.writeFileSync(configPath,JSON.stringify({server:{port:49159},automation:{enabled:false,rules:[]}}));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return {dir,configPath};}
test('offline CLI refuses a live legacy service and safely migrates, rolls back and upgrades again',async t=>{
 const f=fixture(t),server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{if(server.listening)server.close()});
 const c=json(f.configPath);c.server.port=server.address().port;fs.writeFileSync(f.configPath,JSON.stringify(c));
 const run=(command,...extra)=>spawnSync(process.execPath,['scripts/automation-storage.js',command,'--config',f.configPath,'--data-dir',f.dir,...extra],{encoding:'utf8'});
 assert.equal(run('status').status,0);assert.equal(fs.existsSync(path.join(f.dir,'automation-store.sqlite')),false);
 assert.equal(run('migrate').status,1);assert.equal(run('migrate','--service-stopped').status,1);assert.equal(fs.existsSync(path.join(f.dir,'automation-store.sqlite')),false);
 await new Promise(resolve=>server.close(resolve));
 const migrated=run('migrate','--service-stopped');assert.equal(migrated.status,0,migrated.stderr);const revision=JSON.parse(migrated.stdout).revision;
 const store=createAutomationDefinitionStore({dataDir:f.dir,configPath:f.configPath});store.open();assert.equal(run('status').status,1);store.close();
 assert.equal(run('rollback','--service-stopped','--expected-revision',String(revision+1)).status,1);
 const rolled=run('rollback','--service-stopped','--expected-revision',String(revision));assert.equal(rolled.status,0,rolled.stderr);assert.equal(JSON.parse(rolled.stdout).phase,'rolled-back');
 assert.equal(run('migrate','--service-stopped').status,1);
 const upgraded=run('remigrate','--service-stopped','--expected-revision',String(revision));assert.equal(upgraded.status,0,upgraded.stderr);assert.equal(JSON.parse(upgraded.stdout).phase,'active');
});
test('offline backup refuses a live store, and canonical definitions survive restore/staging',t=>{
 const f=fixture(t),root=fs.mkdtempSync(path.join(os.tmpdir(),'auto-backup-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const s=createAutomationDefinitionStore({dataDir:f.dir,configPath:f.configPath});s.open();
 const r=s.read('rule');s.replace('rule',{items:[{id:'demo-safe',enabled:true,dryRun:true,name:'演示自动化'}],settings:r.settings},r.version);
 const backup=path.join(root,'backup'),restore=path.join(root,'restore'),stage=path.join(root,'stage');
 const run=(command,from,to)=>spawnSync(process.execPath,['scripts/data-admin.js',command,from,to,'--service-stopped'],{encoding:'utf8'});
 assert.equal(run('backup',f.dir,backup).status,1);assert.equal(fs.existsSync(backup),false);
 s.close();assert.equal(run('backup',f.dir,backup).status,0);assert.ok(fs.existsSync(path.join(backup,'automation-store.sqlite')));
 assert.equal(run('restore',backup,restore).status,0);assert.equal(run('migrate',restore,stage).status,0);
 const reopened=createAutomationDefinitionStore({dataDir:path.join(stage,'runtime'),configPath:path.join(stage,'config/config.json')});reopened.open();assert.equal(reopened.read('rule').items[0].id,'demo-safe');reopened.close();
});

function cli(f, command, ...extra) {
 return spawnSync(process.execPath, ['scripts/automation-storage.js', command, '--config', f.configPath, '--data-dir', f.dir, ...extra], { encoding: 'utf8', timeout: 10000 });
}
async function unusedSyntheticPort(f) {
 const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
 const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
 const config = json(f.configPath); config.server.port = port; fs.writeFileSync(f.configPath, JSON.stringify(config));
}
function aggregateFixture(f, checkpoint) {
 const owner = createAutomationDefinitionStore({ dataDir: f.dir, configPath: f.configPath, checkpoint }); owner.open();
 const aggregate = owner.aggregateStore();
 const service = require('../lib/automation-definition-service').createAutomationDefinitionService({ store: aggregate, validateScope() {}, validateAuthority() {} });
 const user = { role: 'admin', memberId: 'synthetic-admin' };
 const definition = service.create(user, { requestId: 'synthetic-create', mode: 'auto', authorization: { confirmed: true }, draft: {
  name: 'Synthetic initial name', scope: { spaceIds: ['synthetic-space'], memberIds: ['synthetic-admin'] }, policy: { type: 'lighting', config: {} },
  actions: [{ entityId: 'light.synthetic', domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 20, max: 60 } } }],
  preferenceUse: { scene: 'evening-lighting', attribute: 'brightness' }, constraints: { reserved: true, cooldownSec: 300 },
 } });
 const changed = service.update(user, definition.id, { requestId: 'synthetic-name-edit', expectedRevision: definition.revision, patch: { name: 'Synthetic latest name' } });
 return { owner, aggregate, service, definition: changed, revision: service.meta().revision };
}
test('offline CLI rolls active V2 back using latest definitions, disables execution and preserves private V2 archives', async t => {
 const f = fixture(t); await unusedSyntheticPort(f);
 const { owner, definition, revision } = aggregateFixture(f); owner.close();
 const status = cli(f, 'status'); assert.equal(status.status, 0, status.stderr);
 assert.equal(JSON.parse(status.stdout).schemaVersion, 2); assert.equal(JSON.parse(status.stdout).revision, revision);
 const wrong = cli(f, 'rollback', '--service-stopped', '--expected-revision', String(revision - 1));
 assert.equal(wrong.status, 1); assert.match(wrong.stderr, /AUTOMATION_VERSION_CONFLICT/);
 const rolled = cli(f, 'rollback', '--service-stopped', '--expected-revision', String(revision));
 assert.equal(rolled.status, 0, rolled.stderr); assert.equal(JSON.parse(rolled.stdout).phase, 'rolled-back');
 const config = json(f.configPath), care = json(path.join(f.dir, 'household-care.json'));
 assert.equal(config.automation.enabled, false);
 assert.equal(care.plans.find(item => item.id === definition.id).mode, 'observe');
 assert.equal(care.plans.find(item => item.id === definition.id).reserved, true);
 const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(f.dir, 'automation-store.sqlite'), { readOnly: true });
 const archive = JSON.parse(db.prepare("SELECT body FROM automation_aggregate_checkpoints WHERE id LIKE 'v2-rollback:%'").get().body);
 assert.equal(archive.definitions.find(item => item.id === definition.id).name, 'Synthetic latest name');
 assert.equal(archive.definitions.find(item => item.id === definition.id).authorization.status, 'valid');
 assert.equal(JSON.parse(db.prepare('SELECT body FROM automation_aggregate_meta').get().body).status, 'inactive'); db.close();
 assert.equal(/Synthetic|light\.synthetic|synthetic-admin/.test(status.stdout + rolled.stdout + rolled.stderr), false, 'CLI output must not expose private definition content');
 const repeat = cli(f, 'rollback', '--service-stopped', '--expected-revision', String(JSON.parse(rolled.stdout).revision));
 assert.equal(repeat.status, 0, repeat.stderr); assert.equal(JSON.parse(repeat.stdout).phase, 'rolled-back');
});
for (const phase of ['aggregate-rollback-before-commit', 'aggregate-rollback-prepared', 'rollback-care-written']) test('offline CLI resumes interrupted V2 rollback at ' + phase, async t => {
 const f = fixture(t); await unusedSyntheticPort(f); let armed = false, failed = false;
 const { owner, definition, revision } = aggregateFixture(f, point => {
  if (armed && point === phase && !failed) { failed = true; throw Error('synthetic interruption'); }
 });
 armed = true; assert.throws(() => owner.rollbackAggregate(revision)); owner.close();
 const status = cli(f, 'status'); assert.equal(status.status, 0, status.stderr);
 const pending = JSON.parse(status.stdout); assert.equal(pending.schemaVersion, 2); assert.equal(pending.revision, revision);
 const resumed = cli(f, 'rollback', '--service-stopped', '--expected-revision', String(pending.revision));
 assert.equal(resumed.status, 0, resumed.stderr); assert.equal(JSON.parse(resumed.stdout).phase, 'rolled-back');
 assert.equal(json(path.join(f.dir, 'household-care.json')).plans.some(item => item.id === definition.id && item.mode === 'observe'), true);
 assert.equal(json(f.configPath).automation.enabled, false);
});
