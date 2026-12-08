const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const model = require('../device-model');
function fixture(request, refresh = async () => {}, options = {}) {
  const document = { addEventListener() {}, body: {}, activeElement: null };
  const traces=[];
  const window = { DeviceModel: model,console:{info:message=>traces.push(message)} };
  const sheet = { ownerDocument: document, querySelector: () => null, querySelectorAll: () => [] };
  vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'), 'utf8'), { window, document, setTimeout, AbortController });
  const devices = [{ entity_id: 'light.fixture', state: 'off', attributes: {} }], busy = [], toasts = [], results = [];
  const controls = window.DeviceControls.create({ getDevices: () => devices, request, refresh, wait: async () => {},
    onToast: text => toasts.push(text), onResult: (...args) => results.push(args), onBusy: (...args) => busy.push(args), sheet, dialog: { open: false, addEventListener() {} },...options });
  return { controls, devices, busy, toasts, traces, results };
}
test('one-click control deduplicates pending clicks, waits for readback and keeps the panel closed', async () => {
  let release, calls = 0, reads = 0;
  const f = fixture(async () => { calls++; await new Promise(resolve => { release = resolve; }); return { ok: true }; }, async () => { reads++; f.devices[0].state = 'on'; });
  const pending = f.controls.toggle('light.fixture');
  await f.controls.toggle('light.fixture');
  assert.equal(calls, 1); assert.equal(f.controls.isBusy('light.fixture'), true);
  release(); await pending;
  assert.equal(reads, 1); assert.equal(f.devices[0].state, 'on');
  assert.equal(f.controls.isBusy('light.fixture'), false);
  assert.deepEqual(f.busy, [['light.fixture', true], ['light.fixture', false]]);
});
test('failed quick controls leave readback intact and allow retry', async () => {
  let calls = 0; const f = fixture(async () => { if (++calls === 1) throw Object.assign(Error('fixture'),{status:400}); return { ok: true }; });
  await f.controls.toggle('light.fixture');
  assert.equal(f.devices[0].state, 'off'); assert.equal(f.controls.isBusy('light.fixture'), false);
  assert.match(f.controls.result('light.fixture').message, /拒绝/); assert.equal(f.toasts.length,0);
  await f.controls.toggle('light.fixture'); assert.equal(calls, 2);
});

test('quick action distinguishes acknowledged requests from confirmed device changes', async () => {
  const f = fixture(async () => ({ok:true}));
  await f.controls.toggle('light.fixture');
  assert.match(f.controls.result('light.fixture').message, /尚未确认/); assert.equal(f.toasts.length,0);
  const confirmed = fixture(async () => ({ok:true}), async () => { confirmed.devices[0].state='on'; });
  await confirmed.controls.toggle('light.fixture');
  assert.match(confirmed.controls.result('light.fixture').message, /状态已回读/); assert.equal(confirmed.toasts.length,0);
});


test('a delayed HA readback confirms without a duplicate service call', async () => {
 let calls=0,reads=0;
 const f=fixture(async()=>{calls++;return {ok:true}},async()=>{if(++reads===3)f.devices[0].state='on'});
 await f.controls.toggle('light.fixture');
 assert.equal(calls,1);
 assert.equal(reads,3);
 assert.match(f.controls.result('light.fixture').message,/状态已回读/); assert.equal(f.toasts.length,0);
});


test('an unconfirmed command is not blindly repeated on the next click', async()=>{
 let calls=0;
 const f=fixture(async()=>{calls++;return {ok:true}});
 await f.controls.toggle('light.fixture');
 await f.controls.toggle('light.fixture');
 assert.equal(calls,1);
 f.devices[0].state='on';
 await f.controls.toggle('light.fixture');
 assert.equal(calls,2);
});


test('control traces record request acceptance and readback without private entity identifiers',async()=>{
 const f=fixture(async()=>({ok:true}),async()=>{f.devices[0].state='on'});
 await f.controls.toggle('light.fixture');
 const steps=f.traces.map(s=>JSON.parse(s.slice('[DeviceControl] '.length)).step);
 assert.deepEqual(steps,['request','accepted','readback']);
 assert.ok(f.traces.every(s=>!s.includes('light.fixture')));
});


