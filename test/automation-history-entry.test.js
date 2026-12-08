const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('index-world.html','utf8');
function fixture(api){
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{value:'all',textContent:'',innerHTML:'',setAttribute(){}});return nodes.get(id)};
 const state={history:[],historyLoaded:true};
 const readApi=api;api=async(url,...args)=>{const d=await readApi(url,...args);if(url.startsWith('/api/automation/timeline')&&d&&!Object.hasOwn(d,'definitionId'))return {...d,definitionId:new URL(url,'http://synthetic.invalid').searchParams.get('definitionId')};return d;};
 const context=vm.createContext({state,$:node,api,esc:String,Date,document:{querySelectorAll:()=>[]},location:{hash:'#automations/rules'},history:{replaceState(){}},toast(){},HomeUI:{}});
 const tab=source.slice(source.indexOf('function showAutomationTab('),source.indexOf('function showPerceptionTab('));
 const helper=source.slice(source.indexOf('async function openAutomationHistory('),source.indexOf('async function loadRules('));
 const reader=source.slice(source.indexOf('function activityStatus('),source.indexOf('function homeMetricLabel('));
 const reset=source.slice(source.indexOf('function resetHistoryNavigationScope('),source.indexOf('async function openAutomationHistory('));
 const restore=source.slice(source.indexOf('function restoreNavigation('),source.indexOf('\norganizeInformationArchitecture();'));
 vm.runInContext(tab+helper+reader+reset+restore,context);return {context,state,node};
}
const row={id:'synthetic-run',definitionId:'synthetic-definition',name:'Synthetic latest result',source:'automation',status:'success',ts:1};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('card result entry reads a new snapshot even after cached empty history and shows loading until ready',async()=>{
 let release,calls=0;const f=fixture(()=>{calls++;return new Promise(r=>release=r)});
 const pending=f.context.openAutomationHistory(row.definitionId);assert.equal(calls,1);assert.match(f.node('#timeline').innerHTML,/正在读取/);assert.equal(f.node('#historySource').value,'automation');
 release({timeline:[row]});assert.equal(await pending,true);assert.equal(f.state.history.length,1);assert.match(f.node('#timeline').innerHTML,/Synthetic latest result/);
});
test('card entry queues one fresh read behind an older in-flight snapshot rather than accepting its empty result',async()=>{
 const pending=[];const f=fixture(()=>new Promise(resolve=>pending.push(resolve)));
 const initial=f.context.loadHistory();assert.equal(pending.length,1);
 await f.context.openAutomationHistory(row.definitionId);assert.equal(pending.length,1);
 pending[0]({timeline:[]});await initial;assert.equal(pending.length,2);
 pending[1]({timeline:[row]});await flush();assert.equal(f.state.history.length,1);assert.match(f.node('#timeline').innerHTML,/Synthetic latest result/);assert.equal(f.state.historyBusy,false);
});
test('failed refresh preserves existing records and exposes retry state rather than a permanent loading placeholder',async()=>{
 const f=fixture(async()=>{throw Error('Synthetic unavailable')});f.state.history=[row];f.state.historyScope=row.definitionId;
 assert.equal(await f.context.openAutomationHistory(row.definitionId),false);
 assert.equal(f.state.history[0],row);assert.match(f.node('#timeline').innerHTML,/Synthetic latest result/);assert.match(f.node('#historyPageStatus').textContent,/记录刷新失败.*已加载内容保留/);assert.equal(f.state.historyBusy,false);
});

test('known lighting suggestion code is readable while ordinary replies are preserved',()=>{
 const f=fixture(async()=>({timeline:[]}));f.state.history=[{...row,reply:'observed-proposal'}];f.context.renderHistory();assert.match(f.node('#timeline').innerHTML,/已形成照明建议，未操作设备/);assert.doesNotMatch(f.node('#timeline').innerHTML,/observed-proposal/);
 f.state.history=[{...row,reply:'Synthetic spoken response'}];f.context.renderHistory();assert.match(f.node('#timeline').innerHTML,/Synthetic spoken response/);
});

