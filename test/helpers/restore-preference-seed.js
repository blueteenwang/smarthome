const fs=require('node:fs'),path=require('node:path');
const {MemoryStore}=require('../../vendor/memory-core/lib/memory-store'),{Preferences}=require('../../vendor/memory-core/lib/preferences');
const {openAutomationDefinitionStore,createAutomationDefinitionStore}=require('../../lib/automation-definition-store');
const {createAutomationDefinitionService}=require('../../lib/automation-definition-service');
const {createAutomationRuntime}=require('../../lib/lifecycle/automation-runtime');
const {createHouseholdCare}=require('../../lib/services/household-care');
function createRestorePreferenceFixture({dir,user,restored=false}){
 const day=new Date();day.setDate(day.getDate()-1);day.setHours(20,0,0,0);let at=day.getTime();const now=()=>at;
 const memory=new MemoryStore(path.join(dir,'personal-memory.sqlite')),prefs=new Preferences(memory);
 const configPath=path.join(dir,'config.json');
 const definitions=restored?openAutomationDefinitionStore({dataDir:dir,configPath,config:JSON.parse(fs.readFileSync(configPath))}):createAutomationDefinitionStore({dataDir:dir,configPath,now});if(!restored)definitions.open();
 const service=createAutomationDefinitionService({store:definitions.aggregateStore(),now,validateScope(){},validateAuthority(){return true}});
 const runtime=createAutomationRuntime({now,journal:definitions.executionStore()});runtime.start();
 const value=v=>({value:v,updatedAt:at,since:at-20000,confidence:1});
 const state={revision:1,spaces:{room:{id:'room',name:'Synthetic room',occupancy:value('occupied'),environment:{illuminance:value(20)}}},devices:{'light.synthetic_restore':{entityId:'light.synthetic_restore',name:'Synthetic light',domain:'light',spaceId:'room',available:true,state:value('off'),attributes:{supported_color_modes:['brightness']}}}};
 const care=createHouseholdCare({dataDir:dir,definitionStore:definitions,definitionService:service,runtime,now,getUsers:()=>[user],snapshot:()=>structuredClone(state),resolveSpace:d=>d.spaceId,getEntity:async()=>{throw Error('device read forbidden')},executeServiceSafe:async()=>{throw Error('device write forbidden')},readMemories:async()=>memory.recall({homeId:'home',namespace:'preferences',scopeId:user.memberId,limit:200}),proposePreference:async(u,input)=>({result:prefs.proposeOnce({...input,homeId:'home',memberId:u.memberId,timeWindow:'evening'})})});care.start();
 const unsubscribe=service.subscribe(()=>care.refreshDefinitions());
 return {dir,memory,prefs,definitions,service,runtime,care,state,advance(ms){at+=ms;state.revision++;for(const item of [state.spaces.room.occupancy,state.spaces.room.environment.illuminance,state.devices['light.synthetic_restore'].state])item.updatedAt=at;},close(){care.stop();unsubscribe();runtime.stop();definitions.close();memory.close();}};
}
module.exports={createRestorePreferenceFixture};
