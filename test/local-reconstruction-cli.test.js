const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const script=path.resolve('scripts/reconstruct-room-photo.py');
const run=args=>spawnSync('python3',[script,...args],{encoding:'utf8',timeout:20000});
test('optional reconstruction help works without importing ML dependencies or requiring photographs',()=>{
 const result=run(['--help']);assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/--check/);assert.match(result.stdout,/--moge-source/);assert.match(result.stdout,/offline/);
});
test('diagnostics do not open a photo, create output, expose local paths or install dependencies',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-local-reconstruction-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const output=path.join(root,'must-not-exist'),missing=path.join(root,'missing-private-photo.jpg');
 const result=run(['--check','--image',missing,'--output',output]);
 assert.equal(result.status,2,result.stderr);const state=JSON.parse(result.stdout);
 assert.equal(state.ready,false);assert.equal(state.network,'disabled');assert.equal(state.cloud_model_calls,0);
 assert.equal(fs.existsSync(output),false);assert.equal(result.stdout.includes(root),false);assert.equal(result.stderr,'');
});
test('existing output is preserved and rejected before any model or photo processing',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-local-output-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const photo=path.join(root,'synthetic.jpg'),output=path.join(root,'existing');fs.writeFileSync(photo,'synthetic source');fs.mkdirSync(output);fs.writeFileSync(path.join(output,'keep.txt'),'keep');
 const result=run(['--image',photo,'--output',output]);assert.equal(result.status,2);
 assert.equal(JSON.parse(result.stderr).code,'output-already-exists');assert.equal(fs.readFileSync(path.join(output,'keep.txt'),'utf8'),'keep');assert.equal(fs.readFileSync(photo,'utf8'),'synthetic source');
 assert.equal(result.stderr.includes(root),false);
});
test('bad model, resolution and source setup fail closed without allocating a reconstruction directory',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-model-setup-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const model=path.join(root,'model.pt'),photo=path.join(root,'synthetic.jpg'),output=path.join(root,'new-output');fs.writeFileSync(model,'untrusted model');fs.writeFileSync(photo,'synthetic');
 const checked=run(['--check','--model',model]);assert.equal(checked.status,2);assert.equal(JSON.parse(checked.stdout).model.sha256_ok,false);
 const invalid=run(['--image',photo,'--output',output,'--mesh-size','2048']);assert.equal(JSON.parse(invalid.stderr).code,'invalid-resolution');
 const missing=run(['--image',photo,'--output',output,'--model',model]);assert.equal(JSON.parse(missing.stderr).code,'local-runtime-not-ready-use-check');assert.equal(fs.existsSync(output),false);
});
