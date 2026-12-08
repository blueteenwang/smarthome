const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('automation-workspace.js','utf8');
function fixture(respond) {
  class Element {
    constructor(tag) {this.tag=tag;this.children=[];this.dataset={};this.attrs={};this.listeners={};this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.classList={add(){}};}
    append(...items) {for(const item of items){item.parent=this;this.children.push(item);}}
    replaceChildren(...items) {this.children=[];this.append(...items);}
    setAttribute(key,value) {this.attrs[key]=String(value);if(key==='id')this.id=value;if(key==='value')this.value=value;if(key==='type')this.type=value;if(key.startsWith('data-'))this.dataset[key.slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())]=value;}
    toggleAttribute(key,value) {if(value)this.attrs[key]='';else delete this.attrs[key];}
    addEventListener(name,fn) {this.listeners[name]=fn;}
    querySelectorAll(selector) {const result=[];const match=e=>{if(selector.startsWith('#'))return e.id===selector.slice(1);const m=selector.match(/^(\w+)?\[([^=\]]+)(?:="([^"]*)")?\]$/);if(m)return (!m[1]||e.tag===m[1])&&(m[2].startsWith('data-')?Object.hasOwn(e.dataset,m[2].slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())):e[m[2]]!==undefined)&&(m[3]===undefined||(m[2].startsWith('data-')?e.dataset[m[2].slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())]:e[m[2]])===m[3]);return e.tag===selector;};const walk=e=>{for(const c of e.children){if(match(c))result.push(c);walk(c);}};walk(this);return result;}
    querySelector(selector) {return this.querySelectorAll(selector)[0]||null;}
    set innerHTML(html) {this.children=[];const stack=[this];for(const match of html.matchAll(/<\/?([\w-]+)([^>]*)>/g)){if(match[0].startsWith('</')){if(stack.length>1)stack.pop();continue;}const child=new Element(match[1]);for(const attr of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)){child.setAttribute(attr[1],attr[2]??'');if(attr[1]==='hidden')child.hidden=true;}stack.at(-1).append(child);if(!['input','br','meta','link'].includes(child.tag))stack.push(child);}}
    get options() {return this.children.filter(c=>c.tag==='option');}
    emit(type) {let current=this;const event={type,target:this};while(current){current.listeners[type]?.(event);current=current.parent;}}
  }
  const body=new Element('body'),mount=new Element('div');mount.id='mount';body.append(mount);
  const find=id=>body.querySelector('#'+id),calls=[],errors=[],confirms=[],closed=[];
  let seq=0;
  const context=vm.createContext({window:{},document:{createElement:tag=>new Element(tag),body},crypto:{randomUUID:()=>`00000000-0000-4000-8000-${String(++seq).padStart(12,'0')}`},
    HomeUI:{find,open(){},close:id=>closed.push(id),busy(){},error:(id,message)=>errors.push(message),confirm:async options=>{confirms.push(options);return true;}},
    fetch:async(url,options={})=>{const input=options.body?JSON.parse(options.body):undefined;calls.push({url,method:options.method,input});return respond(url,input,options.method);}});
  vm.runInContext(source,context);const app=context.window.HomeAutomations.create({mount});
  return {app,find,context,calls,errors,confirms,closed,mount,
    submit:()=>find('automationTaskForm').onsubmit({preventDefault(){}}),
    change:(id,value)=>{const input=find(id);input.value=value;return input.onchange?.();}};
}
const options={spaces:[{id:'synthetic-room',name:'示例空间'}],devices:[{entityId:'light.synthetic',name:'示例灯',domain:'light',spaceId:'synthetic-room',available:true,attributes:{supported_color_modes:['brightness']}}],members:[{memberId:'synthetic-member',displayName:'示例成员'}],policies:['structured','lighting']};
const definition={id:'synthetic-automation',revision:1,name:'示例自动化',mode:'suggest',scope:{spaceIds:['synthetic-room'],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',conditions:[{kind:'occupancy',space:'synthetic-room',operator:'eq',value:'occupied'}],durationSec:10,confidenceThreshold:.65}},actions:[{entityId:'light.synthetic',domain:'light',service:'turn_on',params:{}}],constraints:{cooldownSec:300}};
const ok=data=>({ok:true,status:200,json:async()=>data});
function basic(url,input) {if(url.endsWith('/options'))return ok(options);if(input)return ok({definition:{...definition,...input.draft,mode:input.mode}});return ok({definitions:[definition]});}
async function newDraft(app) {await app.app.open();app.find('awName').value='新的示例自动化';const target=app.find('awActions').querySelector('[data-aw-target]');target.value='light.synthetic';target.onchange();}

test('new authoring uses one canonical request, default suggest and explicit device scope',async()=>{
 const app=fixture(basic);await newDraft(app);await app.submit();const write=app.calls.find(c=>c.method==='POST');
 assert.equal(write.url,'/api/automations');assert.equal(write.input.mode,'suggest');assert.equal(write.input.draft.actions[0].entityId,'light.synthetic');assert.equal(write.input.draft.policy.config.conditions[0].space,'synthetic-room');assert.equal(write.input.expectedRevision,undefined);assert.ok(write.input.requestId);assert.equal(app.closed.length,1);
});
test('auto cannot be submitted by changing mode without reviewing and consenting to concrete scope',async()=>{
 const app=fixture(basic);await app.app.open(definition);app.change('awMode','auto');await app.submit();assert.equal(app.calls.some(c=>c.method==='PUT'),false);assert.match(app.errors.at(-1),/明确允许/);
 app.find('awConsent').checked=true;app.find('awConsent').emit('input');assert.equal(app.find('awConsent').checked,true);await app.submit();const input=app.calls.find(c=>c.method==='PUT').input;assert.equal(input.mode,'auto');assert.equal(input.authorization.confirmed,true);assert.equal(input.expectedRevision,1);assert.match(app.find('awGrantScope').textContent,/示例空间.*不读取成员身份或个人偏好.*示例灯/);assert.equal(app.find('awMembersField').hidden,true);
});
test('lighting template only saves existing opening capability with brightness bounds and no automatic closing',async()=>{
 const app=fixture(basic);await app.app.open();app.find('awName').value='晚间照明示例';app.change('awPolicy','lighting');const target=app.find('awActions').querySelector('[data-aw-target]');target.value='light.synthetic';target.onchange();await app.submit();const input=app.calls.find(c=>c.method==='POST').input;assert.deepEqual(input.draft.actions.map(a=>a.service),['turn_on']);assert.deepEqual(input.draft.actions[0].parameterConstraints,{brightness:{min:1,max:100}});
});
test('failed and cancelled tasks retain draft; changed payload creates a new request ID',async()=>{
 const app=fixture((url,input,method)=>method==='POST'?{ok:false,status:400,json:async()=>({error:'示例保存失败'})}:basic(url,input));await newDraft(app);await app.submit();const first=app.calls.find(c=>c.method==='POST').input;assert.equal(app.find('awName').value,'新的示例自动化');assert.equal(app.closed.length,0);app.find('automationTask').listeners['task-closed']();await app.app.open();assert.equal(app.find('awName').value,'新的示例自动化');await app.submit();assert.equal(app.calls.filter(c=>c.method==='POST')[1].input.requestId,first.requestId);app.find('awName').value='修改后的名称';await app.submit();assert.notEqual(app.calls.filter(c=>c.method==='POST')[2].input.requestId,first.requestId);
});
test('uncertain save retries the same immutable request even after closing and reopening',async()=>{
 let writes=0;const app=fixture((url,input,method)=>{if(method==='POST'&&++writes===1)throw Error('synthetic disconnect');return basic(url,input);});await newDraft(app);await app.submit();assert.match(app.find('awTaskNote').textContent,/结果尚未确认/);await app.app.open();await app.submit();const posts=app.calls.filter(c=>c.method==='POST');assert.deepEqual(posts[0].input,posts[1].input);
});
test('stale edit preserves draft and requires explicit reload before a new revision save',async()=>{
 let writes=0;const latest={...definition,revision:2,name:'另一处修改',mode:'auto'};const app=fixture((url,input,method)=>{if(method==='PUT'&&++writes===1)return {ok:false,status:409,json:async()=>({error:'版本已变化'})};if(url.endsWith('/'+definition.id)&&!input)return ok({definition:latest});return basic(url,input);});await app.app.open(definition);app.find('awName').value='保留草稿名称';await app.submit();await app.submit();assert.equal(writes,1);assert.equal(app.find('awName').value,'保留草稿名称');await app.find('awReloadConflict').onclick();assert.equal(app.find('awMode').value,'suggest');await app.submit();const puts=app.calls.filter(c=>c.method==='PUT');assert.equal(puts[1].input.expectedRevision,2);assert.equal(puts[1].input.draft.name,'保留草稿名称');assert.notEqual(puts[0].input.requestId,puts[1].input.requestId);
});
test('deletion cancellation sends no write and failed delete retains task and exact revision',async()=>{
 const app=fixture((url,input,method)=>method==='DELETE'?{ok:false,status:503,json:async()=>({error:'示例暂不可用'})}:basic(url,input));await app.app.open(definition);app.context.HomeUI.confirm=async()=>false;await app.find('awDelete').onclick();assert.equal(app.calls.some(c=>c.method==='DELETE'),false);app.context.HomeUI.confirm=async()=>true;await app.find('awDelete').onclick();await app.find('awDelete').onclick();const deletes=app.calls.filter(c=>c.method==='DELETE');assert.deepEqual(deletes[0].input,deletes[1].input);assert.equal(deletes[0].input.expectedRevision,1);assert.equal(app.closed.length,0);
});
test('canonical list failure retains existing definitions and successful save separates refresh error',async()=>{
 let fail=false;const app=fixture((url,input,method)=>{if(url==='/api/automations'&&!input&&fail)throw Error('synthetic read failure');if(method==='PUT')fail=true;return basic(url,input);});await app.app.load();assert.equal(app.app.definitions.length,1);await app.app.open(definition);await app.submit();assert.equal(app.app.definitions.length,1);assert.ok(app.mount.children.some(c=>/已保存，但列表未刷新/.test(c.textContent)));
});

test('family-fact structured scope never claims or submits personal identity membership',async()=>{
 const app=fixture(basic);await newDraft(app);assert.equal(app.find('awMembersField').hidden,true);await app.submit();const input=app.calls.find(c=>c.method==='POST').input;assert.deepEqual(input.draft.scope.memberIds,[]);assert.equal(input.draft.preferenceUse,undefined);
});
test('multiple suggested actions cannot be promoted to a fake multi-action execution',async()=>{
 const app=fixture(basic);await newDraft(app);app.find('awAddAction').onclick();const targets=app.find('awActions').querySelectorAll('[data-aw-target]');targets[1].value='light.synthetic';targets[1].onchange();app.change('awMode','auto');app.find('awConsent').checked=true;await app.submit();assert.equal(app.calls.some(c=>c.method==='POST'),false);assert.match(app.errors.at(-1),/只支持一个明确固定动作/);assert.match(app.find('awCapability').textContent,/多动作当前仅支持给出建议/);
});
test('one-sentence compilation fills the same task without a second save or device request',async()=>{
 const compiled={...definition,name:'从描述整理的草稿',policy:{type:'structured',config:{schemaVersion:1,logic:'all',conditions:[{kind:'occupancy',space:'synthetic-room',operator:'eq',value:'occupied'},{kind:'activity',space:'synthetic-room',operator:'contains',value:'电脑'}],durationSec:20,confidenceThreshold:.65}}};
 const app=fixture((url,input,method)=>url.endsWith('/compile')?ok({draft:compiled,saved:false,deviceAction:false}):basic(url,input));await app.app.open();app.find('awIntent').value='示例空间有人使用电脑时打开示例灯';await app.find('awCompile').onclick();assert.equal(app.find('awName').value,compiled.name);assert.equal(app.calls.filter(c=>c.method==='POST').length,1);assert.equal(app.closed.length,0);await app.submit();const write=app.calls.find(c=>c.url==='/api/automations'&&c.method==='POST');assert.equal(write.input.draft.policy.config.conditions.length,2);assert.equal(write.input.draft.policy.config.conditions[1].kind,'activity');assert.equal(write.input.mode,'suggest');
});
test('editing condition values preserves other condition fields and safety duration',async()=>{
 const original={...definition,policy:{type:'structured',config:{schemaVersion:1,logic:'all',conditions:[{kind:'environment',space:'synthetic-room',metric:'illuminance',operator:'lt',value:100}],durationSec:30,confidenceThreshold:.8}}};const app=fixture(basic);await app.app.open(original);const input=app.find('awConditions').querySelector('[data-aw-condition-index]');input.value='80';app.find('awDuration').value='40';await app.submit();const config=app.calls.find(c=>c.method==='PUT').input.draft.policy.config;assert.equal(config.conditions[0].value,80);assert.equal(config.conditions[0].operator,'lt');assert.equal(config.confidenceThreshold,.8);assert.equal(config.durationSec,40);
});
test('old rule and lighting creation surfaces are removed instead of hidden behind the new list',()=>{
 const html=fs.readFileSync('index-world.html','utf8'),integration=fs.readFileSync('ui-integration.js','utf8'),care=fs.readFileSync('household-care.js','utf8');
 assert.doesNotMatch(html,/id="ruleBackdrop"|smartRuleIntent|api\('\/api\/rules/);assert.doesNotMatch(integration,/frame\("\/lighting"|dataset\.automationPanel = "lighting"/);assert.doesNotMatch(care,/function openPlan|api\("plans"|api\("pause"|api\("archive"|setInterval\(/);assert.match(html,/automation-workspace\.js/);assert.match(integration,/next === "lighting" \? "rules"/);
});

test('unbound compiled room requires explicit space selection and preserves every other condition',async()=>{
 const compiled={...definition,scope:{spaceIds:['synthetic-room'],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',conditions:[{kind:'occupancy',space:'书房',operator:'eq',value:'occupied'},{kind:'environment',space:'书房',metric:'illuminance',operator:'lt',value:80},{kind:'activity',space:'书房',operator:'contains',value:'电脑'}],durationSec:10,confidenceThreshold:.7}}};
 const app=fixture((url,input,method)=>url.endsWith('/compile')?ok({draft:compiled,warnings:['请选择空间并核对条件'],saved:false,deviceAction:false}):basic(url,input));await app.app.open();app.find('awIntent').value='有人时打开演示灯';await app.find('awCompile').onclick();assert.equal(app.find('awSpace').value,'');assert.match(app.find('awCompileWarnings').textContent,/请选择空间并核对条件/);await app.submit();assert.equal(app.calls.some(c=>c.url==='/api/automations'&&c.method==='POST'),false);
 app.change('awSpace','synthetic-room');await app.submit();const draft=app.calls.find(c=>c.url==='/api/automations'&&c.method==='POST').input.draft;assert.equal(draft.policy.config.conditions.length,3);assert.ok(draft.policy.config.conditions.every(c=>c.space==='synthetic-room'));assert.equal(draft.policy.config.conditions[1].value,80);assert.equal(draft.policy.config.conditions[2].value,'电脑');assert.equal(draft.policy.config.confidenceThreshold,.7);
});
test('existing automation can be stopped without opening unavailable options or requiring complete targets',async()=>{
 let stopped=false;const legacy={...definition,policy:{type:'legacy-text',config:{condition:'旧条件',action:'旧动作原文'}},actions:[]};const app=fixture((url,input,method)=>{if(url.endsWith('/options'))throw Error('synthetic options unavailable');if(method==='PUT'){stopped=true;return ok({definition:{...legacy,mode:'off'}});}return ok({definitions:[{...legacy,mode:stopped?'off':'suggest'}]});});await app.app.load();const card=app.mount.children.find(c=>c.className==='aw-list').children[0];const stop=card.children.find(c=>c.className==='aw-actions').children.find(c=>c.textContent==='停用');const before=app.calls.length;await stop.onclick();const write=app.calls.slice(before).find(c=>c.method==='PUT');assert.equal(write.input.draft,undefined);assert.equal(write.input.mode,'off');assert.equal(write.input.expectedRevision,legacy.revision);assert.equal(stopped,true);
});
test('legacy editor preserves original policy text and never forces conversion to structured',async()=>{
 const legacy={...definition,policy:{type:'legacy-text',config:{condition:'旧条件原文',action:'旧动作原文',trigger:'vision'}},actions:[]};const app=fixture(basic);await app.app.open(legacy);assert.equal(app.find('awPolicy').value,'legacy-text');assert.equal(app.find('awMode').querySelector('option[value="auto"]').disabled,true);app.find('awName').value='改名后的旧文本';app.change('awMode','off');await app.submit();const draft=app.calls.find(c=>c.method==='PUT').input.draft;assert.equal(draft.policy.type,'legacy-text');assert.deepEqual(draft.policy.config,legacy.policy.config);assert.deepEqual(draft.actions,[]);
});

test('environment units and known device states are readable without changing stored values',async()=>{
 const original={...definition,policy:{type:'structured',config:{schemaVersion:1,logic:'all',durationSec:10,confidenceThreshold:.7,conditions:[
  {kind:'environment',space:'synthetic-room',metric:'illuminance',operator:'lt',value:80},
  {kind:'environment',space:'synthetic-room',metric:'temperature',operator:'gt',value:25},
  {kind:'environment',space:'synthetic-room',metric:'humidity',operator:'lt',value:40},
  {kind:'device',entityId:'light.synthetic',operator:'eq',value:'off'},
  {kind:'device',entityId:'light.synthetic',operator:'eq',value:'custom-state'},
 ]}}};const app=fixture(basic);await app.app.open(original);
 const fields=app.find('awConditions');assert.ok(fields.children[0].children.some(c=>/光照（lx）.*低于/.test(c.textContent)));
 const inputs=fields.querySelectorAll('[data-aw-condition-index]');
 assert.equal(inputs[3].tag,'select');assert.deepEqual(inputs[3].options.map(o=>[o.value,o.textContent]),[['on','开'],['off','关']]);
 assert.equal(inputs[4].tag,'input');assert.equal(inputs[4].value,'custom-state');inputs[3].value='on';await app.submit();
 const conditions=app.calls.find(c=>c.method==='PUT').input.draft.policy.config.conditions;
 assert.equal(conditions[3].value,'on');assert.equal(conditions[4].value,'custom-state');assert.equal(conditions[0].metric,'illuminance');
});

test('list cards use the same friendly state, comparison and environment names',async()=>{
 const current={...definition,policy:{type:'structured',config:{conditions:[{kind:'environment',space:'synthetic-room',metric:'illuminance',operator:'lt',value:80,label:'illuminance lt 80'},{kind:'device',entityId:'light.synthetic',operator:'eq',value:'off',label:'state off'}]}}};const app=fixture((url,input)=>url==='/api/automations'&&!input?ok({definitions:[current]}):basic(url,input));await app.app.load();
 const card=app.mount.children.find(c=>c.className==='aw-list').children[0];const text=card.children.map(c=>c.textContent||'').join(' ');assert.match(text,/示例空间的光照（lx） 低于 80.*示例灯状态为关/);assert.doesNotMatch(text,/illuminance|\blt\b|\boff\b/);
});

test('cards explain no history and queued runs without pretending that execution occurred',async()=>{
 for(const latestRun of [undefined,{id:'synthetic-run',status:'queued',mode:'auto',startedAt:1700000000000,verified:false}]){
  const current={...definition,status:{code:'conditions-unmet',reason:'当前光照充足，暂不需要调整',...(latestRun?{latestRun}:{})}};
  const app=fixture((url,input)=>url==='/api/automations'&&!input?ok({definitions:[current]}):basic(url,input));await app.app.load();const card=app.mount.children.find(c=>c.className==='aw-list').children[0];const text=card.children.map(c=>c.textContent||'').join(' ');assert.match(text,/当前状态：当前光照充足，暂不需要调整/);assert.match(text,latestRun?/已排队，尚未执行/:/尚无运行结果/);assert.doesNotMatch(text,/状态已验证|已执行/);
 }
});
test('latest result separates suggestions, unverified acceptance, verified device state and failure',async()=>{
 const cases=[['suggested','suggest',false,'仅建议，未操作设备'],['succeeded','auto',false,'本次处理已完成，设备状态未验证'],['succeeded','auto',true,'设备状态已验证'],['failed','auto',false,'本次未完成，请查看运行结果'],['uncertain','auto',false,'结果不确定，请查看结果并核对设备'],['running','suggest',false,'正在判断建议，未操作设备']];
 for(const [status,mode,verified,label]of cases){const current={...definition,mode:'off',status:{reason:'当前已停用',latestRun:{id:'synthetic-run',status,mode,verified,startedAt:1700000000000,completedAt:1700000001000}}};const app=fixture((url,input)=>url==='/api/automations'&&!input?ok({definitions:[current]}):basic(url,input));await app.app.load();const card=app.mount.children.find(c=>c.className==='aw-list').children[0];const result=card.children.find(c=>c.className==='aw-latest-result');assert.equal(result.textContent,'最近一次：'+label);const timestamp=result.children.find(c=>c.tag==='time');assert.ok(timestamp);assert.match(timestamp.textContent,/结束于/);assert.equal(timestamp.attrs.datetime,new Date(1700000001000).toISOString());assert.ok(card.children.find(c=>c.className==='aw-actions').children.some(c=>c.textContent==='查看运行结果'));}
});

test('history read failure never masquerades as no previous results or no execution',async()=>{
 const current={...definition,mode:'auto',status:{reason:'等待条件成立；最近记录暂不可用',historyUnavailable:true}};const app=fixture((url,input)=>url==='/api/automations'&&!input?ok({definitions:[current]}):basic(url,input));await app.app.load();const card=app.mount.children.find(c=>c.className==='aw-list').children[0];const result=card.children.find(c=>c.className==='aw-latest-result');assert.match(result.textContent,/最近运行记录暂时无法读取，请稍后刷新/);assert.doesNotMatch(result.textContent,/尚无运行结果|尚未发生|未操作设备/);
});

test('lighting prerequisite links concern only the current user and send no implicit writes',async()=>{
 const current={...definition,policy:{type:'lighting',config:{}},scope:{spaceIds:['synthetic-room'],memberIds:['synthetic-member']}};const app=fixture((url,input)=>url==='/api/automations'&&!input?ok({definitions:[current]}):basic(url,input));await app.app.load();const card=app.mount.children.find(c=>c.className==='aw-list').children[0];const links=card.children.flatMap(c=>c.children).filter(c=>c.tag==='a');assert.ok(links.some(c=>c.href==='/preferences?spaceId=synthetic-room'&&c.textContent==='设置我的长期偏好'));assert.ok(links.some(c=>c.href==='/account?spaceId=synthetic-room#member-presence'));assert.equal(app.calls.some(c=>c.method!=='GET'),false);assert.ok(links.every(c=>!c.href.includes('memberId')));
});
test('feedback links are backend-provided, exact-run bound and never manufactured for other policies',async()=>{
 const expected='/account?runId=synthetic-run#care-experience';for(const [type,url,visible]of [['lighting',expected,true],['lighting','https://outside.invalid/account?runId=synthetic-run#care-experience',false],['lighting','/account?runId=another-run#care-experience',false],['structured',expected,false]]){const current={...definition,policy:{type,config:{}},status:{reason:'示例状态',latestRun:{id:'synthetic-run',status:'suggested',mode:'suggest',verified:false,feedbackUrl:url}}};const app=fixture((route,input)=>route==='/api/automations'&&!input?ok({definitions:[current]}):basic(route,input));await app.app.load();const card=app.mount.children.find(c=>c.className==='aw-list').children[0];assert.equal(card.children.some(c=>c.tag==='a'&&c.textContent==='评价这次体验'),visible);}
});
