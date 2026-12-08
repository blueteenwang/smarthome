const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('index-world.html','utf8');
function fixture(){
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',innerHTML:''});return nodes.get(id)};
 const context=vm.createContext({state:{devices:[]},perceptionState:null,$:node,document:{querySelectorAll:()=>[]},esc:s=>String(s),Date});
 const brief=source.slice(source.indexOf('function renderHomeBriefing('),source.indexOf('async function loadEnv('));
 const vision=source.slice(source.indexOf('function renderCameraScopeStatus('),source.indexOf('async function loadAnalysis('));
 vm.runInContext(brief+vision,context);return{context,node};
}
test('paused model perception preserves separate device sync facts and never promises intervention',()=>{
 const f=fixture();f.context.state.devices=[{state:'on',available:true}];f.context.perceptionState={enabled:false};f.context.renderHomeBriefing();
 assert.match(f.node('#briefing').textContent,/设备状态已同步；视觉分析已暂停/);assert.doesNotMatch(f.node('#briefing').textContent,/持续观察|介入|平稳/);
 f.context.renderAnalysisData({perceptionEnabled:false});assert.match(f.node('#suggestions').innerHTML,/暂停/);assert.doesNotMatch(f.node('#suggestions').innerHTML,/平稳|无需/);
});
test('empty and unavailable devices are unknown, not stable; missing occupancy never implies no people',()=>{
 const f=fixture();for(const devices of [[],[{state:'unavailable'}],[{state:'on',available:false}]]){f.context.state.devices=devices;f.context.renderHomeBriefing();assert.match(f.node('#briefing').textContent,/设备状态待确认/);}
 f.context.renderAnalysisData({});assert.equal(f.node('#homeState').textContent,'画面人员状态待确认');assert.match(f.node('#suggestions').innerHTML,/待确认/);assert.doesNotMatch(f.node('#presenceText').textContent,/平稳/);
});
test('fresh, stale and failed visual results update the same honest briefing without inventing execution',()=>{
 const f=fixture();f.context.state.devices=[{state:'off'}];f.context.renderAnalysisData({timestamp:Date.now(),parsed:{occupied:false}});assert.match(f.node('#briefing').textContent,/最近视觉分析/);assert.equal(f.node('#homeState').textContent,'画面中未检测到有人');assert.match(f.node('#suggestions').innerHTML,/暂无待确认建议/);
 f.context.renderAnalysisData({stale:true,parsed:{occupied:true}});assert.match(f.node('#briefing').textContent,/已过期/);assert.match(f.node('#suggestions').innerHTML,/待确认/);
 f.context.renderVisionFailure({message:'synthetic unavailable'});assert.match(f.node('#briefing').textContent,/暂不可用/);assert.doesNotMatch(f.node('#briefing').textContent,/介入|已照看/);
});

test('room cards distinguish no linked controls, unknown state and observed idle devices',()=>{
 const context=vm.createContext({});vm.runInContext(source.slice(source.indexOf('function roomRunningSummary('),source.indexOf('function renderRooms(')),context);
 assert.equal(context.roomRunningSummary([],[],[],[]),'尚未关联可控设备');
 assert.equal(context.roomRunningSummary([{state:'unknown'}],[],[],[{}]),'设备状态待确认');
 assert.equal(context.roomRunningSummary([{state:'off'}],[],[],[]),'已关联设备均未运行');
 assert.equal(context.roomRunningSummary([{state:'on'}],[{}],['Synthetic lamp'],[]),'Synthetic lamp');
});


test('privacy preview toggle reports current perception state without changing it or invoking the model',()=>{
 const start=source.indexOf("$('#privacyBtn').onclick="),end=source.indexOf(";$('#automationToggle').onclick=",start);
 assert.ok(start>=0&&end>start);
 for(const perceptionState of [{enabled:false},{enabled:true},null]){
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{style:{},textContent:''});return nodes.get(id)};
  const state={privacy:false},messages=[],calls=[];
  const context=vm.createContext({state,perceptionState,$:node,toast:value=>messages.push(value),releaseCameraConnection:()=>calls.push('release-preview'),startCamera:()=>calls.push('start-preview'),api:()=>{throw Error('preview must not change backend or invoke models')}});
  const before=JSON.stringify(perceptionState);vm.runInContext(source.slice(start,end),context);
  node('#privacyBtn').onclick();assert.equal(state.privacy,true);assert.equal(node('#camera').style.opacity,.08);assert.deepEqual(calls,['release-preview']);
  assert.match(messages[0],perceptionState===null?/状态待确认/:perceptionState.enabled?/仍开启/:/仍暂停/);
  if(perceptionState?.enabled!==true)assert.doesNotMatch(messages[0],/仍开启|仍运行/);
  node('#privacyBtn').onclick();assert.equal(state.privacy,false);assert.equal(node('#camera').style.opacity,1);assert.deepEqual(calls,['release-preview','start-preview']);assert.match(messages[1],/自动感知设置未改变/);
  assert.equal(JSON.stringify(perceptionState),before);
 }
});
