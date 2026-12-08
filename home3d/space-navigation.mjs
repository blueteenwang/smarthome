const world=(room,p)=>{const a=(room.rotation||0)*Math.PI/180;return{x:(room.x||0)+p.x*Math.cos(a)-p.z*Math.sin(a),z:(room.z||0)+p.x*Math.sin(a)+p.z*Math.cos(a)}};
const edges=room=>room.points.map((p,i)=>({a:world(room,p),b:world(room,room.points[(i+1)%room.points.length]),wall:i}));
function shared(a,b){
  const dx=a.b.x-a.a.x,dz=a.b.z-a.a.z,length=Math.hypot(dx,dz),ex=b.b.x-b.a.x,ez=b.b.z-b.a.z,other=Math.hypot(ex,ez);
  if(length<.01||other<.01||Math.abs((dx*ex+dz*ez)/(length*other))<.98)return null;
  const u={x:dx/length,z:dz/length},projection=p=>(p.x-a.a.x)*u.x+(p.z-a.a.z)*u.z;
  const gap=Math.abs((b.a.x-a.a.x)*u.z-(b.a.z-a.a.z)*u.x);
  const left=Math.max(0,Math.min(projection(b.a),projection(b.b))),right=Math.min(length,Math.max(projection(b.a),projection(b.b)));
  return gap<=.65&&right-left>=.6?{gap,left,right,length}:null;
}
export function adjacentRooms(layout,roomId){
  const room=layout.rooms.find(r=>r.id===roomId);if(!room)return [];
  const result=[];
  for(const other of layout.rooms){
    if(other.id===roomId)continue;let best=null;
    for(const a of edges(room))for(const b of edges(other)){
      const match=shared(a,b);if(!match)continue;
      const ownDoor=(room.openings||[]).some(o=>['door','passage','sliding'].includes(o.type)&&o.wall===a.wall&&o.offset*match.length>=match.left-.15&&o.offset*match.length<=match.right+.15);
      const otherDoor=(other.openings||[]).some(o=>{if(!['door','passage','sliding'].includes(o.type)||o.wall!==b.wall)return false;const x=b.a.x+(b.b.x-b.a.x)*o.offset,z=b.a.z+(b.b.z-b.a.z)*o.offset,along=((x-a.a.x)*(a.b.x-a.a.x)+(z-a.a.z)*(a.b.z-a.a.z))/match.length;return along>=match.left-.15&&along<=match.right+.15});
      const hasDoor=ownDoor||otherDoor;
      const connection={id:other.id,name:other.name,via:hasDoor?'door':'boundary',distance:match.gap};
      if(!best||hasDoor||connection.distance<best.distance)best=connection;
    }
    if(best)result.push(best);
  }
  return result.sort((a,b)=>Number(b.via==='door')-Number(a.via==='door')||a.distance-b.distance).slice(0,6);
}
export function floorMap(layout){return layout.rooms.map(r=>({id:r.id,name:r.name,points:r.points.map(p=>world(r,p))}))}