test('inline policy rejects generic switches, unknown actions and unavailable devices without sending',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;return {ok:true}});
 f.devices.push({entity_id:'switch.fixture',state:'on',attributes:{friendly_name:'演示安全灯'}});
 await f.controls.quickAction('switch.fixture','power');
 await f.controls.quickAction('light.fixture','force_on');
 await f.controls.quickAction('light.fixture','power',true);
 f.devices[0].available=false;await f.controls.quickAction('light.fixture','power');
 assert.equal(calls,0);assert.ok(f.results.every(r=>r[2]==='warning'));
});

test('inline climate steps use the shared temperature route and confirm actual readback',async()=>{
 const requests=[];const f=fixture(async(path,options)=>{requests.push({path,body:JSON.parse(options.body)});return {ok:true}},async()=>{f.devices[0].attributes.temperature=22.5});
 f.devices[0]={entity_id:'climate.fixture',state:'cool',attributes:{supported_features:1,temperature:22,min_temp:16,max_temp:30,target_temp_step:0.5}};
 await f.controls.quickAction('climate.fixture','temperature',22.5);
 assert.deepEqual(requests,[{path:'/api/ha/services/climate/set_temperature',body:{entity_id:'climate.fixture',temperature:22.5}}]);
 assert.equal(f.results[0][2],'pending');assert.equal(f.results.at(-1)[2],'confirmed');
 await f.controls.quickAction('climate.fixture','temperature',30);
 assert.equal(requests.length,1);
});

test('an explicit curtain stop queues once during an in-flight move and does not wait for movement completion',async()=>{
 let release;const requests=[];
 const f=fixture(async(path)=>{requests.push(path);if(requests.length===1)await new Promise(resolve=>release=resolve);return {ok:true}});
 f.devices[0]={entity_id:'cover.fixture',state:'closed',attributes:{supported_features:15,current_position:0}};
 const pending=f.controls.quickAction('cover.fixture','open');
 await f.controls.quickAction('cover.fixture','stop');await f.controls.quickAction('cover.fixture','stop');
 assert.equal(requests.length,1);release();await pending;
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(requests,['/api/ha/services/cover/open_cover','/api/ha/services/cover/stop_cover']);
 assert.equal(f.controls.isBusy('cover.fixture'),false);
});

test('a reported moving curtain permits a deliberate reverse after fresh readback and still permits stop',async()=>{
 const requests=[];const f=fixture(async path=>{requests.push(path);return {ok:true}},async()=>{f.devices[0].state='opening';f.devices[0].attributes.current_position=20});
 f.devices[0]={entity_id:'cover.fixture',state:'closed',attributes:{supported_features:15,current_position:0}};
 await f.controls.quickAction('cover.fixture','open');
 await f.controls.quickAction('cover.fixture','close');
 assert.deepEqual(requests,['/api/ha/services/cover/open_cover','/api/ha/services/cover/close_cover']);
 await f.controls.quickAction('cover.fixture','stop');
 assert.equal(requests.at(-1),'/api/ha/services/cover/stop_cover');
});

test('inline actions recheck availability after refreshing an unconfirmed state',async()=>{
 let calls=0,reads=0;const f=fixture(async()=>{calls++;return {ok:true}},async()=>{if(++reads===5){f.devices[0].state='on';f.devices[0].available=false}});
 await f.controls.quickAction('light.fixture','power');
 await f.controls.quickAction('light.fixture','power');
 assert.equal(calls,1);
 assert.equal(f.results.at(-1)[2],'warning');
});

