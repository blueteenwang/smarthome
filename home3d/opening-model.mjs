import {analyzeSharedWalls} from './shared-wall-model.mjs';
import * as LayoutModule from '../home-layout-model.js';

const EPS=1e-6;
const api=()=>globalThis.HomeLayout||LayoutModule.default;
function edge(room,index){
 if(!Number.isInteger(index)||!room?.points?.[index])throw Error('请选择有效墙边');
 const G=api(),a=G.localToWorld(room,room.points[index]),b=G.localToWorld(room,room.points[(index+1)%room.points.length]),length=Math.hypot(b.x-a.x,b.z-a.z);
 if(!Number.isFinite(length)||length<EPS)throw Error('墙边长度不足');
 const sign=Math.sign(room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z;},0));
 return {room,index,a,b,length,ux:(b.x-a.x)/length,uz:(b.z-a.z)/length,sign};
}
const point=(line,t)=>({x:line.a.x+line.ux*t,z:line.a.z+line.uz*t});
const project=(line,p)=>(p.x-line.a.x)*line.ux+(p.z-line.a.z)*line.uz;
const gap=(line,p)=>Math.abs((p.x-line.a.x)*line.uz-(p.z-line.a.z)*line.ux);
function trustedPairs(layout){const result=new Set();for(const p of analyzeSharedWalls(layout).pairs)if(p.trusted){const a=p.a.roomId+'::'+p.a.wall,b=p.b.roomId+'::'+p.b.wall;result.add(a+'|'+b);result.add(b+'|'+a);}return result;}
function match(a,b,tolerance,trust){
 if(trust&&!trust.has(a.room.id+'::'+a.index+'|'+b.room.id+'::'+b.index))return null;
 const cosine=a.ux*b.ux+a.uz*b.uz;
 if(Math.abs(cosine)<.995||cosine*a.sign*b.sign>-.995)return null;
 const t0=project(a,b.a),t1=project(a,b.b),start=Math.max(0,Math.min(t0,t1)),end=Math.min(a.length,Math.max(t0,t1));
 if(end-start<.3-EPS)return null;
 const distance=Math.max(gap(b,point(a,start)),gap(b,point(a,end)));
 return distance<=tolerance+EPS?{start,end,gap:distance}:null;
}
function tolerance(value,fallback){const n=value??fallback;if(!Number.isFinite(n)||n<0||n>.25)throw Error('相邻边距离需在 0–0.25 米内');return n;}
const span=(line,opening)=>({start:opening.offset*line.length-opening.width/2,end:opening.offset*line.length+opening.width/2});
function projectedOpening(a,opening,b,tol,trust){
 const shared=match(a,b,tol,trust);if(!shared)return null;
 const interval=span(a,opening),start=Math.max(interval.start,shared.start),end=Math.min(interval.end,shared.end);
 if(end-start<.3-EPS)return null;
 const p0=Math.max(0,Math.min(b.length,project(b,point(a,start)))),p1=Math.max(0,Math.min(b.length,project(b,point(a,end))));
 return {wall:b.index,type:opening.type,...(opening.height!==undefined?{height:opening.height}:{}),...(opening.sill!==undefined?{sill:opening.sill}:{}),...(opening.edgeMargin!==undefined?{edgeMargin:opening.edgeMargin}:{}),...(opening.finish!==undefined?{finish:opening.finish}:{}),...(opening.doorAppearance!==undefined?{doorAppearance:structuredClone(opening.doorAppearance)}:{}),...(opening.panels!==undefined?{panels:opening.panels}:{}),...(opening.casing!==undefined?{casing:structuredClone(opening.casing)}:{}),...(opening.bay!==undefined?{bay:structuredClone(opening.bay)}:{}),offset:((p0+p1)/2)/b.length,width:Math.abs(p1-p0)};
}
const same=(a,b,line)=>{
 if((a.doorAppearance?.color??'#a38a64').toLowerCase()!==(b.doorAppearance?.color??'#a38a64').toLowerCase()||(a.doorAppearance?.angle??0)!==(b.doorAppearance?.angle??0))return false;
 if(a.height!==b.height||a.sill!==b.sill)return false;
 if(a.wall!==b.wall||a.type!==b.type||a.finish!==b.finish||a.type==='sliding'&&a.panels!==b.panels||JSON.stringify(a.bay)!==JSON.stringify(b.bay))return false;
 // A return projection across a slightly angled wall-thickness gap loses a
 // few millimetres. Match both endpoints, with a fixed one-centimetre bound.
 if(a.type==='passage'){const x=span(line,a),y=span(line,b);return Math.abs(x.start-y.start)<=.01&&Math.abs(x.end-y.end)<=.01;}
 const tolerance=line.length*.0005+.00051;
 return Math.abs(a.width-b.width)<tolerance&&Math.abs(a.offset-b.offset)*line.length<tolerance;
};
function intersect(a,b,line){const x=span(line,a),y=span(line,b);return Math.min(x.end,y.end)-Math.max(x.start,y.start)>EPS;}

