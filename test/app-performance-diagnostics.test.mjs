import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const methods=source.slice(source.indexOf('  openPerformanceDiagnostics() {'),source.indexOf('\n  async refresh(',source.indexOf('  openPerformanceDiagnostics() {')));
const busy=source.slice(source.indexOf('    window.addEventListener("homesense-device-busy"'),source.indexOf('    window.addEventListener("homesense-device-feedback"'));
function summary(status='idle'){return{status,durationMs:0,samples:0,renderedFrames:0,metrics:{},reasons:{},shadowUpdates:0,budget:{pixelRatio:1.6,antialias:true}};}
function fixture(initial=summary(),{clipboard,execCopy}={}){
 const calls=[],elements=new Map(),closeButtons=[{},{}];let value=initial,now=100,recording=false,listener;
 const dialog={setAttribute(){},querySelector:key=>{if(!elements.has(key))elements.set(key,{});return elements.get(key);},querySelectorAll:()=>closeButtons};
 const document={hidden:false,execCommand:execCopy,body:{append:node=>calls.push(['append',node])},createElement:()=>dialog};
 const scene={getPerformanceSummary(){calls.push(['summary']);return value;},isPerformanceCaptureActive:()=>recording,startPerformanceCapture(options){calls.push(['start',options]);recording=true;return true;}};
 const context=vm.createContext({document,navigator:{clipboard},performance:{now:()=>now},HomeUI:{open:(...args)=>calls.push(['open',...args]),close:node=>calls.push(['close',node])},window:{addEventListener:(name,fn)=>{listener=fn;}}});
 const proto=vm.runInContext('(class Diagnostics {'+methods+'}).prototype',context);
 const app=Object.assign(Object.create(proto),{scene,active:true,controlBusy:new Set(),catalog:{devices:[{entity_id:'light.private_household_device',name:'Private room'}]},deviceFeedback:new Map([['private_entity',{message:'Private network https://private.invalid'}]]),el:()=>({id:'trigger'}),status:(...args)=>calls.push(['status',...args]),updatePinStates(){},updateInlineStates(){},renderDeviceResult(){},experience:{updateStates(){}}});
 context.app=app;vm.runInContext('(function(){'+busy+'}).call(app);',context);
 return{app,calls,dialog,elements,closeButtons,document,setSummary:v=>value=v,setTime:t=>now=t,setRecording:v=>recording=v,busy:detail=>listener({detail})};
}
test('opening diagnostics is read-only, reusable and uses the shared dialog with a copyable report',()=>{
 const h=fixture();h.app.openPerformanceDiagnostics();assert.equal(h.calls.filter(x=>x[0]==='start').length,0);assert.equal(h.calls.filter(x=>x[0]==='append').length,1);assert.match(h.dialog.innerHTML,/textarea[^>]*readonly/);assert.match(h.elements.get('[data-perf-state]').textContent,/尚无操作记录/);
 h.app.openPerformanceDiagnostics();assert.equal(h.calls.filter(x=>x[0]==='append').length,1);assert.equal(h.calls.filter(x=>x[0]==='open').length,2);
 h.closeButtons[0].onclick();assert.equal(h.calls.at(-1)[0],'close');
});
test('empty or skipped capture stages display unavailable samples without throwing or inventing zero timings',()=>{
 const s=summary('complete');s.metrics={renderMs:null,lightingMs:null,labelsMs:null};const h=fixture(s);h.app.openPerformanceDiagnostics();const report=h.elements.get('[data-perf-report]').value;
 assert.match(report,/已完成/);assert.match(report,/画面绘制提交（毫秒）：暂无样本/);assert.ok(!report.includes('中位 0.00'));assert.match(report,/不能直接当成精确GPU耗时/);
});
test('report contains aggregate timing and counters but no household identifiers or network addresses',()=>{
 const s=summary('complete');s.durationMs=1234.4;s.samples=40;s.renderedFrames=20;s.metrics={renderMs:{p50:2,p95:8,max:11},labelsMs:{p50:1,p95:4,max:5}};s.reasons={lightTransition:20};const h=fixture(s);h.app.performanceOperation={startedAt:1,durationMs:432.4,updates:3};h.app.openPerformanceDiagnostics();const report=h.elements.get('[data-perf-report]').value;
 assert.match(report,/控制等待：432 毫秒，收到状态更新：3/);assert.match(report,/P95 8.00/);assert.match(report,/绘制帧：20/);
 for(const text of ['private_household','Private room','private_entity','https://','entity_id'])assert.ok(!report.includes(text),text);
});
test('manual capture closes the blocking dialog before returning to 3D and refresh only reads the report',()=>{
 const h=fixture();h.app.openPerformanceDiagnostics();h.app.performanceOperation={durationMs:5};h.elements.get('[data-perf-start]').onclick();assert.equal(h.calls.filter(x=>x[0]==='start').length,1);assert.equal(h.calls.find(x=>x[0]==='start')[1].restart,true);assert.equal(h.app.performanceOperation,null);assert.equal(h.calls.filter(x=>x[0]==='close').length,1);
 h.setSummary(summary('recording'));h.elements.get('[data-perf-read]').onclick();assert.equal(h.calls.filter(x=>x[0]==='start').length,1);assert.match(h.elements.get('[data-perf-state]').textContent,/暂停被遮挡/);
});
test('busy events use only the lightweight status getter and never reset an active capture window',()=>{
 const h=fixture();h.busy({id:'light.private_example',busy:true});h.setTime(300);h.busy({id:'light.private_example',busy:true});assert.equal(h.calls.filter(x=>x[0]==='start').length,1);assert.equal(h.calls.filter(x=>x[0]==='summary').length,0);assert.equal(h.app.performanceOperation.startedAt,100);
 h.setTime(600);h.busy({id:'light.private_example',busy:false});assert.equal(h.app.performanceOperation.durationMs,500);assert.equal(h.app.controlBusy.size,0);assert.deepEqual(Object.keys(h.app.performanceOperation).sort(),['durationMs','startedAt','updates']);
});
test('hidden or inactive pages do not automatically start diagnostic capture and unsupported views explain the limitation',()=>{
 for(const flag of ['hidden','inactive']){const h=fixture();if(flag==='hidden')h.document.hidden=true;else h.app.active=false;h.busy({id:'light.private_example',busy:true});assert.ok(!h.calls.some(x=>x[0]==='start'));}
 const h=fixture();h.app.scene={};h.app.openPerformanceDiagnostics();assert.ok(!h.calls.some(x=>x[0]==='open'));assert.match(h.calls.at(-1)[1],/暂不支持性能记录/);
});
test('diagnostics separate shadow groups and whitelist numeric viewport and cache counters',()=>{
 const data=summary('complete');data.counters={resizeViewportCalls:20,pickCalls:1,drawingBufferResetCalls:2,drawingBufferSizeChanges:2,workspaceRectMeasures:3,pixelRatioChanges:2,private_household:99};data.groups={shadowUpdate:{renderedFrames:3,renderMs:{p95:12},renderGapMs:{p95:34}},noShadowUpdate:{renderedFrames:17,renderMs:{p95:4},renderGapMs:{p95:17}}};const h=fixture(data);h.app.openPerformanceDiagnostics();const report=h.elements.get('[data-perf-report]').value;assert.match(report,/诊断版本：4/);assert.match(report,/绘图缓冲尺寸重设调用：2/);assert.match(report,/界面遮挡测量：3/);assert.match(report,/更新阴影的绘制帧：3，提交P95 12.00/);assert.match(report,/复用阴影的绘制帧：17/);assert.doesNotMatch(report,/private_household/);
});

