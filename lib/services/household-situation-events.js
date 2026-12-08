// Event-driven inference only. No timers, collection, identity grants or actuator access.
function createHouseholdSituationEvents({Situation,getLayout,resolveSpace,getUsers,sourceReady=()=>false}) {
  function observe(event) {
    if(sourceReady()!==true)return;
    if(event?.observationKind==='snapshot'||!['person.identity.observed','person.identity.retracted','space.occupancy.observed','camera.targets.observed'].includes(event?.type))return;
    const user=getUsers().find(user=>user.role==='admin'&&!user.disabled&&user.memberId);
    if(!user)return;
    const layout=getLayout(),stamp=JSON.stringify(layout),spaceRefs=new Map();
    const names=new Set(),duplicates=new Set();
    for(const room of layout.rooms||[]){
      if(!room.spaceId||(layout.rooms||[]).filter(row=>row.spaceId===room.spaceId).length!==1)continue;
      const space=resolveSpace(room.spaceId);
      if(!space||(space.registryId||space.id)!==room.spaceId||space.sourceArea?.available===false||typeof space.name!=='string'||!space.name)continue;
      if(names.has(space.name))duplicates.add(space.name);names.add(space.name);
      spaceRefs.set(room.id,{registryId:room.spaceId,canonicalId:space.name});
    }
    for(const [id,ref]of spaceRefs)if(duplicates.has(ref.canonicalId))spaceRefs.delete(id);
    const assertAuthorized=()=>{
      if(sourceReady()!==true)throw Object.assign(Error('家庭来源尚未就绪'),{status:409});
      if(JSON.stringify(getLayout())!==stamp||!getUsers().some(row=>row.id===user.id&&row.memberId===user.memberId&&row.role==='admin'&&!row.disabled))throw Object.assign(Error('家庭情境范围已变化'),{status:409});
    };
    return Situation.observe({event,layout,spaceRefs,user,assertAuthorized});
  }
  return {observe};
}
module.exports={createHouseholdSituationEvents};
