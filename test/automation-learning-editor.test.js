const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('automation-workspace.js','utf8');
function fixture(respond,learningApi) {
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
  vm.runInContext(source,context);const app=context.window.HomeAutomations.create({mount,learningApi});
  return {app,find,context,calls,errors,confirms,closed,mount,
    submit:()=>find('automationTaskForm').onsubmit({preventDefault(){}}),
    change:(id,value)=>{const input=find(id);input.value=value;return input.onchange?.();}};
}
const options={spaces:[{id:'synthetic-room',name:'示例空间'}],devices:[{entityId:'light.synthetic',name:'示例灯',domain:'light',spaceId:'synthetic-room',available:true,attributes:{supported_color_modes:['brightness']}}],members:[{memberId:'synthetic-member',displayName:'示例成员'}],policies:['structured','lighting']};
const definition={id:'synthetic-automation',revision:1,name:'示例自动化',mode:'suggest',scope:{spaceIds:['synthetic-room'],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',conditions:[{kind:'occupancy',space:'synthetic-room',operator:'eq',value:'occupied'}],durationSec:10,confidenceThreshold:.65}},actions:[{entityId:'light.synthetic',domain:'light',service:'turn_on',params:{}}],constraints:{cooldownSec:300}};
const ok=data=>({ok:true,status:200,json:async()=>data});
function basic(url,input) {if(url.endsWith('/options'))return ok(options);if(input)return ok({definition:{...definition,...input.draft,mode:input.mode}});return ok({definitions:[definition]});}
async function newDraft(app) {await app.app.open();app.find('awName').value='新的示例自动化';const target=app.find('awActions').querySelector('[data-aw-target]');target.value='light.synthetic';target.onchange();}

const candidate={id:'synthetic-learning',revision:3,status:'proposed',draft:JSON.parse(JSON.stringify(definition)),evidence:{count:4},summary:'合成重复行为'};
test('learning opens the original editor as suggest, requires review before save and never calls normal create',async()=>{
 const calls=[];const api=async input=>{calls.push(JSON.parse(JSON.stringify(input)));return input.action==='review'?{reviewHash:'synthetic-review'}:{definition:{...definition,mode:input.mode}};};
 const app=fixture(basic,api);await app.app.openLearning(candidate);
 assert.equal(app.find('automationTaskTitle').textContent,'核对学习建议');assert.equal(app.find('awMode').value,'suggest');
 await app.submit();assert.equal(calls.length,1);assert.equal(calls[0].action,'review');assert.equal(app.closed.length,0);
 await app.submit();assert.equal(calls[1].action,'authorize');assert.equal(calls[1].reviewHash,'synthetic-review');assert.equal(calls[1].authorization.confirmed,true);
 assert.equal(app.calls.some(c=>c.method==='POST'),false);assert.equal(app.closed.length,1);
});
test('automatic learning save requires explicit grant and edits discard prior review',async()=>{
 const calls=[];const app=fixture(basic,async input=>{calls.push(input);return {reviewHash:'synthetic-review'};});await app.app.openLearning(candidate);
 app.change('awMode','auto');await app.submit();assert.equal(calls.length,0);assert.match(app.errors.at(-1),/明确允许/);
 app.find('awConsent').checked=true;await app.submit();assert.equal(calls[0].action,'review');
 app.find('awName').value='合成修改后的规则';app.find('awName').emit('input');assert.equal(app.find('awConsent').checked,false);
 app.find('awConsent').checked=true;await app.submit();assert.equal(calls[1].action,'review');assert.equal(calls[1].draft.name,'合成修改后的规则');
});
test('uncertain authorization retries the identical reviewed request and does not re-review',async()=>{
 const calls=[];let write=0;const app=fixture(basic,async input=>{calls.push(JSON.parse(JSON.stringify(input)));if(input.action==='review')return {reviewHash:'synthetic-review'};if(++write===1)throw Object.assign(Error('合成断线'),{uncertain:true});return {definition};});
 await app.app.openLearning(candidate);await app.submit();await app.submit();assert.match(app.find('awTaskNote').textContent,/结果尚未确认/);
 await app.submit();assert.deepEqual(calls[1],calls[2]);assert.equal(calls.filter(x=>x.action==='review').length,1);
});
test('stale candidate authorization preserves its draft and prevents repeat submissions',async()=>{
 const calls=[];const app=fixture(basic,async input=>{calls.push(input);if(input.action==='review')return {reviewHash:'synthetic-review'};throw Object.assign(Error('合成版本变化'),{status:409});});
 await app.app.openLearning(candidate);app.find('awName').value='应保留的合成名称';await app.submit();await app.submit();await app.submit();
 assert.equal(calls.length,2);assert.equal(app.find('awName').value,'应保留的合成名称');assert.match(app.find('awTaskNote').textContent,/学习依据已变化/);
});
test('reopened interrupted save requires manual review and renewed grant, then retries exact persisted draft and client request',async()=>{
 const calls=[],savedDraft=JSON.parse(JSON.stringify(definition));delete savedDraft.mode;delete savedDraft.id;delete savedDraft.revision;savedDraft.name='中断前已编辑的合成规则';savedDraft.policy.config.durationSec=17;
 const recovery={...candidate,status:'creating',submission:{draft:savedDraft,mode:'auto',requestId:'synthetic-original-client',reviewHash:'synthetic-original-review'}};
 const app=fixture(basic,async input=>{calls.push(JSON.parse(JSON.stringify(input)));return input.action==='review'?{reviewHash:'synthetic-original-review',resume:true,draft:savedDraft,mode:'auto'}:{definition};});
 await app.app.openLearning(recovery);assert.equal(calls.length,0);assert.equal(app.find('awConsent').checked,false);assert.equal(app.find('awMode').value,'auto');assert.equal(app.find('awName').value,savedDraft.name);assert.equal(app.find('awName').disabled,true);assert.equal(app.find('awMode').disabled,true);
 await app.submit();assert.equal(calls.length,0);
 app.find('awConsent').checked=true;await app.submit();assert.equal(calls[0].action,'review');assert.equal(calls.length,1);
 await app.submit();assert.equal(calls[1].action,'authorize');assert.equal(calls[1].requestId,'synthetic-original-client');assert.equal(calls[1].reviewHash,'synthetic-original-review');assert.deepEqual(calls[1].draft,savedDraft);
});
test('incomplete interrupted submission cannot silently generate a different request',async()=>{
 const calls=[];const app=fixture(basic,async input=>{calls.push(input);return {definition};});
 await assert.rejects(()=>app.app.openLearning({...candidate,status:'creating',submission:{draft:definition,mode:'auto'}}),/暂不可恢复/);assert.equal(calls.length,0);
});
