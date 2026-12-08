import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../index-world.html',import.meta.url),'utf8');
const cut=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
function setup(){
 const counts={groups:0,lookups:0,writes:0},events=[],nodes=new Map(),cards=Array.from({length:100},(_,i)=>({dataset:{device:'light.synthetic_'+i},setAttribute(k,v){this[k]=v}}));
 const feedback=cards.map(x=>({dataset:{quickFeedback:x.dataset.device}})),retries=cards.map(x=>({dataset:{quickRetry:x.dataset.device}}));
 const document={hidden:false,documentElement:{dataset:{view:'home3d'}},querySelectorAll(s){return ({'[data-device]':cards,'[data-quick-feedback]':feedback,'[data-quick-retry]':retries})[s]||[]}};
 const state={devices:Array.from({length:1000},(_,i)=>({entity_id:'light.synthetic_'+i,state:'off',attributes:{friendly_name:'Lamp '+i}})),rooms:[{id:'room',name:'Room'}],selectedCategory:'all',deviceQuery:''};
 let options;const context={document,state,window:{dispatchEvent(e){events.push(e);return true}},CustomEvent:class{constructor(type,x){this.type=type;this.detail=x.detail}},DeviceControls:{create(x){options=x;return {isBusy:()=>false}}},DeviceModel:{mergeState:(a,b)=>({...a,...b}),describe:d=>({name:d.attributes?.friendly_name||d.entity_id,value:d.state,domain:'light',available:true}),inlineActions:()=>[]},DeviceFeedbackPolicy:{notice:r=>({text:r.message,phase:r.phase})},HomeDeviceGroups:{deviceGroups(){counts.groups++;return []},groupForDevice(){counts.lookups++;throw Error('full lookup')},deviceChoices:d=>d,groupCommonDevices:()=>[]},api:async()=>({entity_id:'light.synthetic_0',state:'on'}),toast(){},deviceDomain:()=> 'light',deviceRoom:()=> 'room',isPrimaryAccessory:()=>true,isHomeSensor:()=>false,isAirConditioner:()=>false,familyDeviceMatches:()=>true,deviceOn:d=>d.state==='on',deviceIcon:()=>'*',esc:String,$(s){if(!nodes.has(s))nodes.set(s,{value:'',set innerHTML(v){this.content=v;counts.writes++}});return nodes.get(s)}};
 vm.createContext(context);
 vm.runInContext(cut('function renderRooms(){','\nconst hvacZh=')+cut('function householdGroupIndex(){','\nconst deviceQuickFeedback=')+cut('const deviceQuickFeedback=new Map();',"\nwindow.addEventListener('homesense-device-result-retry'")+`;globalThis.savedFeedback=deviceQuickFeedback;`,context);
 return {context,counts,events,cards,feedback,nodes,options,state,document};
}
test('1000 devices and 100 cards: hidden 3D control keeps authoritative updates and broadcasts without DOM/group work',async()=>{
 const h=setup();h.options.onBusy('light.synthetic_0',true);h.options.onResult('light.synthetic_0','done','success');await h.options.refresh('light.synthetic_0');
 assert.equal(h.state.devices[0].state,'on');assert.equal(h.context.savedFeedback.size,1);assert.deepEqual(h.counts,{groups:0,lookups:0,writes:0});assert.deepEqual(h.events.map(x=>x.type),['homesense-device-busy','homesense-device-feedback','homesense-device-state']);
});
test('returning to devices renders latest state and all retained feedback in one projection',async()=>{
 const h=setup();for(let i=0;i<100;i++)h.options.onResult('light.synthetic_'+i,'done '+i,'success');await h.options.refresh('light.synthetic_0');h.document.documentElement.dataset.view='spaces';vm.runInContext('renderVisibleDeviceSurfaces()',h.context);
 assert.equal(h.counts.writes,1);assert.equal(h.counts.groups,2);assert.equal(h.counts.lookups,0);assert.match(h.nodes.get('#deviceGrid').content,/>on</);assert.equal(h.feedback[99].textContent,'done 99');assert.equal(h.feedback[0].hidden,false);
});
test('visible busy projects 100 cards with one group index; hidden document performs no presentation work',()=>{
 const h=setup();h.document.documentElement.dataset.view='spaces';h.options.onBusy('light.synthetic_0',true);assert.equal(h.counts.groups,1);assert.equal(h.counts.lookups,0);assert.equal(h.cards[0]['aria-busy'],'true');h.document.hidden=true;h.options.onBusy('light.synthetic_0',false);h.options.onResult('light.synthetic_0','latest','success');vm.runInContext('renderDevices();renderRooms();renderVisibleDeviceSurfaces()',h.context);assert.equal(h.counts.groups,1);assert.equal(h.counts.writes,0);assert.equal(h.context.savedFeedback.get('light.synthetic_0').message,'latest');
});
test('navigation and foreground restoration invoke the current-surface renderer',()=>{
 assert.match(cut('function showView(', '\nfunction '),/familyNavigation\?\.sync\(next\);renderVisibleDeviceSurfaces\(\);/);
 assert.match(html,/else\{renderVisibleDeviceSurfaces\(\);if\(document.documentElement.dataset.view==='home'\)startCamera/);
 const h=setup();let rooms=0;h.context.renderRooms=()=>rooms++;h.document.documentElement.dataset.view='home';vm.runInContext('renderVisibleDeviceSurfaces()',h.context);assert.equal(rooms,1);assert.equal(h.counts.writes,0);h.document.documentElement.dataset.view='home3d';vm.runInContext('renderVisibleDeviceSurfaces()',h.context);assert.equal(rooms,1);
});
