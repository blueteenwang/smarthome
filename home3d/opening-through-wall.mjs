import * as LayoutModule from '../home-layout-model.js';
const G=()=>globalThis.HomeLayout||LayoutModule.default,EPS=1e-6;
export const SEGMENTED_OPENING_LIMITS=Object.freeze({minGap:.25,maxGap:.45,maxAngle:.22,minPassage:.3,maxExpansion:.1});
const dot=(a,b)=>a.x*b.x+a.z*b.z,sub=(a,b)=>({x:a.x-b.x,z:a.z-b.z});
const area=ps=>ps.reduce((s,p,i)=>{const q=ps[(i+1)%ps.length];return s+p.x*q.z-q.x*p.z},0)/2;
const hash=v=>{let n=14695981039346656037n;for(const c of JSON.stringify(v))n=BigInt.asUintN(64,(n^BigInt(c.charCodeAt(0)))*1099511628211n);return n.toString(36)};
const stamp=l=>hash(l.rooms.map(r=>[r.id,r.x,r.z,r.rotation,r.height,r.points,r.openings]).sort((a,b)=>a[0].localeCompare(b[0])));
const at=(e,t)=>({x:e.a.x+e.u.x*t,z:e.a.z+e.u.z*t});
function edges(room){const sign=Math.sign(area(room.points));return room.points.map((p,wall)=>{const a=G().localToWorld(room,p),b=G().localToWorld(room,room.points[(wall+1)%room.points.length]),length=Math.hypot(b.x-a.x,b.z-a.z),u={x:(b.x-a.x)/length,z:(b.z-a.z)/length};return{room,roomId:room.id,wall,a,b,length,u,n:{x:-u.z*sign,z:u.x*sign}}})}
const openingRange=(e,o)=>({start:o.offset*e.length-o.width/2,end:o.offset*e.length+o.width/2});
function clippedArea(polygon,clip){let out=polygon,sign=Math.sign(area(clip));if(!sign)return 0;for(let i=0;i<clip.length;i++){const a=clip[i],b=clip[(i+1)%clip.length],side=p=>sign*((b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x)),input=out;out=[];for(let j=0;j<input.length;j++){const p=input[j],q=input[(j+1)%input.length],sp=side(p),sq=side(q);if(sp>=-EPS)out.push(p);if((sp>EPS&&sq< -EPS)||(sp< -EPS&&sq>EPS)){const t=sp/(sp-sq);out.push({x:p.x+(q.x-p.x)*t,z:p.z+(q.z-p.z)*t})}}if(!out.length)return 0}return Math.abs(area(out))}
function projection(source,range,peer){
  const cosine=dot(source.u,peer.u),facing=dot(source.n,peer.n),cosLimit=Math.cos(SEGMENTED_OPENING_LIMITS.maxAngle);
  if(Math.abs(cosine)<cosLimit||facing> -cosLimit)return null;
  const s0=dot(sub(peer.a,source.a),source.u),s1=dot(sub(peer.b,source.a),source.u),start=Math.max(range.start,Math.min(s0,s1)),end=Math.min(range.end,Math.max(s0,s1));if(end-start<=EPS)return null;
  const p=t=>at(peer,(t-s0)/(s1-s0)*peer.length),out={x:-source.n.x,z:-source.n.z},gaps=[start,end].map(t=>dot(sub(p(t),at(source,t)),out));
  if(gaps.some(g=>g<SEGMENTED_OPENING_LIMITS.minGap-EPS||g>SEGMENTED_OPENING_LIMITS.maxGap+EPS))return null;
  const t0=(start-s0)/(s1-s0)*peer.length,t1=(end-s0)/(s1-s0)*peer.length;
  return{edge:peer,start,end,q0:p(start),q1:p(end),rawStart:Math.max(0,Math.min(t0,t1)),rawEnd:Math.min(peer.length,Math.max(t0,t1)),gapMin:Math.min(...gaps),gapMax:Math.max(...gaps)};
}
function coverage(segments,range){if(!segments.length)return{complete:false,reason:'missing-coverage'};const sorted=segments.slice().sort((a,b)=>a.start-b.start||a.end-b.end);let cursor=range.start;for(let i=0;i<sorted.length;i++){const s=sorted[i];if(s.start>cursor+.003)return{complete:false,reason:'missing-coverage'};if(i&&s.start<cursor-.003)return{complete:false,reason:'ambiguous-boundary'};if(i&&((Math.abs(s.edge.wall-sorted[i-1].edge.wall)!==1&&Math.abs(s.edge.wall-sorted[i-1].edge.wall)!==s.edge.room.points.length-1)||Math.hypot(s.q0.x-sorted[i-1].q1.x,s.q0.z-sorted[i-1].q1.z)>.005))return{complete:false,reason:'disconnected-boundary'};cursor=Math.max(cursor,s.end)}return{complete:cursor>=range.end-.003,reason:cursor>=range.end-.003?null:'missing-coverage',segments:sorted}}
function passageFor(segment){
  const e=segment.edge,rawWidth=segment.rawEnd-segment.rawStart;let start=segment.rawStart,end=segment.rawEnd;
  if(rawWidth<SEGMENTED_OPENING_LIMITS.minPassage){const width=SEGMENTED_OPENING_LIMITS.minPassage;if(e.length<width-EPS)return{error:'short-segment'};start=Math.max(0,Math.min(start-(width-rawWidth)/2,e.length-width));end=start+width;if(segment.rawStart-start>SEGMENTED_OPENING_LIMITS.maxExpansion+EPS||end-segment.rawEnd>SEGMENTED_OPENING_LIMITS.maxExpansion+EPS)return{error:'excessive-expansion'}}
  const floorTypes=new Set(['door','passage','sliding']);const existing=(e.room.openings||[]).filter(o=>o&&o.wall===e.wall&&[o.offset,o.width].every(Number.isFinite)&&o.width>0),covered=existing.find(o=>{const r=openingRange(e,o);return floorTypes.has(o.type)&&r.start<=segment.rawStart+EPS&&r.end>=segment.rawEnd-EPS});
  const opening={wall:e.wall,type:'passage',offset:(start+end)/2/e.length,width:Math.max(SEGMENTED_OPENING_LIMITS.minPassage,end-start)};
  const conflicts=existing.filter(o=>{const r=openingRange(e,o);return Math.min(r.end,end)-Math.max(r.start,start)>EPS});if(covered&&conflicts.every(o=>o===covered))return{opening,alreadyOpen:true,rawWidth,expansion:{start:0,end:0}};
  if(conflicts.length)return{error:'existing-opening'};
  return{opening,alreadyOpen:false,rawWidth,expansion:{start:Math.max(0,segment.rawStart-start),end:Math.max(0,end-segment.rawEnd)}};
}
function finalStrip(source,segment,projected){
  if(projected.error||projected.alreadyOpen)return{points:[at(source,segment.start),at(source,segment.end),segment.q1,segment.q0],bounded:true};
  const r=openingRange(segment.edge,projected.opening),q=[at(segment.edge,r.start),at(segment.edge,r.end)].map(p=>({p,t:dot(sub(p,source.a),source.u)})).sort((a,b)=>a.t-b.t),out={x:-source.n.x,z:-source.n.z},gaps=q.map(v=>dot(sub(v.p,at(source,v.t)),out));
  return{points:[at(source,q[0].t),at(source,q[1].t),q[1].p,q[0].p],bounded:q[0].t>=-EPS&&q[1].t<=source.length+EPS&&gaps.every(g=>g>=SEGMENTED_OPENING_LIMITS.minGap-EPS&&g<=SEGMENTED_OPENING_LIMITS.maxGap+EPS)};
}
function describe(source,index,peerRoomId,segments,allStamp,reason=null){const expansions=segments.filter(s=>s.expansion&&(s.expansion.start>EPS||s.expansion.end>EPS));const messages={'missing-coverage':'相邻墙边未覆盖完整门宽，不能跨段贯通','ambiguous-peer':'门外有多个相邻空间候选，请核对后再处理','ambiguous-boundary':'同一方向存在重叠墙边，不能确定门口通向哪里','disconnected-boundary':'候选墙边不连续，不能把不相连墙段强行贯通','intervening-room':'门口或扩宽区域经过现有空间，不能穿过房间开洞','short-segment':'折段不足0.3米，无法保留完整通道','excessive-expansion':'满足最小通道需扩宽超过10厘米，请手动核对门口','existing-opening':'候选门洞与已有门窗冲突，请分别核对'};const message=reason?messages[reason]||'门口几何无法安全贯通':expansions.length?'相邻折墙未贯通；预览将仅在原墙段内补足0.3米通道，每端最多扩10厘米':'相邻折墙尚未贯通，预览将保留原门并同步切开对侧墙';const walls=[{roomId:source.roomId,wall:source.wall},...segments.map(s=>({roomId:s.roomId,wall:s.wall}))].filter((v,i,a)=>a.findIndex(w=>w.roomId===v.roomId&&w.wall===v.wall)===i),roomIds=[...new Set(walls.map(w=>w.roomId))];return{id:'seg:'+hash([allStamp,source.roomId,index,peerRoomId,segments,reason]),kind:'segmented-peer-opening',repairable:!reason,source:{roomId:source.roomId,openingIndex:index},peerRoomId,walls,roomIds,message,title:message,reason:reason||'segmented-peer-opening',segments,geometryStamp:allStamp}}
function geometryLayout(input){
  if(!Array.isArray(input?.rooms))return null;const rooms=[];
  for(const value of input.rooms){
    if(!value||typeof value.id!=='string'||!Array.isArray(value.points)||value.points.length<3||value.points.some(p=>!Number.isFinite(p?.x)||!Number.isFinite(p?.z))||Math.abs(area(value.points))<EPS)return null;
    const room={...value,x:value.x??0,z:value.z??0,rotation:value.rotation??0,openings:Array.isArray(value.openings)?value.openings:[]};
    if(![room.x,room.z,room.rotation].every(Number.isFinite)||room.points.some((p,i)=>Math.hypot(p.x-room.points[(i+1)%room.points.length].x,p.z-room.points[(i+1)%room.points.length].z)<EPS))return null;rooms.push(room);
  }
  return{rooms};
}
/** Bounded, geometry-only candidates. Nothing here mutates rooms or infers a
 * doorway from a nearby wall alone: a stored interior door is always required. */