test('quick actions and queued stop cannot overwrite another device drawer or unlock its unavailable controls',async()=>{
 const document={addEventListener(){},body:{},activeElement:null};
 const feedbackNode={textContent:'',dataset:{}},closeButton={},drawerControl={dataset:{action:'power'},disabled:false};
 const dialog={open:false,addEventListener(){}};
 const sheet={ownerDocument:document,contains:()=>false,querySelector:selector=>selector==='.device-close'?closeButton:selector==='[data-device-feedback]'?feedbackNode:null,querySelectorAll:()=>[drawerControl]};
 const window={DeviceModel:model,HomeUI:{open:()=>dialog.open=true}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),{window,document,setTimeout,setInterval:()=>1,clearInterval(){}});
 const devices=[{entity_id:'light.drawer_fixture',state:'unavailable',attributes:{}},{entity_id:'cover.quick_fixture',state:'closed',attributes:{supported_features:15,current_position:0}}];
 let release;const requests=[],results=[];
 const controls=window.DeviceControls.create({getDevices:()=>devices,dialog,sheet,onToast(){},wait:async()=>{},refresh:async()=>{},onResult:(...args)=>results.push(args),request:async path=>{requests.push(path);if(requests.length===1)await new Promise(resolve=>release=resolve);return {ok:true}}});
 controls.open('light.drawer_fixture');feedbackNode.textContent='当前设备离线';
 assert.equal(drawerControl.disabled,true);
 const pending=controls.quickAction('cover.quick_fixture','open');
 assert.equal(drawerControl.disabled,true);assert.equal(feedbackNode.textContent,'当前设备离线');
 await controls.quickAction('cover.quick_fixture','stop');
 assert.equal(feedbackNode.textContent,'当前设备离线');
 assert.ok(results.some(result=>result[2]==='pending'));
 release();await pending;await new Promise(resolve=>setImmediate(resolve));
 assert.equal(requests.length,2);assert.equal(drawerControl.disabled,true);assert.equal(feedbackNode.textContent,'当前设备离线');
});


test('network ambiguity and readback retry never resend a command, and later confirmation clears it',async()=>{
 let calls=0,reads=0;const f=fixture(async()=>{calls++;throw Error('Synthetic disconnected network')},async()=>{reads++;});
 await f.controls.toggle('light.fixture');
 assert.equal(f.controls.result('light.fixture').retryKind,'read');assert.equal(f.controls.result('light.fixture').phase,'warning');
 await f.controls.retry('light.fixture');assert.equal(calls,1);assert.equal(reads,1);assert.equal(f.controls.result('light.fixture').retryKind,'read');
 f.devices[0].state='on';await f.controls.retry('light.fixture');assert.equal(calls,1);assert.equal(f.controls.result('light.fixture').phase,'confirmed');assert.equal(f.controls.result('light.fixture').retryKind,null);
});

test('explicit rejection permits only the still-authorized original inline action retry',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;return {ok:false}});
 await f.controls.toggle('light.fixture');assert.equal(f.controls.result('light.fixture').retryKind,'action');
 f.devices[0].available=false;await f.controls.retry('light.fixture');assert.equal(calls,1);
});

test('timeouts release busy without treating a late service response as confirmation or resending',async()=>{
 let resolve,calls=0;const f=fixture(async()=>{calls++;return new Promise(r=>resolve=r)},async()=>{}, {timeoutMs:10});
 const guard=setTimeout(()=>{},1000);
 try{
  await f.controls.toggle('light.fixture');assert.equal(f.controls.isBusy('light.fixture'),false);assert.equal(f.controls.result('light.fixture').retryKind,'read');
  const before=f.results.length;resolve({ok:true});await new Promise(r=>setImmediate(r));assert.equal(f.results.length,before);assert.equal(f.devices[0].state,'off');
  await f.controls.retry('light.fixture');assert.equal(calls,1);
 }finally{clearTimeout(guard)}
});

test('fresh readback is required before a stale cached target can be called confirmed',async()=>{
 const f=fixture(async()=>({ok:true}),async()=>{f.devices[0].state='on';f.devices[0].stateObservation={status:'stale'}});
 await f.controls.toggle('light.fixture');assert.notEqual(f.controls.result('light.fixture').phase,'confirmed');
});