test('changing definition never carries an old cursor and discards delayed rows from the old scope',async()=>{
 const pending=[],calls=[];const f=fixture(url=>{calls.push(url);return new Promise(resolve=>pending.push(resolve))});
 f.state.historyCursor='old-all-cursor';const a=f.context.openAutomationHistory('synthetic-a');
 assert.equal(new URL(calls[0],'http://synthetic.invalid').searchParams.get('definitionId'),'synthetic-a');assert.ok(!calls[0].includes('before='));
 await f.context.openAutomationHistory('synthetic-b');pending[0]({timeline:[{...row,definitionId:'synthetic-a'}],nextCursor:'a-cursor',definitionId:'synthetic-a'});await a;
 assert.equal(f.state.history.length,0);assert.equal(f.state.historyCursor,null);assert.equal(pending.length,2);
 pending[1]({timeline:[{...row,definitionId:'synthetic-b'}],nextCursor:'b-cursor',definitionId:'synthetic-b'});await flush();
 assert.equal(f.state.historyScope,'synthetic-b');assert.equal(f.state.historyCursor,'b-cursor');
});
test('show all performs an unfiltered new read and rejects a server response for another scope',async()=>{
 const calls=[];const f=fixture(async url=>{calls.push(url);return {timeline:[row],definitionId:null,nextCursor:null}});
 f.state.historyDefinitionId=row.definitionId;f.state.historyScope=row.definitionId;f.state.history=[row];f.state.historyCursor='definition-cursor';
 assert.equal(await f.context.openAutomationHistory(null),true);assert.ok(!calls[0].includes('definitionId='));assert.ok(!calls[0].includes('before='));assert.equal(f.node('#historyClearDefinition').hidden,true);
 f.context.api=async()=>({timeline:[],definitionId:'wrong-scope'});const before=f.state.history;
 assert.equal(await f.context.loadHistory(),false);assert.equal(f.state.history,before);assert.match(f.node('#historyPageStatus').textContent,/范围已变化/);
});
test('scope switch failure retains cache but never presents it as a completed empty new scope',async()=>{
 const f=fixture(async()=>{throw Error('synthetic offline')});f.state.history=[row];f.state.historyScope=null;f.state.historyCursor='old';
 await f.context.openAutomationHistory(row.definitionId);assert.equal(f.state.history[0],row);assert.equal(f.state.historyCursor,null);assert.match(f.node('#timeline').innerHTML,/当前范围尚未读取成功/);assert.doesNotMatch(f.node('#timeline').innerHTML,/已加载的记录中没有/);
});

test('generic history navigation refreshes cached empty app-boot history and shows the newly completed run',async()=>{
 let reads=0;const f=fixture(async()=>{reads++;return {timeline:[row],definitionId:null,nextCursor:null};});
 f.context.showAutomationTab('history');await flush();assert.equal(reads,1);assert.equal(f.state.history.length,1);assert.match(f.node('#timeline').innerHTML,/Synthetic latest result/);
 f.context.renderHistory();assert.equal(reads,1);
});
test('generic history entry queues one fresh read after an older cached request is already in flight',async()=>{
 const pending=[],f=fixture(()=>new Promise(resolve=>pending.push(resolve)));
 const initial=f.context.loadHistory();f.context.showAutomationTab('history');assert.equal(pending.length,1);
 pending[0]({timeline:[],definitionId:null,nextCursor:null});await initial;assert.equal(pending.length,2);
 pending[1]({timeline:[row],definitionId:null,nextCursor:null});await flush();assert.equal(f.state.history.length,1);assert.match(f.node('#timeline').innerHTML,/Synthetic latest result/);
});

test('generic history URL clears stale definition and UI filters and reads exactly once on entry',async()=>{
 let reads=0;const f=fixture(async url=>{reads++;assert.ok(!url.includes('definitionId='));return {timeline:[row],definitionId:null,nextCursor:null};});
 f.state.historyDefinitionId='synthetic-old-definition';f.state.historyScope='synthetic-old-definition';f.state.historyCursor='synthetic-old-cursor';f.node('#historySource').value='voice';f.node('#historyStatus').value='failed';
 f.context.location.hash='#automations/history';f.context.showView=(view,options)=>{assert.equal(view,'automations');assert.equal(options.automationTab,'history');assert.equal(options.resetHistoryScope,true);f.context.resetHistoryNavigationScope();f.context.showAutomationTab(options.automationTab,{updateHash:false});};
 f.context.restoreNavigation();await flush();assert.equal(reads,1);assert.equal(f.state.historyDefinitionId,null);assert.equal(f.node('#historySource').value,'all');assert.equal(f.node('#historyStatus').value,'all');assert.equal(f.node('#historyClearDefinition').hidden,true);assert.match(f.node('#timeline').innerHTML,/Synthetic latest result/);
});

test('generic history routing cannot clear scoped filters or read records when the existing 3D leave guard refuses',()=>{
 let reads=0;const f=fixture(async()=>{reads++;return {timeline:[],definitionId:null};});f.state.historyDefinitionId='synthetic-protected';f.node('#historySource').value='voice';
 f.context.location.hash='#automations/history';f.context.validViews=['home','home3d','automations'];f.context.document.documentElement={dataset:{view:'home3d'}};f.context.window={dispatchEvent:()=>false};f.context.CustomEvent=class{constructor(type,options){this.type=type;this.options=options;}};
 const show=source.slice(source.indexOf('function showView('),source.indexOf('function restoreNavigation('));vm.runInContext(show,f.context);f.context.restoreNavigation();
 assert.equal(f.context.document.documentElement.dataset.view,'home3d');assert.equal(f.state.historyDefinitionId,'synthetic-protected');assert.equal(f.node('#historySource').value,'voice');assert.equal(reads,0);
});
