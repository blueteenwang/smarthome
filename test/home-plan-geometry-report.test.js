const test=require('node:test'),assert=require('node:assert/strict');
const {generate}=require('../scripts/evaluate-home-plan');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
// Explicit synthetic one-pixel image; no household reference data.
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const box=(id,name,x,z)=>({id,name,polygon:[[x,z],[x+200,z],[x+200,z+200],[x,z+200]]});
function report(prediction,{uncertain=false}={}){
 const reference={regions:[box('synthetic-ref','Synthetic reference',100,100)],...(uncertain?{uncertain:['synthetic-ref']}: {})};
 const plan={x:0,z:0,width:10,depth:10,rotation:0};
 const room={id:prediction.id,name:prediction.name,x:0,z:0,rotation:0,points:prediction.polygon.map(([x,z])=>({x:x/100-5,z:z/100-5}))};
 return generate(reference,{rooms:[prediction]},{rooms:[room],plan},image);
}
test('HTML reports geometric false positives and misses even when the old name counter found a room',()=>{
 const {result,html}=report(box('synthetic-pred','Synthetic reference',700,700));
 assert.equal(result.accepted.matchedNames,1);assert.equal(result.accepted.geometryMetrics.tp,0);
 assert.match(html,/边界匹配 0\/1/);assert.match(html,/误框 1 · 漏框 1/);
 assert.match(html,/未达到匹配门槛/);assert.doesNotMatch(html,/<strong>名称/);assert.match(html,/未提供有效标注面积，不核算总面积/);assert.doesNotMatch(html,/标注面积相加 0㎡/);
});
test('correct geometry is visible independently of a wrong label while the complete gate still fails',()=>{
 const {result,html}=report(box('synthetic-pred','Synthetic different label',100,100));
 assert.equal(result.accepted.matchedNames,0);assert.equal(result.accepted.geometryMetrics.tp,1);assert.equal(result.accepted.passed,false);
 assert.match(html,/边界匹配 1\/1/);assert.match(html,/误框 0 · 漏框 0/);assert.match(html,/100\.0%/);
 assert.match(html,/未达到完整验收门槛/);assert.doesNotMatch(html,/>未保留</);
});
test('uncertain references remain counted and empty references are never rendered as perfect accuracy',()=>{
 const {html}=report(box('synthetic-pred','Synthetic reference',100,100),{uncertain:true});
 assert.match(html,/1 个参考有歧义，仍计入统计/);
 const empty=generate({regions:[]},{rooms:[]},{rooms:[],plan:{x:0,z:0,width:10,depth:10,rotation:0}},image);
 assert.match(empty.html,/尚无有效人工参考/);assert.doesNotMatch(empty.html,/边界匹配 0\/0/);
});
test('CLI prints aggregate geometry only and keeps identifying audit data in private files',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-geometry-report-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const ref=box('synthetic-private-reference-id','Synthetic private label',100,100),pred={...ref,id:'synthetic-private-prediction-id'};
 const inputs={'reference.json':{regions:[ref]},'raw.json':{rooms:[pred]},'proposal.json':{plan:{x:0,z:0,width:10,depth:10,rotation:0},rooms:[{id:pred.id,name:pred.name,x:0,z:0,rotation:0,points:pred.polygon.map(([x,z])=>({x:x/100-5,z:z/100-5}))}]}};
 for(const [name,value]of Object.entries(inputs))fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
 fs.writeFileSync(path.join(dir,'image.png'),image);
 const output=path.join(dir,'output');fs.mkdirSync(output);for(const name of ['evaluation.json','evaluation-report.html']){fs.writeFileSync(path.join(output,name),'old public report');fs.chmodSync(path.join(output,name),0o644);}
 const result=spawnSync(process.execPath,[path.resolve(__dirname,'../scripts/evaluate-home-plan.js'),...['reference.json','raw.json','proposal.json','image.png'].map(name=>path.join(dir,name)),output],{encoding:'utf8'});
 assert.equal(result.status,0);assert.equal(result.stderr,'');assert.doesNotMatch(result.stdout,/synthetic-private|Synthetic private|polygon|referenceIndex/);
 assert.deepEqual(JSON.parse(result.stdout).geometryMetrics,{tp:1,fp:0,fn:0,precision:1,recall:1,f1:1});
 const audit=JSON.parse(fs.readFileSync(path.join(output,'evaluation.json')));assert.equal(audit.accepted.geometryMetrics.pairs[0].referenceId,ref.id);
 assert.equal(fs.statSync(path.join(output,'evaluation.json')).mode&0o777,0o600);assert.equal(fs.statSync(path.join(output,'evaluation-report.html')).mode&0o777,0o600);
 const outside=path.join(dir,'outside.txt');fs.writeFileSync(outside,'synthetic untouched outside file');fs.unlinkSync(path.join(output,'evaluation-report.html'));fs.symlinkSync(outside,path.join(output,'evaluation-report.html'));
 const rerun=spawnSync(process.execPath,[path.resolve(__dirname,'../scripts/evaluate-home-plan.js'),...['reference.json','raw.json','proposal.json','image.png'].map(name=>path.join(dir,name)),output],{encoding:'utf8'});
 assert.equal(rerun.status,0);assert.equal(fs.readFileSync(outside,'utf8'),'synthetic untouched outside file');assert.equal(fs.lstatSync(path.join(output,'evaluation-report.html')).isSymbolicLink(),false);assert.equal(fs.statSync(path.join(output,'evaluation-report.html')).mode&0o777,0o600);assert.deepEqual(fs.readdirSync(output).sort(),['evaluation-report.html','evaluation.json']);

});