export function analyzeSegmentedOpenings(input){
  const layout=geometryLayout(input);if(!layout)return[];const all=layout.rooms.flatMap(edges),issues=[],allStamp=stamp(layout);
  for(const sourceRoom of layout.rooms)for(const[index,door]of sourceRoom.openings.entries()){
    if(!door||door.type!=='door'||door.finish==='bronze_entry'||!Number.isInteger(door.wall)||!sourceRoom.points[door.wall]||![door.offset,door.width].every(Number.isFinite)||door.offset<0||door.offset>1||door.width<=0)continue;const source=all.find(e=>e.roomId===sourceRoom.id&&e.wall===door.wall),range=openingRange(source,door),groups=[];
    for(const peer of layout.rooms){if(peer.id===sourceRoom.id)continue;const segments=all.filter(e=>e.roomId===peer.id).map(e=>projection(source,range,e)).filter(Boolean);if(segments.length)groups.push({peer,segments,coverage:coverage(segments,range)})}
    if(!groups.length)continue;const complete=groups.filter(g=>g.coverage.complete),selected=complete.length===1?complete[0]:groups.length===1?groups[0]:null;
    if(!selected){const segments=groups.flatMap(g=>g.segments.map(s=>({roomId:g.peer.id,wall:s.edge.wall,gapMin:s.gapMin,gapMax:s.gapMax})));issues.push(describe(source,index,null,segments,allStamp,'ambiguous-peer'));continue}
    const rawSegments=selected.coverage.segments||selected.segments.slice().sort((a,b)=>a.start-b.start);if(rawSegments.every(s=>s.gapMax<=SEGMENTED_OPENING_LIMITS.minGap+EPS))continue;
    let reason=selected.coverage.reason,segments=[];
    for(const s of rawSegments){const p=passageFor(s);if(p.error&&!reason)reason=p.error;segments.push({roomId:selected.peer.id,wall:s.edge.wall,...(p.error?{error:p.error}:{opening:p.opening,rawWidth:p.rawWidth,expansion:p.expansion,alreadyOpen:p.alreadyOpen}),gapMin:s.gapMin,gapMax:s.gapMax});const strip=finalStrip(source,s,p);if(!strip.bounded&&!reason)reason='excessive-expansion';if(layout.rooms.some(r=>clippedArea(r.points.map(p=>G().localToWorld(r,p)),strip.points)>1e-5))reason='intervening-room';}
    if(!reason&&segments.every(s=>s.alreadyOpen))continue;
    issues.push(describe(source,index,selected.peer.id,segments,allStamp,reason));
  }
  // Two requested source doors must never silently compete for a new hole.
  for(let i=0;i<issues.length;i++)for(let j=i+1;j<issues.length;j++){const a=issues[i],b=issues[j];if(!a.repairable||!b.repairable||a.peerRoomId!==b.peerRoomId)continue;for(const x of a.segments)for(const y of b.segments){if(x.wall!==y.wall||x.alreadyOpen||y.alreadyOpen)continue;const edge=all.find(e=>e.roomId===x.roomId&&e.wall===x.wall),rx=openingRange(edge,x.opening),ry=openingRange(edge,y.opening);if(Math.min(rx.end,ry.end)-Math.max(rx.start,ry.start)>EPS){for(const item of[a,b]){item.repairable=false;item.reason='existing-opening';item.message=item.title='多个门的跨墙投影冲突，请分别核对';}}}}
  return issues;
}
/** An explicit review action. A stale geometry/opening stamp cannot be replayed;
 * the saved source door, room poses and all objects remain unchanged. */
