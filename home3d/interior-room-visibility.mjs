/** Content visibility only. Architecture, observations and user-hidden state are caller-owned. */
const EPS=1e-6;
const defaultWorld=(room,p)=>{const a=(room.rotation||0)*Math.PI/180;return{x:(room.x||0)+p.x*Math.cos(a)-p.z*Math.sin(a),z:(room.z||0)+p.x*Math.sin(a)+p.z*Math.cos(a)}};
const dot=(a,b)=>a.x*b.x+a.z*b.z;
const at=(edge,t)=>({x:edge.a.x+edge.u.x*t,z:edge.a.z+edge.u.z*t});
const along=(edge,p)=>dot({x:p.x-edge.a.x,z:p.z-edge.a.z},edge.u);
const boundsOf=(points,height,padding=.03)=>({min:{x:Math.min(...points.map(p=>p.x))-padding,y:0,z:Math.min(...points.map(p=>p.z))-padding},max:{x:Math.max(...points.map(p=>p.x))+padding,y:height+.12,z:Math.max(...points.map(p=>p.z))+padding}});
/** Use the same projected wall layout as the renderer. Closed doors are retained
 * conservatively; their physical state is never guessed from their visual type. */
export function buildInteriorRoomVisibility(layout,{localToWorld=defaultWorld,maxGap=.65}={}){
 const rooms=Array.isArray(layout?.rooms)?layout.rooms:[],roomIds=rooms.map(r=>r.id).filter(id=>typeof id==='string'),portals=[],failOpenRooms=new Set(),edges=[];
 if(!Number.isFinite(maxGap)||maxGap<0||maxGap>1)throw new RangeError('室内开口邻接距离无效');
 for(const room of rooms){if(!Array.isArray(room.points)||room.points.length<3){failOpenRooms.add(room.id);continue;}
  const points=room.points.map(p=>localToWorld(room,p)),signed=points.reduce((s,p,i)=>{const q=points[(i+1)%points.length];return s+p.x*q.z-q.x*p.z;},0),sign=Math.sign(signed);
  if(!sign||points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.z))){failOpenRooms.add(room.id);continue;}
  points.forEach((a,wall)=>{const b=points[(wall+1)%points.length],length=Math.hypot(b.x-a.x,b.z-a.z);if(length<EPS)return;const u={x:(b.x-a.x)/length,z:(b.z-a.z)/length};edges.push({roomId:room.id,room,wall,a,b,u,length,n:{x:-u.z*sign,z:u.x*sign}});});
 }
 const add=(a,b,points,uncertain,type)=>{portals.push({fromRoomId:a,toRoomId:b,bounds:boundsOf(points,Math.max(rooms.find(r=>r.id===a)?.height||2.7,rooms.find(r=>r.id===b)?.height||2.7)),uncertain:uncertain===true,openingTypes:[type]});};
 for(const room of rooms)for(const opening of room.openings||[]){
  if(!['door','passage','sliding','window'].includes(opening.type))continue;
  const edge=edges.find(e=>e.roomId===room.id&&e.wall===opening.wall);
  if(!edge||!Number.isFinite(opening.offset)||!Number.isFinite(opening.width)||opening.width<=0){failOpenRooms.add(room.id);continue;}
  const start=Math.max(0,opening.offset*edge.length-opening.width/2),end=Math.min(edge.length,opening.offset*edge.length+opening.width/2);if(end-start<EPS){failOpenRooms.add(room.id);continue;}
  const p0=at(edge,start),p1=at(edge,end),candidates=[];
  for(const peer of edges){if(peer.roomId===room.id)continue;
   const t0=along(edge,peer.a),t1=along(edge,peer.b),lo=Math.max(start,Math.min(t0,t1)),hi=Math.min(end,Math.max(t0,t1));if(hi-lo<.03)continue;
   const parallel=Math.abs(dot(edge.u,peer.u))>=.98,opposed=dot(edge.n,peer.n)<-.95;
   const nearest=p=>{const t=Math.max(0,Math.min(peer.length,along(peer,p)));return at(peer,t);},q0=nearest(at(edge,lo)),q1=nearest(at(edge,hi));
   const gap=Math.max(Math.hypot(q0.x-at(edge,lo).x,q0.z-at(edge,lo).z),Math.hypot(q1.x-at(edge,hi).x,q1.z-at(edge,hi).z));
   const outward=[q0,q1].every((q,i)=>dot({x:q.x-at(edge,[lo,hi][i]).x,z:q.z-at(edge,[lo,hi][i]).z},edge.n)<=.03);
   if(gap<=maxGap+EPS&&outward)candidates.push({peer,points:[p0,p1,q0,q1],uncertain:!parallel||!opposed||hi-lo<end-start-.03});
  }
  // A nearby perpendicular or partly sampled boundary cannot prove occlusion.
  // Retain that neighbour without testing its uncertain aperture against a view.
  const center=at(edge,(start+end)/2);
  for(const peer of edges){if(peer.roomId===room.id||candidates.some(c=>c.peer.roomId===peer.roomId))continue;
   const q=at(peer,Math.max(0,Math.min(peer.length,along(peer,center)))),t=along(edge,q),outward=dot({x:q.x-center.x,z:q.z-center.z},edge.n)<=.03;
   if(outward&&t>=start-.03&&t<=end+.03&&Math.hypot(q.x-center.x,q.z-center.z)<=maxGap+EPS)candidates.push({peer,points:[p0,p1,q],uncertain:true});
  }
  if(!candidates.length){
   // An unmatched door or interior glass may cross a wide gap or folded boundary.
   // Only prove it exterior when no foreign floor lies in its outward ray band.
   const clip=(polygon,value)=>{const out=[];for(let i=0;i<polygon.length;i++){const a=polygon[i],b=polygon[(i+1)%polygon.length],va=value(a),vb=value(b);if(va>=-EPS)out.push(a);if((va>EPS&&vb< -EPS)||(va< -EPS&&vb>EPS)){const k=va/(va-vb);out.push({x:a.x+(b.x-a.x)*k,z:a.z+(b.z-a.z)*k});}}return out;};
   for(const peerRoom of rooms){if(peerRoom.id===room.id||!Array.isArray(peerRoom.points))continue;let polygon=peerRoom.points.map(p=>localToWorld(peerRoom,p));
    if(polygon.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.z))){failOpenRooms.add(room.id);break;}
    polygon=clip(polygon,p=>along(edge,p)-start+.03);polygon=clip(polygon,p=>end+.03-along(edge,p));polygon=clip(polygon,p=>-dot({x:p.x-edge.a.x,z:p.z-edge.a.z},edge.n)-.03);
    const area=Math.abs(polygon.reduce((sum,p,i)=>{const q=polygon[(i+1)%polygon.length];return sum+p.x*q.z-q.x*p.z;},0))/2;
    if(area>EPS){failOpenRooms.add(room.id);break;}
   }
  }
  const peers=new Set(candidates.map(c=>c.peer.roomId));
  for(const id of peers){const matches=candidates.filter(c=>c.peer.roomId===id),uncertain=peers.size>1||matches.some(c=>c.uncertain);add(room.id,id,matches.flatMap(c=>c.points),uncertain,opening.type);}
  // An exterior window with no neighbour is not an internal connection.
 }
 for(const c of layout?.connections||[])if(c.passable!==false&&roomIds.includes(c.fromRoomId)&&roomIds.includes(c.toRoomId)&&c.fromRoomId!==c.toRoomId){const existing=portals.some(p=>[p.fromRoomId,p.toRoomId].includes(c.fromRoomId)&&[p.fromRoomId,p.toRoomId].includes(c.toRoomId));if(!existing){const a=rooms.find(r=>r.id===c.fromRoomId),b=rooms.find(r=>r.id===c.toRoomId);add(a.id,b.id,[...(a.points||[]).map(p=>localToWorld(a,p)),...(b.points||[]).map(p=>localToWorld(b,p))],true,'connection');}}
 return {roomIds:[...new Set(roomIds)],portals,failOpenRooms:[...failOpenRooms]};
}
/** Callback receives a padded world AABB. Failure or uncertainty retains content.
 * There is no depth cap: every visible chain of doors/glass can retain rooms. */
export function visibleInteriorRoomIds(graph,{roomId,intersectsPortal=()=>true}={}){
 const all=new Set(graph?.roomIds||[]);if(!all.has(roomId)||!Array.isArray(graph?.portals)||!Array.isArray(graph?.failOpenRooms))return all;
 const visible=new Set([roomId]),queue=[roomId];
 while(queue.length){const id=queue.shift();if(graph.failOpenRooms.includes(id))return all;
  for(const portal of graph.portals){const peer=portal.fromRoomId===id?portal.toRoomId:portal.toRoomId===id?portal.fromRoomId:null;if(!peer||visible.has(peer)||!all.has(peer))continue;
   let intersects=true;if(!portal.uncertain){try{intersects=intersectsPortal(portal.bounds,portal)!==false;}catch{intersects=true;}}
   if(intersects){visible.add(peer);queue.push(peer);}
  }
 }
 return visible;
}