export function openingWallLimits(room,wall,type='door',edgeMargin){
 const line=edge(room,wall);if(!['door','window','glazing','passage','sliding'].includes(type))throw Error('开口类型无效');
 if(edgeMargin!==undefined&&(!['door','sliding'].includes(type)||typeof edgeMargin!=='number'||!Number.isFinite(edgeMargin)||edgeMargin<0||edgeMargin>.3))throw Error('门的墙角留边需为0到0.3米');
 const margin=type==='passage'?0:edgeMargin??.1;
 return {length:line.length,minWidth:.3,maxWidth:type==='passage'?line.length:Math.max(0,Math.min(type==='glazing'?40:4,line.length-2*margin)),edgeMargin:margin};
}
export function openingNeighborRooms(layout,roomId,wall,{tolerance:distance=.25}={}){
 const room=layout.rooms.find(r=>r.id===roomId);if(!room)throw Error('空间已移除');
 const a=edge(room,wall),tol=tolerance(distance,.25),found=[],trust=trustedPairs(layout);
 for(const peer of layout.rooms){if(peer===room)continue;let best=null;
  for(let i=0;i<peer.points.length;i++){const shared=match(a,edge(peer,i),tol,trust);if(shared&&(!best||shared.end-shared.start>best.overlap))best={roomId:peer.id,name:peer.name,gap:shared.gap,overlap:shared.end-shared.start};}
  if(best)found.push(best);
 }return found;
}
export function addLayoutOpening(layout,roomId,input,{fullWall=false,neighborRoomId,tolerance:distance}={}){
 const G=api(),next=G.validate(layout),room=next.rooms.find(r=>r.id===roomId);if(!room)throw Error('空间已移除');
 const a=edge(room,input.wall),type=input.type,tol=tolerance(distance,neighborRoomId ? .25 : .02),trust=trustedPairs(next);
 if(!neighborRoomId&&tol>.02)throw Error('较远的相邻边需要明确选择相邻空间');
 let opening={wall:input.wall,type,...(input.faceFinish?{faceFinish:structuredClone(input.faceFinish)}:{}),...(input.height!==undefined?{height:input.height}:{}),...(input.sill!==undefined?{sill:input.sill}:{}),...(input.edgeMargin!==undefined?{edgeMargin:input.edgeMargin}:{}),...(input.finish!==undefined?{finish:input.finish}:{}),...(input.doorAppearance!==undefined?{doorAppearance:structuredClone(input.doorAppearance)}:{}),...(input.panels!==undefined?{panels:input.panels}:{}),...(input.casing!==undefined?{casing:structuredClone(input.casing)}:{}),...(input.bay!==undefined?{bay:structuredClone(input.bay)}:{}),offset:fullWall ? .5 : input.offset,width:fullWall?a.length:input.width};
 if(fullWall&&type!=='passage')throw Error('仅开放通道支持整段打通');
 const peers=[];
 for(const peer of next.rooms){if(peer===room||neighborRoomId&&peer.id!==neighborRoomId)continue;
  for(let i=0;i<peer.points.length;i++){const b=edge(peer,i),shared=match(a,b,tol,trust);if(shared)peers.push({peer,b,shared});}
 }
 if(neighborRoomId&&!peers.length)throw Error('没有找到该相邻空间对应的平行墙边');
 if(opening.bay&&peers.some(({shared})=>{const x=span(a,opening);return Math.min(x.end,shared.end)-Math.max(x.start,shared.start)>.02;}))throw Error('飘窗台仅支持外侧墙边，请选择没有相邻空间的窗边');
 if(fullWall&&neighborRoomId){
  const intervals=peers.map(p=>p.shared).sort((a,b)=>a.start-b.start);let end=intervals[0].end;
  for(const interval of intervals.slice(1)){if(interval.start>end+EPS)throw Error('共享边不连续，请分段添加通道');end=Math.max(end,interval.end);}
  const start=intervals[0].start;opening={...opening,offset:(start+end)/2/a.length,width:end-start};
 }
 // Validate the requested source interval before examining or replacing peers.
 const probe=structuredClone(next),probeRoom=probe.rooms.find(r=>r.id===roomId);probeRoom.openings=[opening];G.validate(probe);
 const replacements=[];
 for(const {peer,b} of peers){const mirrored=projectedOpening(a,opening,b,tol,trust);if(!mirrored)continue;
  if(type!=='passage'&&Math.abs(mirrored.width-opening.width)>.003)throw Error('门窗不能跨过相邻墙边端点');
  replacements.push({room:peer,line:b,opening:mirrored});
 }
 if(neighborRoomId&&!replacements.length)throw Error('相邻边的连通宽度不足 0.3 米');
 for(const entry of [{room,line:a,opening},...replacements]){
  if(type==='passage')entry.room.openings=entry.room.openings.filter(item=>item.wall!==entry.opening.wall||!intersect(item,entry.opening,entry.line));
  if(!entry.room.openings.some(item=>same(item,entry.opening,entry.line)))entry.room.openings.push(entry.opening);
 }return G.validate(next);
}
export function removeLayoutOpening(layout,roomId,index,{neighborRoomId,tolerance:distance=.25}={}){
 const G=api(),next=G.validate(layout),room=next.rooms.find(r=>r.id===roomId),opening=room?.openings?.[index];
 if(!opening)throw Error('开口已移除');const a=edge(room,opening.wall),tol=tolerance(distance,.25),matches=[],trust=trustedPairs(next);
 if(analyzeSharedWalls(next).issues.some(i=>i.kind==='ambiguous-shared-wall'&&i.walls.some(w=>w.roomId===roomId&&w.wall===opening.wall)))throw Error('存在多个相邻空间，请先核对共享墙边界');
 for(const peer of next.rooms){if(peer===room||neighborRoomId&&peer.id!==neighborRoomId)continue;
  for(let i=0;i<peer.points.length;i++){const b=edge(peer,i),projected=projectedOpening(a,opening,b,tol,trust);if(!projected)continue;
   for(const [j,item] of peer.openings.entries())if(item.type===opening.type&&item.wall===b.index&&(opening.type==='passage'?intersect(projected,item,b):same(projected,item,b)))matches.push({peer,index:j,gap:match(a,b,tol,trust).gap,projected,line:b});
  }
 }
 if(!neighborRoomId&&new Set(matches.filter(m=>m.gap>.02).map(m=>m.peer.id)).size>1)throw Error('存在多个相邻空间，请明确选择要同步移除的空间');
 room.openings.splice(index,1);for(const entry of matches.sort((a,b)=>b.index-a.index)){
  const existing=entry.peer.openings[entry.index],original=span(entry.line,existing),cut=span(entry.line,entry.projected),remaining=[];
  if(opening.type!=='passage'){entry.peer.openings.splice(entry.index,1);continue;}
  // Remove the complete matched passage instead of leaving projection-noise
  // slivers; partial junction spans still follow the subtraction below.
  if(same(entry.projected,existing,entry.line)){entry.peer.openings.splice(entry.index,1);continue;}
  for(const [start,end] of [[original.start,Math.min(original.end,cut.start)],[Math.max(original.start,cut.end),original.end]]){
   if(end-start<=.003)continue;if(end-start<.3-EPS)throw Error('移除后剩余通道不足 0.3 米，请从另一侧调整');
   remaining.push({...existing,offset:(start+end)/2/entry.line.length,width:end-start});
  }
  entry.peer.openings.splice(entry.index,1,...remaining);
 }
 return G.validate(next);
}
// A pair is evidence of an explicitly stored opening on both facing edges.
// Never infer a doorway from proximity alone or join a window to the floor.
export function* pairedOpenings(layout,{includeTouching=false}={}){
 const rooms=layout?.rooms||[],trust=trustedPairs(layout);
 for(let r=0;r<rooms.length;r++)for(const [index,opening] of (rooms[r].openings||[]).entries()){
  if(!['passage','door','sliding','glazing'].includes(opening.type))continue;const a=edge(rooms[r],opening.wall);
  for(let s=r+1;s<rooms.length;s++)for(const [peerIndex,other] of (rooms[s].openings||[]).entries()){
   if(other.type!==opening.type)continue;const b=edge(rooms[s],other.wall),shared=match(a,b,.25,trust);
   if(!shared||!includeTouching&&shared.gap<=.02)continue;
   const projected=projectedOpening(a,opening,b,.25,trust);if(!projected||!same(projected,other,b))continue;
   yield {room:rooms[r],peer:rooms[s],index,peerIndex,opening,a,b,shared};
  }
 }
}
export function duplicatedOpeningCasingSources(layout){
 const duplicates=new Set();
 for(const pair of pairedOpenings(layout,{includeTouching:true}))if(pair.opening.casing&&pair.peer.openings[pair.peerIndex]?.casing)duplicates.add(pair.peer.id+'::'+pair.peerIndex);
 return duplicates;
}
export function duplicatedOpeningSources(layout){
 // An imported one-sided appearance must not produce two conflicting leaves.
 if(layout.rooms?.some(room=>room.openings?.some(o=>o.doorAppearance))){
  const plain={...layout,rooms:layout.rooms.map(room=>({...room,openings:(room.openings||[]).map(o=>{const next={...o};delete next.doorAppearance;return next;})}))};
  for(const pair of pairedOpenings(plain,{includeTouching:true})){
   const a=layout.rooms.find(r=>r.id===pair.room.id).openings[pair.index],b=layout.rooms.find(r=>r.id===pair.peer.id).openings[pair.peerIndex];
   if((a.doorAppearance?.color??'#a38a64').toLowerCase()!==(b.doorAppearance?.color??'#a38a64').toLowerCase()||(a.doorAppearance?.angle??0)!==(b.doorAppearance?.angle??0))throw Error('相邻空间木门外观不一致，请同步两侧门的颜色和示意角度');
  }
 }
 const duplicates=new Set();
 for(const pair of pairedOpenings(layout,{includeTouching:true}))if(pair.opening.type!=='passage'){
  const configured=pair.opening.type==='door'&&pair.opening.finish==='wood_uniform'&&pair.opening.doorAppearance;
  if(!configured&&pair.shared.gap<=.02)continue;
  const hideSource=configured&&pair.room.id>pair.peer.id;
  duplicates.add(hideSource?pair.room.id+'::'+pair.index:pair.peer.id+'::'+pair.peerIndex);
 }
 return duplicates;
}
export function passageBridges(layout){
 const bridges=[],seen=new Set();
 for(const {room,peer,opening,a,b,shared} of pairedOpenings(layout)){
  if(opening.type==='glazing')continue;
  const interval=span(a,opening),start=Math.max(interval.start,shared.start),end=Math.min(interval.end,shared.end),p0=point(a,start),p1=point(a,end);
  const q0=point(b,Math.max(0,Math.min(b.length,project(b,p0)))),q1=point(b,Math.max(0,Math.min(b.length,project(b,p1))));
  const key=[room.id,opening.wall,peer.id,b.index,start.toFixed(5),end.toFixed(5)].join(':');
  if(seen.has(key))continue;seen.add(key);bridges.push({roomId:room.id,points:[p0,p1,q1,q0]});
 }
 return bridges;
}

