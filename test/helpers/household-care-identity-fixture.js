const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHouseholdCare}=require('../../lib/services/household-care');
function careIdentityFixture(t,{shared=false,...overrides}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-care-identity-')),at=new Date(2026,0,1,20).getTime(),user={id:'synthetic_owner',memberId:'synthetic_owner',role:'admin'},other={id:'synthetic_other',memberId:'synthetic_other',role:'member'},users=[user,other];let clock=at,commands=0;
 const value=v=>({value:v,updatedAt:clock,since:clock-20000}),state={revision:1,spaces:{room:{id:'room',occupancy:value('occupied'),environment:{illuminance:value(20)}}},devices:{'light.synthetic_identity':{entityId:'light.synthetic_identity',domain:'light',spaceId:'room',name:'Synthetic light',available:true,state:value('off'),attributes:{supported_color_modes:['brightness']}}}};
 const memory={id:'synthetic_memory',kind:'preference',status:'active',predicate:'preference.approved',scopeId:user.memberId,value:40,metadata:{context:{spaceId:'room',scene:'evening-lighting',attribute:'brightness',timeWindow:'evening'}}};
 const runtime=shared?require('../../lib/lifecycle/automation-runtime').createAutomationRuntime({now:()=>clock}):undefined;
 const args={dataDir:dir,runtime,now:()=>clock,getUsers:()=>users,snapshot:()=>structuredClone(state),resolveSpace:d=>d.spaceId,readMemories:async()=>[memory],getEntity:async id=>({entity_id:id,state:state.devices[id].state.value,attributes:state.devices[id].attributes}),executeServiceSafe:async(action,entity)=>{commands++;state.devices[entity.entity_id].state.value='on';state.devices[entity.entity_id].attributes.brightness=102;return[{ok:true,verified:true}]},biometrics:{status:()=>({face:false,voice:false}),count:()=>0,recognize:async()=>null},...overrides};
 const care=createHouseholdCare(args),plan={spaceId:'room',entityId:'light.synthetic_identity',mode:'execute',minBrightness:20,maxBrightness:80,authorize:true};
 t.after(()=>{care.stop();runtime?.stop();fs.rmSync(dir,{recursive:true,force:true})});
 return{care,user,other,users,memory,state,runtime,args,plan,calls:()=>commands,now:()=>clock,advance(ms){clock+=ms;state.spaces.room.occupancy.updatedAt=clock;state.spaces.room.environment.illuminance.updatedAt=clock;state.devices['light.synthetic_identity'].state.updatedAt=clock;state.revision++}};
}
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}}
module.exports={careIdentityFixture,deferred};
