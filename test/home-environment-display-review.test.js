const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const HomeOverviewState=require('../home-overview-state'),{HomeStateEngine}=require('../lib/home-state'),{projectHouseholdContext}=require('../lib/household-context');
const html=fs.readFileSync('index-world.html','utf8');
function fixture(){
 let at=1700000000000,revision=1;const preferred={temperature:'sensor.selected_t',humidity:'sensor.selected_h',illuminance:'sensor.selected_l'},home=new HomeStateEngine({persist:false,environmentSource:(_,metric)=>preferred[metric]}),raw=[['temperature','sensor.first_t',31,'°C'],['temperature','sensor.selected_t',22,'°C'],['humidity','sensor.first_h',88,'%'],['humidity','sensor.selected_h',55,'%'],['illuminance','sensor.first_l',600,'lx'],['illuminance','sensor.selected_l',15,'lx']];
 for(const [metric,entityId,value,unit]of raw)home.emit({type:'environment.observed',spaceId:'示例空间',source:{adapter:'ha',sourceId:entityId},occurredAt:at,confidence:1,payload:{metric,entityId,value,unit,spaceName:'示例空间',provenance:'ha-area'}});
 // Read selected raw evidence; the test clock is independent of the workstation clock.
 const environment=structuredClone(home.state.spaces['示例空间'].environment),nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',innerHTML:'',disabled:false});return nodes.get(id)};
 class Clock extends Date{static now(){return at}}
 const state={rooms:[],devices:[],homeState:null},homeConnection={sourceEpoch:0},catalog={sourceRevision:'synthetic-source',householdRevision:revision,updatedAt:at,spaces:[{id:'room',name:'示例空间',occupancyEvidence:{value:'vacant',confidence:1,updatedAt:at},environment}],devices:raw.map(([deviceClass,id,value,unit])=>({entity_id:id,state:String(value),attributes:{device_class:deviceClass,unit_of_measurement:unit}})),live:true};
 const context=vm.createContext({state,homeConnection,HomeOverviewState,Date:Clock,$:node,renderHomeOnboarding(){},renderHomeBriefing(){},renderRoomFilters(){},renderDevices(){},esc:String,deviceRoom:()=> 'room',isPrimaryAccessory:()=>false,deviceOn:()=>false,homeMetricValue:item=>`${item.value}${item.unit||''}`,document:{hidden:false,documentElement:{dataset:{view:'home'}},querySelectorAll:()=>[]},familyNavigation:null,setTimeout(){},toast(){},api:async path=>path==='/api/home3d/catalog'?catalog:{snapshot:{temp:{avg:99},humidity:{avg:99},illuminance:{max:9999}}}});
 vm.runInContext(html.slice(html.indexOf('function deviceSyncFingerprint('),html.indexOf('\nconst syncDeviceButton=')),context);
 vm.runInContext(html.slice(html.indexOf('function homeOccupancyPresentation('),html.indexOf('\nconst hvacZh=')),context);
 vm.runInContext(html.slice(html.indexOf('async function loadEnv(){'),html.indexOf('\nfunction deviceSyncFingerprint(')),context);
 return{state,catalog,context,node,environment,advance:ms=>at+=ms,now:()=>at,card:()=>node('#roomGrid').innerHTML};
}
test('actual overview preserves canonical selected environmental evidence from the catalog batch',async()=>{
 const f=fixture();assert.equal(f.environment.temperature.entityId,'sensor.selected_t');await f.context.loadDevices();assert.match(f.card(),/22°C/);assert.match(f.card(),/55%/);assert.match(f.card(),/15lx/);assert.doesNotMatch(f.card(),/31°C|88%|600lx/);assert.equal(f.state.overviewFacts.spaces[0].environment.temperature.entityId,'sensor.selected_t');
 const before=f.card();f.catalog.devices.reverse();await f.context.loadDevices();assert.equal(f.card(),before,'device array order cannot choose a different sensor');
});
test('missing, stale, future, conflicted or explicit null canonical values never fall back to raw devices',async()=>{
 for(const transform of [()=>null,v=>({...v,updatedAt:1700000000000-61000}),v=>({...v,updatedAt:1700000000001}),v=>({...v,conflicts:['synthetic-conflict']}),v=>({...v,expiresAt:1700000000000-1})]){
  const f=fixture();for(const key of Object.keys(f.catalog.spaces[0].environment))f.catalog.spaces[0].environment[key]=transform(f.catalog.spaces[0].environment[key]);await f.context.loadDevices();assert.match(f.card(),/温度 暂无/);assert.doesNotMatch(f.card(),/31°C|88%|600lx|22°C|55%|15lx/);
 }
 const f=fixture();delete f.catalog.spaces[0].environment;await f.context.loadDevices();assert.doesNotMatch(f.card(),/31°C|88%|600lx/);
});
test('3D context uses the same selected environment facts with source freshness rather than first raw sensor',()=>{
 const f=fixture(),snapshot={spaces:{'示例空间':{id:'示例空间',name:'示例空间',environment:f.environment}}},projected=projectHouseholdContext({layout:{rooms:[{id:'layout-room',spaceId:'示例空间',name:'示例空间'}]},household:snapshot,now:f.now(),realtime:{authenticated:true,connected:true}}).rooms[0].environment;
 assert.equal(projected.temperature.value,22);assert.equal(projected.humidity.value,55);assert.equal(projected.illuminance.value,15);assert.equal(projected.temperature.freshness,'fresh');
});

test('top metrics aggregate selected per-space facts and raw environment responses cannot overwrite them',async()=>{
 const f=fixture(),other=Object.fromEntries(Object.entries(f.environment).map(([key,item])=>[key,{...item,value:{temperature:26,humidity:65,illuminance:30}[key],entityId:'sensor.second_selected_'+key}]));
 f.catalog.spaces.push({id:'second-room',name:'示例第二空间',occupancyEvidence:{value:'vacant',updatedAt:f.now(),confidence:1},environment:other});await f.context.loadDevices();assert.equal(f.node('#temp').textContent,'24°C');assert.equal(f.node('#humidity').textContent,'60%');assert.equal(f.node('#illuminance').textContent,'30lx');
 await f.context.loadEnv();assert.equal(f.node('#temp').textContent,'24°C');assert.equal(f.node('#humidity').textContent,'60%');assert.equal(f.node('#illuminance').textContent,'30lx');
 f.advance(61000);f.context.renderRooms();assert.equal(f.node('#temp').textContent,'--');assert.equal(f.node('#humidity').textContent,'--');assert.equal(f.node('#illuminance').textContent,'--');assert.doesNotMatch(f.card(),/31°C|88%|600lx/);
});
test('mixed valid temperature units stay explicit per space and never become a fabricated average',async()=>{
 const f=fixture(),fahrenheit={...f.environment.temperature,value:75,unit:'°F'};f.catalog.spaces.push({id:'second-room',name:'示例第二空间',occupancyEvidence:null,environment:{temperature:fahrenheit}});await f.context.loadDevices();assert.equal(f.node('#temp').textContent,'--');assert.match(f.card(),/22°C/);assert.match(f.card(),/75°F/);
});
