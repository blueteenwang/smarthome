const problem=(message,status=400)=>Object.assign(Error(message),{status});
const identifier=value=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=240;
function sourceConfig(input={}){
  const {rooms=[],areaBindings={},managedAreas=false}=input;
  if(!Array.isArray(rooms)||rooms.length>100||typeof managedAreas!=='boolean'||
    !areaBindings||typeof areaBindings!=='object'||Array.isArray(areaBindings))throw problem('空间来源配置损坏，请检查本机配置',503);
  const seen=new Set();
  const cleanRooms=rooms.map(room=>{
    if(!room||!identifier(room.id)||typeof room.name!=='string'||!room.name.trim()||room.name.length>240||seen.has(room.id))throw problem('家庭空间配置损坏，请检查本机配置',503);
    seen.add(room.id);
    const {sources,entityIds,...plain}=room;
    return structuredClone(plain);
  });
  const pairs=Object.entries(areaBindings);
  if(pairs.length>1000||pairs.some(([areaId,spaceId])=>!identifier(areaId)||!identifier(spaceId)||!seen.has(spaceId)))throw problem('空间来源归属损坏，请检查本机配置',503);
  return {rooms:cleanRooms,areaBindings:Object.fromEntries(pairs),managedAreas};
}
function uniqueRoom(rooms,ref){
  const exact=rooms.filter(room=>room.id===ref);
  if(exact.length===1)return exact[0];
  const named=rooms.filter(room=>room.name===ref);
  return named.length===1?named[0]:null;
}
module.exports={problem,identifier,sourceConfig,uniqueRoom};