test('curtain movement separates the direction from reported position while remaining unconfirmed',async()=>{
 const f=fixture(async()=>({ok:true}),async()=>{f.devices[0].state='opening';f.devices[0].attributes.current_position=24});f.devices[0]={entity_id:'cover.fixture',state:'closed',attributes:{supported_features:15,current_position:0}};
 await f.controls.quickAction('cover.fixture','open');assert.equal(f.controls.result('cover.fixture').phase,'accepted');assert.equal(f.controls.result('cover.fixture').message,'正在打开，等待设备回报结果');assert.equal(f.controls.result('cover.fixture').retryKind,'read');
});

test('a response from an older same-device drawer session cannot overwrite the reopened drawer',async()=>{
 const document={addEventListener(){},body:{},activeElement:null},feedbackNode={textContent:'',dataset:{}},closeButton={};
 const dialog={open:false,addEventListener(){}},sheet={ownerDocument:document,contains:()=>false,querySelector:selector=>selector==='.device-close'?closeButton:selector==='[data-device-feedback]'?feedbackNode:null,querySelectorAll:()=>[]};
 const window={DeviceModel:model,HomeUI:{open:()=>dialog.open=true}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),{window,document,setTimeout,setInterval:()=>1,clearInterval(){}});
 const devices=[{entity_id:'light.synthetic_same_drawer',state:'off',attributes:{}}];let release;
 const controls=window.DeviceControls.create({getDevices:()=>devices,dialog,sheet,onToast(){},wait:async()=>{},refresh:async()=>{},request:async()=>new Promise(r=>release=r)});
 controls.open(devices[0].entity_id);const pending=controls.toggle(devices[0].entity_id);await Promise.resolve();
 controls.open(devices[0].entity_id);feedbackNode.textContent='示例新会话内容';release({ok:true});await pending;
 assert.equal(feedbackNode.textContent,'示例新会话内容');assert.equal(controls.isBusy(devices[0].entity_id),false);
});

test('an unavailable readback does not become confirmed just because a read request succeeded',async()=>{
 const f=fixture(async()=>({ok:false}),async()=>{f.devices[0].state='unavailable';});
 await f.controls.toggle('light.fixture');await f.controls.refreshResult('light.fixture');
 assert.equal(f.controls.result('light.fixture').phase,'warning');assert.equal(f.controls.result('light.fixture').retryKind,'read');
});

test('an older same-device drawer poll cannot confirm or overwrite a newer in-flight brightness action',async()=>{
 for(const resolveAfterNewAction of [false,true]){
 const document={addEventListener(){},body:{},activeElement:null},feedbackNode={textContent:'',dataset:{}},closeButton={},range={dataset:{range:'brightness'},value:'10',setAttribute(){}};
 const dialog={open:false,addEventListener(){}},sheet={ownerDocument:document,contains:()=>false,
  querySelector:selector=>selector==='.device-close'?closeButton:selector==='[data-device-feedback]'?feedbackNode:null,
  querySelectorAll:selector=>selector==='[data-range]'?[range]:[]};
 const window={DeviceModel:model,HomeUI:{open:()=>dialog.open=true}};let tick;
 vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),{window,document,setTimeout,setInterval:fn=>(tick=fn,1),clearInterval(){}});
 const devices=[{entity_id:'light.synthetic_poll_epoch',state:'off',attributes:{supported_color_modes:['brightness'],brightness:255}}];let calls=0,reads=0,releaseRead,releaseNew;
 const controls=window.DeviceControls.create({getDevices:()=>devices,dialog,sheet,onToast(){},wait:async()=>{},request:async()=>{if(++calls===2)return new Promise(r=>releaseNew=r);return{ok:true}},refresh:async()=>{if(++reads===5)return new Promise(r=>releaseRead=()=>{devices[0].state='on';devices[0].attributes.brightness=255;r()});if(reads>5)devices[0].attributes.brightness=26;}});
 const id=devices[0].entity_id;controls.open(id);await controls.toggle(id);assert.equal(controls.result(id).phase,'accepted');
 const polling=tick();for(let n=0;n<10&&!releaseRead;n++)await Promise.resolve();assert.ok(releaseRead);
 const newer=range.onchange();for(let n=0;n<10&&!releaseNew;n++)await Promise.resolve();assert.ok(releaseNew);
 assert.equal(controls.result(id).phase,'pending');assert.equal(controls.result(id).actionKey,'brightness');
 if(resolveAfterNewAction){
  releaseNew({ok:true});await newer;const rendered=sheet.innerHTML;releaseRead();await polling;
  assert.equal(sheet.innerHTML,rendered,'a settled newer action still owns the drawer');
 }else{
  releaseRead();await polling;
  assert.equal(controls.result(id).phase,'pending');assert.equal(controls.result(id).actionKey,'brightness');assert.equal(controls.isBusy(id),true);
  releaseNew({ok:true});await newer;
 }
 assert.equal(controls.result(id).phase,'confirmed');assert.equal(controls.result(id).actionKey,'brightness');
 }
});