// Facing copies share one physical leaf and therefore one matching wall cut.
export function concealedOpeningHeights(layout){
 const heights=new Map();
 for(const room of layout.rooms||[])for(const [index,opening] of (room.openings||[]).entries())if(['door','sliding'].includes(opening.type)&&opening.finish==='concealed')heights.set(room.id+'::'+index,opening.height??Math.max(.2,room.height-.1));
 for(const {room,peer,index,peerIndex,opening} of pairedOpenings(layout,{includeTouching:true})){
  if(opening.finish!=='concealed')continue;
  const a=room.id+'::'+index,b=peer.id+'::'+peerIndex,height=Math.min(heights.get(a),heights.get(b));heights.set(a,height);heights.set(b,height);
 }return heights;
}

// Pick an existing architectural opening without introducing a draggable room target.
export function openingAtWorld(layout,roomId,wall,world){
 const room=layout?.rooms?.find(r=>r.id===roomId);if(!room||!Number.isInteger(wall)||!world)return null;
 const p=api().worldToLocal(room,world),a=room.points[wall],b=room.points[(wall+1)%room.points.length];if(!a||!b)return null;
 const dx=b.x-a.x,dz=b.z-a.z,L=Math.hypot(dx,dz),t=((p.x-a.x)*dx+(p.z-a.z)*dz)/L,gap=Math.abs((p.x-a.x)*dz-(p.z-a.z)*dx)/L;
 const sign=Math.sign(room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z},0)),inward=(-(p.x-a.x)*dz+(p.z-a.z)*dx)/L*sign;
 const index=(room.openings||[]).findIndex(o=>o.wall===wall&&(gap<=.25||o.faceFinish&&inward>=0&&gap<=.07+(o.faceFinish.offset??0))&&Math.abs(t-o.offset*L)<=o.width/2+.015&&(world.y??1)<=room.height+.1);
 return index>=0?index:null;
}