test('v4 report separates active input latency from all-time waiting and explicitly leaves GPU timing unknown',()=>{
 const data=summary('complete');data.counters={};data.phases={input:20,idle:50,modal:10};data.longTasksSupported=false;
 data.metrics={inputRenderGapMs:{p50:17,p95:34,max:50},activeFrameGapMs:{p50:17,p95:34,max:50},renderGapMs:{p50:74,p95:3000,max:3000},longTaskMs:null};
 const h=fixture(data);h.app.openPerformanceDiagnostics();const report=h.elements.get('[data-perf-report]').value;
 assert.match(report,/连续拖动缩放绘制间隔（毫秒）：中位 17.00 \/ P95 34.00/);assert.match(report,/全程绘制间隔（毫秒，含静止和弹窗等待）/);
 assert.match(report,/当前浏览器不支持采集/);assert.match(report,/GPU完成耗时：未测量/);assert.match(report,/主线程长任务（毫秒）：暂无样本/);
 assert.doesNotMatch(report,/private_household|private_entity|private\.invalid/);assert.equal(h.calls.filter(c=>c[0]==='start').length,0);
});

test('copy report uses the local clipboard and never starts capture or invokes device control',async()=>{
 const copied=[],h=fixture(summary(),{clipboard:{writeText:async text=>copied.push(text)}});h.app.openPerformanceDiagnostics();
 const text=h.elements.get('[data-perf-report]').value;assert.equal(await h.app.copyPerformanceReport(),true);assert.deepEqual(copied,[text]);assert.match(h.elements.get('[data-perf-copy-state]').textContent,/已复制/);assert.equal(h.calls.filter(c=>c[0]==='start').length,0);assert.match(h.dialog.innerHTML,/data-perf-copy/);
});
for(const rejected of [false,true])test(`LAN HTTP copy falls back to selected textarea after clipboard ${rejected?'rejection':'absence'}`,async()=>{
 const selections=[],h=fixture(summary(),{clipboard:rejected?{writeText:async()=>{throw Error('not allowed');}}:undefined,execCopy:command=>{assert.equal(command,'copy');return true;}});h.app.openPerformanceDiagnostics();const area=h.elements.get('[data-perf-report]');area.select=()=>selections.push('selected');area.setSelectionRange=(start,end)=>selections.push([start,end]);
 assert.equal(await h.app.copyPerformanceReport(),true);assert.equal(selections[0],'selected');assert.deepEqual(selections[1],[0,area.value.length]);
});
test('failed automatic copy preserves selected report and explains manual copy',async()=>{
 const h=fixture(summary(),{execCopy:()=>false});h.app.openPerformanceDiagnostics();const area=h.elements.get('[data-perf-report]');let selected=false;area.select=()=>selected=true;const original=area.value;
 assert.equal(await h.app.copyPerformanceReport(),false);assert.equal(selected,true);assert.equal(area.value,original);assert.match(h.elements.get('[data-perf-copy-state]').textContent,/长按文本/);
});

test('catalog work metrics and event/rebuild counters have local readable labels',()=>{
 const data=summary('complete');data.counters={deviceEvents:41,deviceRebuilds:2};data.metrics={catalogProjectionMs:{p50:1,p95:3,max:4},catalogFilterMs:{p50:1,p95:2,max:3},deviceProjectionMs:{p50:0,p95:1,max:2},catalogDomMs:{p50:0,p95:1,max:1}};
 const h=fixture(data);h.app.openPerformanceDiagnostics();const report=h.elements.get('[data-perf-report]').value;for(const text of ['设备同步投影总耗时','设备目录整理','设备模型更新','设备界面更新','设备事件数：41','设备模型重建数：2'])assert.ok(report.includes(text),text);
});