test('an offline device keeps the read-only refresh retry usable while actuation stays disabled',async()=>{
 const document={addEventListener(){},body:{},activeElement:null},closeButton={},feedbackNode={textContent:'',dataset:{}},retryButton={dataset:{resultRetry:''},addEventListener(){}},powerButton={dataset:{action:'power'}};
 const dialog={open:false,addEventListener(){}},sheet={ownerDocument:document,contains:()=>false,
  querySelector:selector=>selector==='.device-close'?closeButton:selector==='[data-device-feedback]'?feedbackNode:selector==='[data-result-retry]'?retryButton:null,
  querySelectorAll:selector=>selector.includes('[data-result-retry]')?[retryButton,powerButton]:[]};
 const window={DeviceModel:model,HomeUI:{open:()=>dialog.open=true}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),{window,document,setTimeout,setInterval:()=>1,clearInterval(){}});
 const devices=[{entity_id:'light.synthetic_offline_retry',state:'off',attributes:{}}];let writes=0,reads=0;
 const controls=window.DeviceControls.create({getDevices:()=>devices,dialog,sheet,onToast(){},wait:async()=>{},request:async()=>{writes++;throw Error('Synthetic network failure')},refresh:async()=>{reads++;devices[0].state='on'}});
 const id=devices[0].entity_id;await controls.toggle(id);devices[0].state='unavailable';controls.open(id);
 assert.equal(retryButton.disabled,false);assert.equal(powerButton.disabled,true);
 await controls.retry(id);assert.equal(writes,1);assert.equal(reads,1);assert.equal(controls.result(id).phase,'confirmed');
});

test('queued curtain stop interrupts a stalled confirmation read after HA accepted movement',async()=>{
 let releaseRead,firstSignal;const requests=[];
 const f=fixture(async path=>{requests.push(path);return {ok:true}},async(_id,{signal}={})=>{
  if(!releaseRead){firstSignal=signal;await new Promise(resolve=>releaseRead=resolve);if(signal?.aborted)return;}
  f.devices[0].state='open';f.devices[0].attributes.current_position=30;
 });
 f.devices[0]={entity_id:'cover.fixture',state:'closed',attributes:{supported_features:15,current_position:0}};
 const moving=f.controls.quickAction('cover.fixture','open');
 for(let n=0;n<20&&!releaseRead;n++)await Promise.resolve();assert.ok(releaseRead);
 await f.controls.quickAction('cover.fixture','stop');await f.controls.quickAction('cover.fixture','stop');
 await new Promise(resolve=>setImmediate(resolve));
 try{assert.deepEqual(requests,['/api/ha/services/cover/open_cover','/api/ha/services/cover/stop_cover']);assert.equal(firstSignal?.aborted,true);}
 finally{releaseRead();await moving;await new Promise(resolve=>setImmediate(resolve));}
 assert.equal(f.controls.result('cover.fixture').phase,'confirmed');assert.equal(f.controls.result('cover.fixture').actionKey,'stop');
});

