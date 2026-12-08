const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const DeviceModel=require('../device-model'),DeviceFeedbackPolicy=require('../device-feedback-policy');
function fixture(){
 const text=fs.readFileSync('index-world.html','utf8'),start=text.indexOf('function householdGroupIndex('),end=text.indexOf('const deviceController=',start);
 const feedback={dataset:{quickFeedback:'light.synthetic_list'},hidden:true,textContent:''};let html='',time=2000;
 const grid={set innerHTML(value){html=value;feedback.textContent='';feedback.hidden=true},get innerHTML(){return html}};
 const device={entity_id:'light.synthetic_list',state:'off',attributes:{friendly_name:'演示灯具'}};
 const context=vm.createContext({DeviceModel,DeviceFeedbackPolicy:{notice:(record,device)=>DeviceFeedbackPolicy.notice(record,device,{now:time})},Date:{now:()=>time},state:{devices:[device],rooms:[{id:'synthetic-space',name:'演示空间'}],deviceQuery:'',selectedCategory:'all',selectedRoom:'all'},deviceController:{isBusy:()=>true},familyDeviceMatches:()=>true,$:(selector)=>selector==='#deviceGrid'?grid:null,deviceDomain:d=>d.entity_id.split('.')[0],deviceRoom:()=> 'synthetic-space',deviceOn:()=>false,isPrimaryAccessory:()=>true,isHomeSensor:()=>false,isAirConditioner:()=>false,esc:value=>String(value),deviceIcon:()=>'',document:{hidden:false,documentElement:{dataset:{view:'spaces'}},querySelectorAll:selector=>selector==='[data-quick-feedback]'?[feedback]:[]}});
 vm.runInContext(text.slice(start,end),context);
 return {feedback,grid,run:code=>vm.runInContext(code,context),setTime:value=>time=value};
}
test('actual device list redraw keeps brief operations quiet and preserves long wait and uncertain evidence',()=>{
 const f=fixture();f.run("showDeviceQuickFeedback('light.synthetic_list','正在发送','pending',{id:'light.synthetic_list',phase:'pending',message:'正在发送',startedAt:1000,at:1000,settled:false});renderDevices()");
 assert.equal(f.feedback.hidden,true);assert.doesNotMatch(f.grid.innerHTML,/正在发送/);
 f.setTime(2600);f.run('renderDevices()');assert.equal(f.feedback.hidden,false);assert.equal(f.feedback.textContent,'正在发送');
 f.run("showDeviceQuickFeedback('light.synthetic_list','结果待确认','warning',{id:'light.synthetic_list',phase:'warning',message:'结果待确认',settled:true,retryKind:'read'});renderDevices()");
 assert.equal(f.feedback.hidden,false);assert.equal(f.feedback.textContent,'结果待确认');
 f.run("showDeviceQuickFeedback('light.synthetic_list','状态已回读','confirmed',{id:'light.synthetic_list',phase:'confirmed',message:'状态已回读',settled:true});renderDevices()");
 assert.equal(f.feedback.hidden,true);assert.equal(f.feedback.textContent,'');
});
test('group sibling failures retain exact retry target and survive a confirmed sibling while advanced stays independent',async()=>{
 const groups=await import('../home3d/device-groups.mjs');
 const devices=[{entity_id:'cover.fixture',deviceId:'fixture',state:'closed',attributes:{friendly_name:'示例窗帘'}},{entity_id:'light.fixture',deviceId:'fixture',state:'off',attributes:{friendly_name:'示例灯'}}];
 const feedback={dataset:{quickFeedback:'cover.fixture'}},retry={dataset:{quickRetry:'cover.fixture'},isConnected:true},calls=[];
 const state={devices,selectedCategory:'all',selectedRoom:'all'},document={documentElement:{dataset:{view:'spaces'}},querySelectorAll:s=>s==='[data-quick-feedback]'?[feedback]:s==='[data-quick-retry]'?[retry]:[]};
 const source=fs.readFileSync('index-world.html','utf8'),start=source.indexOf('const deviceQuickFeedback=new Map();'),end=source.indexOf('\nconst deviceController=',start);
 const context=vm.createContext({HomeDeviceGroups:groups,DeviceModel,DeviceFeedbackPolicy,state,document,Date,deviceController:{isBusy:()=>false,retry:id=>calls.push(id)}});
 vm.runInContext(source.split('\n').find(line=>line.startsWith('function householdGroupIndex('))+'\n'+source.slice(start,end),context);
 vm.runInContext("showDeviceQuickFeedback('light.fixture','灯光操作失败','error',{id:'light.fixture',phase:'error',message:'灯光操作失败',at:1,settled:true,retryKind:'action'});showDeviceQuickFeedback('cover.fixture','已完成','confirmed',{id:'cover.fixture',phase:'confirmed',message:'已完成',at:2,settled:true});",context);
 assert.match(feedback.textContent,/示例灯.*灯光操作失败/);assert.equal(retry.dataset.retryEntity,'light.fixture');retry.onclick();assert.deepEqual(calls,['light.fixture']);
 const stale=retry.onclick;state.selectedCategory='advanced';stale();assert.equal(calls.length,1);
 vm.runInContext("showDeviceQuickFeedback('cover.fixture','已完成','confirmed',{id:'cover.fixture',phase:'confirmed',message:'已完成',at:3,settled:true});",context);
 assert.equal(feedback.hidden,true);assert.equal(retry.hidden,true);
 feedback.dataset.quickFeedback='light.fixture';retry.dataset.quickRetry='light.fixture';
 vm.runInContext("showDeviceQuickFeedback('light.fixture','灯光操作失败','error',{id:'light.fixture',phase:'error',message:'灯光操作失败',at:4,settled:true,retryKind:'action'});",context);
 assert.equal(feedback.textContent,'灯光操作失败');assert.equal(retry.dataset.retryEntity,'light.fixture');
});
test('offscreen device lists retain their DOM until the device page becomes visible',()=>{
 const f=fixture();f.run('renderDevices()');const before=f.grid.innerHTML;
 f.run("document.documentElement.dataset.view='home';state.devices[0].attributes.friendly_name='Synthetic changed light';renderDevices()");assert.equal(f.grid.innerHTML,before);
 f.run("document.documentElement.dataset.view='spaces';document.hidden=true;renderDevices()");assert.equal(f.grid.innerHTML,before);
 f.run('document.hidden=false;renderDevices()');assert.match(f.grid.innerHTML,/Synthetic changed light/);
});