export function repairSegmentedOpenings(layout,issueIds){
  if(!Array.isArray(issueIds)||issueIds.length>256||new Set(issueIds).size!==issueIds.length||issueIds.some(id=>typeof id!=='string'||!id.startsWith('seg:')))throw Error('请选择有效的跨墙修复项');
  const issues=analyzeSegmentedOpenings(layout),selected=issueIds.map(id=>issues.find(i=>i.id===id));if(selected.some(i=>!i||!i.repairable))throw Error('门口或相邻墙已变化，或不能安全贯通，请重新检查');const next=G().validate(layout),changes=[];
  for(const issue of selected){const peer=next.rooms.find(r=>r.id===issue.peerRoomId);if(!peer)throw Error('相邻空间已变化，请重新检查');for(const segment of issue.segments){if(segment.alreadyOpen)continue;const opening={...segment.opening},edge=edges(peer).find(e=>e.wall===opening.wall),range=openingRange(edge,opening);if(peer.openings.some(o=>{if(o.wall!==opening.wall)return false;const r=openingRange(edge,o);return Math.min(r.end,range.end)-Math.max(r.start,range.start)>EPS}))throw Error('修复项与现有门窗冲突，请重新检查');peer.openings.push(opening);changes.push({roomId:peer.id,wall:opening.wall,opening,source:issue.source,expansion:{...segment.expansion}})}}
  return{layout:G().validate(next),appliedIds:[...issueIds],changes};
}