test('light, curtain, climate and airer commands confirm only their fresh HA targets',async()=>{
 const cases=[
  [{entity_id:'light.synthetic',state:'off',attributes:{}},'power',undefined,'/light/turn_on',d=>d.state='on'],
  [{entity_id:'cover.synthetic',state:'closed',attributes:{supported_features:15,current_position:0}},'open',undefined,'/cover/open_cover',d=>{d.state='open';d.attributes.current_position=100}],
  [{entity_id:'climate.synthetic',state:'cool',attributes:{supported_features:1,temperature:22,min_temp:16,max_temp:30,target_temp_step:.5}},'temperature',22.5,'/climate/set_temperature',d=>d.attributes.temperature=22.5],
  [{entity_id:'cover.synthetic_airer',state:'closed',coverSemantics:{kind:'airer',openPosition:0,closePosition:100},attributes:{supported_features:15,current_position:100}},'open',undefined,'/cover/open_cover',d=>{d.state='open';d.attributes.current_position=0}],
  [{entity_id:'light.synthetic_airer_lamp',state:'off',attributes:{}},'power',undefined,'/light/turn_on',d=>d.state='on']
 ];
 for(const [device,key,value,path,readback] of cases){
  const requests=[],f=fixture(async(url,options)=>{requests.push({url,body:JSON.parse(options.body)});return{ok:true}},async id=>{assert.equal(id,device.entity_id);readback(device)});
  f.devices[0]=device;await f.controls.quickAction(device.entity_id,key,value);
  assert.equal(requests.length,1);assert.equal(requests[0].url,'/api/ha/services'+path);assert.equal(requests[0].body.entity_id,device.entity_id);assert.equal(f.controls.result(device.entity_id).phase,'confirmed');
 }
});

test('independent washer and dryer powers stay separate through concurrent accepted/readback flows',async()=>{
 const requested=[],f=fixture(async(path,options)=>{requested.push(JSON.parse(options.body).entity_id);return{ok:true}},async id=>{f.devices.find(d=>d.entity_id===id).state='on'}, {canPanelControl:()=>true});
 f.devices.splice(0,1,{entity_id:'switch.synthetic_washer',deviceId:'synthetic-washer',state:'off',attributes:{friendly_name:'示例洗衣机电源'}},{entity_id:'switch.synthetic_dryer',deviceId:'synthetic-dryer',state:'off',attributes:{friendly_name:'示例干衣机电源'}});
 await Promise.all(f.devices.map(d=>f.controls.panelAction(d.entity_id,'power')));
 assert.deepEqual(requested,['switch.synthetic_washer','switch.synthetic_dryer']);
 for(const d of f.devices){assert.equal(d.state,'on');assert.equal(f.controls.result(d.entity_id).phase,'confirmed');assert.equal(f.controls.isBusy(d.entity_id),false);}
});

test('a queued stop cancels pending verification delays without waiting for the next poll',async()=>{
 let enteredWait;const requests=[],f=fixture(async path=>{requests.push(path);return{ok:true}},async()=>{}, {wait:()=>new Promise(resolve=>enteredWait=resolve)});
 f.devices[0]={entity_id:'cover.fixture',state:'closed',attributes:{supported_features:15,current_position:0}};
 const moving=f.controls.quickAction('cover.fixture','open');for(let n=0;n<30&&!enteredWait;n++)await Promise.resolve();assert.ok(enteredWait);
 await f.controls.quickAction('cover.fixture','stop');
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(requests,['/api/ha/services/cover/open_cover','/api/ha/services/cover/stop_cover']);
 enteredWait();await moving;
});