// Saved clear opening height, shared by wall cuts, leaves, frames and the editor.
export function doorOpeningHeight(room,opening){return opening.height??(opening.finish==='concealed'?Math.max(.2,room.height-.1):opening.type==='sliding'?Math.max(.2,room.height-.12):Math.min(2.15,room.height));}

// Face veneers are local to one room; physical paired-door parameters stay shared.
export function doorFaceSources(layout,room,opening){
 if(!layout?.rooms?.some(r=>r.openings?.some(o=>o.faceFinish)))return [];
 const ownIndex=room.openings.indexOf(opening),found=[{room,wall:opening.wall,openingHeight:doorOpeningHeight(room,opening),face:!!opening.faceFinish}];
 for(const p of pairedOpenings(layout,{includeTouching:true})){let peer,index;if(p.room.id===room.id&&p.index===ownIndex){peer=p.peer;index=p.peerIndex;}else if(p.peer.id===room.id&&p.peerIndex===ownIndex){peer=p.room;index=p.index;}if(peer&&!found.some(s=>s.room.id===peer.id)){const o=peer.openings[index];found.push({room:peer,wall:o.wall,openingHeight:doorOpeningHeight(peer,o),face:!!o.faceFinish});}}
 return found.some(s=>s.face)?found:[];
}
