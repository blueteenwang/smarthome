const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {HomeStateEngine}=require('../lib/home-state');
const {SpaceRegistry}=require('../lib/spatial-intelligence');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const {evaluateAutomationPolicy}=require('../lib/automation-policy-evidence');
const {projectHouseholdContext}=require('../lib/household-context');
const {createEnvironment}=require('../lib/services/environment');
const source=fs.readFileSync(require.resolve('../index-world.html'),'utf8');
function homeCard(catalog){
 const elements=new Map(),element=()=>({textContent:'',innerHTML:'',dataset:{}}),get=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id)};
 const sandbox={Date,HomeOverviewState:require('../home-overview-state'),state:{rooms:catalog.spaces,devices:catalog.devices,overviewFacts:{epoch:0,spaces:catalog.spaces.map(s=>({id:s.id,name:s.name,occupancy:s.occupancyEvidence,environment:s.environment}))}},homeConnection:{sourceEpoch:0},$:get,document:{hidden:false,documentElement:{dataset:{view:'home'}},querySelectorAll:()=>[]},renderHomeOnboarding(){},renderHomeBriefing(){},homeOccupancyPresentation:()=>({confirmed:false,held:false,pending:false,phase:'unknown',label:'待确认',detail:'待确认'}),deviceRoom:d=>d.space?.registryId||d.space?.id,isPrimaryAccessory:()=>false,deviceOn:()=>false,esc:v=>String(v),familyNavigation:{}};
 vm.createContext(sandbox);for(const name of ['roomSensorValue','roomClimateTemperature','roomRunningSummary','homeMetricValue','renderRooms'])vm.runInContext(source.split('\n').find(line=>line.startsWith('function '+name+'(')),sandbox);
 vm.runInContext(source.slice(source.indexOf('function overviewSpaceOccupancy('),source.indexOf('\nfunction renderRooms(')),sandbox);vm.runInContext('renderRooms()',sandbox);return {html:get('#roomGrid').innerHTML,get,sandbox};
}
async function fixture(metric,deviceClass,unit,first,preferred){
 const registry=new SpaceRegistry({rooms:[{id:'synthetic-room',name:'Synthetic room'}]});const states=[['first',first],['preferred',preferred]].map(([id,value])=>({entity_id:'sensor.synthetic_'+id,state:String(value),attributes:{friendly_name:'Synthetic '+id,device_class:deviceClass,unit_of_measurement:unit}}));
 for(const s of states)registry.bind(s.entity_id,'synthetic-room');registry.bindEnvironmentSource('synthetic-room',metric,'sensor.synthetic_preferred');
 const home=new HomeStateEngine({persist:false,spaceResolver:d=>registry.resolve(d),environmentSource:(space,m)=>registry.environmentSource(space,m)});home.ingestHaStates(states,Date.now());
 let reads=0;const route=createHome3dRoutes({store:{},SpatialRegistry:registry,HomeState:home,haRequest:async()=>{reads++;return states},getHaRealtime:()=>null})[0];let catalog,status;await route.handle({method:'GET',account:{id:'synthetic-admin',role:'admin'}},{writeHead:s=>status=s,end:b=>catalog=JSON.parse(b)},new URL('http://synthetic.invalid/api/home3d/catalog'));assert.equal(status,200);
 return{home,registry,states,catalog,reads:()=>reads};
}
for(const [metric,dc,unit,first,preferred] of [['illuminance','illuminance','lx',900,20],['temperature','temperature','°C',99,22],['humidity','humidity','%',95,45]])test('homepage honors explicit canonical '+metric+' source',async()=>{
 const f=await fixture(metric,dc,unit,first,preferred),snapshot=f.home.snapshot(),canonical=Object.values(snapshot.spaces)[0].environment[metric];assert.equal(canonical.value,preferred);assert.equal(canonical.entityId,'sensor.synthetic_preferred');
 const policy={schemaVersion:1,logic:'all',confidenceThreshold:.6,conditions:[{kind:'environment',space:'Synthetic room',metric,operator:'lt',value:(first+preferred)/2}]};assert.equal(evaluateAutomationPolicy(policy,snapshot).matched,true);
 const context=projectHouseholdContext({layout:{rooms:[{id:'synthetic-3d',name:'Synthetic room',spaceId:'Synthetic room',points:[]}],devices:[]},catalog:f.catalog,household:snapshot,realtime:{sourceReady:true,snapshotAvailable:true,snapshotVerifiedAt:Date.now()},now:Date.now()});assert.equal(context.rooms[0].environment[metric].value,preferred);
 const rendered=homeCard(f.catalog);assert.ok(rendered.html.includes(String(preferred)+unit),rendered.html);assert.ok(!rendered.html.includes(String(first)+unit),rendered.html);assert.equal(rendered.get(({temperature:'#temp',humidity:'#humidity',illuminance:'#illuminance'})[metric]).textContent,String(preferred)+unit);assert.equal(f.reads(),1,'review itself adds no extra catalog read');
});
test('documents raw all-sensor global aggregation separately from canonical room selection',async()=>{
 const f=await fixture('illuminance','illuminance','lx',900,20),service=createEnvironment({HomeState:f.home,haRequest:async()=>f.states});const global=await service.computeEnvSnapshot();assert.equal(global.illuminance.max,900);assert.equal(global.illuminance.avg,460);assert.equal(global.temp.avg,null,'no climate device does not synthesize temperature from sensor fallback');assert.equal(Object.values(f.home.snapshot().spaces)[0].environment.illuminance.value,20);
});
test('same-batch multiroom aggregates selected facts once and never combines incompatible units',()=>{
 const policy=require('../home-overview-state'),at=Date.now(),fact=(value,unit)=>({value,unit,updatedAt:at}),spaces=[{environment:{temperature:fact(20,'°C'),humidity:fact(40,'%'),illuminance:fact(20,'lx')}},{environment:{temperature:fact(24,'℃'),humidity:fact(60,'%'),illuminance:fact(80,'lux')}}];
 assert.deepEqual(policy.environmentSummary(spaces,at),{temperature:'22°C',humidity:'50%',illuminance:'80lx'});spaces[1].environment.temperature.unit='°F';assert.equal(policy.environmentSummary(spaces,at).temperature,null);assert.equal(policy.metricValue(spaces[1].environment.temperature,at),'24°F');assert.equal(policy.environmentSummary([{environment:{illuminance:fact(9,'unrecognized')}}],at).illuminance,null);
});
test('expired, conflicting, unknown and future room facts never fall back to the raw backup sensor',async()=>{
 const f=await fixture('illuminance','illuminance','lx',900,20),canonical=f.catalog.spaces[0].environment.illuminance,at=Date.now();
 for(const patch of [{updatedAt:at-61000},{expiresAt:at-1},{updatedAt:at+60000},{conflicts:[{sourceId:'synthetic-other'}]},{decision:{status:'conflict'}},{value:'unknown'},{value:null},{value:''},{value:NaN},{value:Infinity}]){f.catalog.spaces[0].environment={illuminance:{...canonical,...patch}};const before=structuredClone(f.catalog.spaces[0].environment),rendered=homeCard(f.catalog);assert.ok(!rendered.html.includes('900lx'));assert.ok(!rendered.html.includes('20lx'));assert.equal(rendered.get('#illuminance').textContent,'--');assert.deepEqual(f.catalog.spaces[0].environment,before,'formatting must not refresh clocks or mutate canonical evidence');}
 f.catalog.spaces[0].environment=null;assert.ok(!homeCard(f.catalog).html.includes('900lx'));f.catalog.spaces[0].environment={};assert.ok(!homeCard(f.catalog).html.includes('900lx'));
});
test('a delayed legacy environment response cannot overwrite a newer canonical homepage batch',async()=>{
 const f=await fixture('illuminance','illuminance','lx',900,20),view=homeCard(f.catalog);let finish;view.sandbox.api=()=>new Promise(resolve=>finish=resolve);vm.runInContext(source.split('\n').find(line=>line.startsWith('async function loadEnv(')),view.sandbox);const pending=vm.runInContext('loadEnv()',view.sandbox);view.get('#illuminance').textContent='22lx';view.get('#temp').textContent='24°C';view.get('#humidity').textContent='50%';finish({snapshot:{illuminance:{max:900},temp:{avg:99},humidity:{avg:95}}});await pending;assert.equal(view.get('#illuminance').textContent,'22lx');assert.equal(view.get('#temp').textContent,'24°C');assert.equal(view.get('#humidity').textContent,'50%');
});