test('stop during an explicit status retry interrupts the read without replaying the move',async()=>{
 let releaseRead,gate=false,readNumber=0;const requests=[],f=fixture(async path=>{requests.push(path);return{ok:true}},async(_id,{signal}={})=>{
  if(!gate)return;if(++readNumber===1)await new Promise(resolve=>releaseRead=resolve);
  if(!signal?.aborted){f.devices[0].state='open';f.devices[0].attributes.current_position=20;}
 });
 f.devices[0]={entity_id:'cover.fixture',state:'closed',attributes:{supported_features:15,current_position:0}};
 await f.controls.quickAction('cover.fixture','open');gate=true;
 const retrying=f.controls.refreshResult('cover.fixture');for(let n=0;n<30&&!releaseRead;n++)await Promise.resolve();assert.ok(releaseRead);
 await f.controls.quickAction('cover.fixture','stop');await new Promise(resolve=>setImmediate(resolve));
 try{assert.deepEqual(requests,['/api/ha/services/cover/open_cover','/api/ha/services/cover/stop_cover']);}finally{releaseRead();await retrying;await new Promise(resolve=>setImmediate(resolve));}
 assert.equal(f.controls.result('cover.fixture').actionKey,'stop');assert.equal(f.controls.result('cover.fixture').phase,'confirmed');
});

test('a queued panel stop dropped after leaving settles its feedback and never dispatches',async()=>{
 let release,allowed=true;const requests=[],f=fixture(async path=>{requests.push(path);return new Promise(resolve=>release=()=>resolve({ok:true}))},async()=>{}, {canPanelControl:()=>allowed});
 f.devices[0]={entity_id:'cover.fixture',state:'open',attributes:{supported_features:15,current_position:50}};
 const pending=f.controls.panelAction('cover.fixture','position',80);for(let n=0;n<10&&!release;n++)await Promise.resolve();await f.controls.panelAction('cover.fixture','stop');allowed=false;release();await pending;
 assert.equal(requests.length,1);assert.equal(f.controls.result('cover.fixture').phase,'warning');assert.equal(f.controls.result('cover.fixture').settled,true);assert.equal(f.controls.result('cover.fixture').retryKind,'read');
});

test('freshness-only drawer polls preserve the TV library DOM; visible updates preserve its focus and scroll',async()=>{
 const document={addEventListener(){},body:{},activeElement:null},dialog={open:false,addEventListener(){}},closeButton={},body={scrollTop:0};
 let tick,html='',renders=0,attached=false,detachCount=0,mounts=0,focusCount=0;
 const mediaNode={remove(){attached=false;detachCount++}},focus={dataset:{},classList:{contains:()=>false},closest:selector=>selector==='.device-tv-media'?mediaNode:null,focus(){focusCount++;body.scrollTop=0;}};
 const sheet={ownerDocument:document,contains:node=>node===focus,querySelector:selector=>selector==='.device-close'?closeButton:selector==='.device-control-body'?body:selector==='.device-tv-media'&&attached?mediaNode:null,querySelectorAll:()=>[]};
 Object.defineProperty(sheet,'innerHTML',{get:()=>html,set:value=>{assert.equal(attached,false,'media DOM must detach before replacing the drawer');html=value;renders++;body.scrollTop=0;}});
 const devices=[{entity_id:'media_player.synthetic_preserved',state:'paused',observationAt:1000,stateObservation:{status:'fresh',confirmedAt:1000},attributes:{supported_features:512,media_title:'Synthetic film'}}];
 const window={DeviceModel:model,HomeUI:{open:()=>dialog.open=true},TelevisionMedia:{create:()=>({mount(){mounts++;attached=true;},observe(){},close(){}})}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),{window,document,setTimeout,clearTimeout,AbortController,setInterval:fn=>(tick=fn,1),clearInterval(){}});
 let changeVisible=false;const controls=window.DeviceControls.create({getDevices:()=>devices,dialog,sheet,onToast(){},request:async()=>({ok:true}),refresh:async()=>{devices[0].observationAt+=1000;devices[0].stateObservation.confirmedAt+=1000;if(changeVisible)devices[0].attributes.media_title='Synthetic next film';}});
 controls.open(devices[0].entity_id);assert.equal(renders,1);assert.equal(mounts,1);body.scrollTop=137;document.activeElement=focus;
 await tick();assert.equal(renders,1);assert.equal(mounts,1);assert.equal(detachCount,0);assert.equal(body.scrollTop,137);
 changeVisible=true;await tick();assert.equal(renders,2);assert.equal(mounts,2);assert.equal(detachCount,1);assert.equal(focusCount,1);assert.equal(body.scrollTop,137);
});
