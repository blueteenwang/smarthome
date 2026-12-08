import {windowOpeningMetrics} from './window-opening-metrics.mjs';
import {bayWindowMetrics} from './bay-window.mjs';
import {duplicatedOpeningSources,concealedOpeningHeights,doorOpeningHeight} from './opening-model.mjs';

export const slidingOpeningHeight = height => Math.max(.2, height - .12);
// Read-only projection of the canonical metre layout into Owlnest PlanDoc v2.
// It never migrates, writes, normalizes or removes the saved source layout.
const EPS = 1e-6;
const color = (value, fallback) => /^#[a-f\d]{6}$/i.test(value || '') ? value : fallback;
const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const area = points => points.reduce((sum,p,i)=>{
  const q=points[(i+1)%points.length]; return sum+p.x*q.y-q.x*p.y;
},0)/2;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const key = point => `${Math.round(point.x/EPS)},${Math.round(point.y/EPS)}`;
function onSegment(point,a,b) {
  const length=distance(a,b);
  return Math.abs(cross(a,b,point)) <= EPS*length &&
    (point.x-a.x)*(point.x-b.x)+(point.y-a.y)*(point.y-b.y) <= EPS*length;
}
function inside(point,polygon) {
  if(polygon.some((p,i)=>onSegment(point,p,polygon[(i+1)%polygon.length]))) return false;
  let result=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const a=polygon[i],b=polygon[j];
    if((a.y>point.y)!==(b.y>point.y) && point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x) result=!result;
  }
  return result;
}
function seed(polygon) {
  // Scan between vertex heights, rather than using a centroid outside an L room.
  const ys=[...new Set(polygon.map(p=>p.y))].sort((a,b)=>a-b);
  let best=null,span=0;
  for(let i=0;i<ys.length-1;i++) {
    const y=(ys[i]+ys[i+1])/2,xs=[];
    for(let j=0;j<polygon.length;j++) {
      const a=polygon[j],b=polygon[(j+1)%polygon.length];
      if((a.y>y)!==(b.y>y)) xs.push(a.x+(b.x-a.x)*(y-a.y)/(b.y-a.y));
    }
    xs.sort((a,b)=>a-b);
    for(let j=0;j+1<xs.length;j+=2) if(xs[j+1]-xs[j]>span) {
      span=xs[j+1]-xs[j];best={x:(xs[j]+xs[j+1])/2,y};
    }
  }
  if(!best || !inside(best,polygon)) throw Error('Cannot project room interior');
  return best;
}
function transformed(room) {
  if(!room || typeof room.id!=='string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(room.id) ||
      ![room.x,room.z,room.rotation,room.height].every(finite) ||
      Math.abs(room.x)>80 || Math.abs(room.z)>80 || Math.abs(room.rotation)>180 || room.height<1 || room.height>6 ||
      !Array.isArray(room.points) || room.points.length<3 || room.points.length>32 ||
      (room.openings!==undefined && (!Array.isArray(room.openings) || room.openings.length>24))) throw Error('Invalid room projection');
  const angle=room.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const polygon=room.points.map(point=>{
    if(!point || !finite(point.x) || !finite(point.z) || Math.abs(point.x)>80 || Math.abs(point.z)>80) throw Error('Invalid room coordinates');
    return {x:room.x+point.x*c-point.z*s,y:room.z+point.x*s+point.z*c};
  });
  if(Math.abs(area(polygon))<.25 || Math.abs(area(polygon))>2500) throw Error('Invalid room area');
  for(let i=0;i<polygon.length;i++) {
    const a=polygon[i],b=polygon[(i+1)%polygon.length];
    if(distance(a,b)<.15-EPS) throw Error('Invalid room edge');
    for(let j=i+1;j<polygon.length;j++) {
      if(j===i+1 || (i===0 && j===polygon.length-1)) continue;
      const c=polygon[j],d=polygon[(j+1)%polygon.length];
      if(cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0 ||
          onSegment(a,c,d)||onSegment(b,c,d)||onSegment(c,a,b)||onSegment(d,a,b)) throw Error('Invalid self-intersecting room');
    }
  }
  return polygon;
}
function finish(room,warnings,roomKind) {
  const kind=roomKind?.(room) || room.decor?.kind,selection=room.decor?.floor || 'auto';
  if(!['auto','oak','walnut','stone','tile','plain'].includes(selection)) warnings.push({code:'unsupported-floor',roomId:room.id});
  const stone=selection==='stone'||selection==='tile'||(selection==='auto'&&['kitchen','bath','balcony'].includes(kind));
  return {floorMaterial:selection==='plain'?'plain':stone?'tiles':'wood',floor:color(room.decor?.floorColor,selection==='plain'?'#c9c3b8':stone?'#cfcbc3':selection==='walnut'?'#79604a':'#c9b08a'),wall:color(room.decor?.wallColor,'#e5e1d6')};
}
function projection(a,b,p) {
  const dx=b.x-a.x,dy=b.y-a.y;
  return ((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy);
}

export function toOwlnestPlan(layout,{cutawayHeight,roomKind=globalThis.HomeLayout?.roomPurpose}={}) {
  if(!layout || !Array.isArray(layout.rooms) || layout.rooms.length>60 ||
      (cutawayHeight!==undefined && (!finite(cutawayHeight)||cutawayHeight<0||cutawayHeight>6))) throw Error('Invalid layout projection');
  const warnings=[],roomIds=new Map(),wallSources=new Map(),openingSources=new Map();
  const rooms=layout.rooms.map(room=>({room,polygon:transformed(room)}));
  if(new Set(rooms.map(({room})=>room.id)).size!==rooms.length) throw Error('Duplicate room projection');
  const plan={version:2,wallHeight:2.7,wallThickness:.11,nodes:[],walls:[],rooms:[],openings:[],items:[],origin:{x:0,y:0},plinth:false};
  const segments=[];
  for(const {room,polygon} of rooms) {
    roomIds.set(room.id,room.id);
    plan.rooms.push({id:room.id,name:typeof room.name==='string'?room.name.slice(0,60):'',seed:seed(polygon),...finish(room,warnings,roomKind)});
    polygon.forEach((a,wall)=>segments.push({room,wall,a,b:polygon[(wall+1)%polygon.length],parts:[]}));
  }
  // A wall graph cannot represent overlapping room polygons as independent rooms.
  // Mark these layouts for the caller's existing-renderer fallback, never merge them silently.
  for(let i=0;i<rooms.length;i++) for(let j=i+1;j<rooms.length;j++) {
    const a=rooms[i],b=rooms[j];
    const crossing=a.polygon.some((p,k)=>b.polygon.some((r,l)=>{
      const q=a.polygon[(k+1)%a.polygon.length],s=b.polygon[(l+1)%b.polygon.length];
      return cross(p,q,r)*cross(p,q,s)<-EPS*EPS && cross(r,s,p)*cross(r,s,q)<-EPS*EPS;
    }));
    if(crossing||a.polygon.some(p=>inside(p,b.polygon))||b.polygon.some(p=>inside(p,a.polygon))||
        inside(plan.rooms[i].seed,b.polygon)||inside(plan.rooms[j].seed,a.polygon))
      warnings.push({code:'overlapping-rooms',roomId:a.room.id,otherRoomId:b.room.id,blocking:true});
  }
  const nodes=new Map(),walls=new Map(),allPoints=segments.map(segment=>segment.a);
  const nodeFor=point=>{
    const id=key(point); let node=nodes.get(id);
    if(!node){node={id:'node_'+nodes.size,x:point.x,y:point.y};nodes.set(id,node);plan.nodes.push(node);}
    return node;
  };
  for(const segment of segments) {
    const points=[segment.a,segment.b,...allPoints.filter(point=>onSegment(point,segment.a,segment.b))]
      .map(point=>({point,t:Math.max(0,Math.min(1,projection(segment.a,segment.b,point)))})).sort((a,b)=>a.t-b.t);
    const distinct=points.filter((item,i)=>!i||distance(item.point,points[i-1].point)>EPS);
    for(let i=0;i<distinct.length-1;i++) {
      const a=nodeFor(distinct[i].point),b=nodeFor(distinct[i+1].point),id=[a.id,b.id].sort().join('|');
      let wall=walls.get(id);
      const height=cutawayHeight===undefined?segment.room.height:Math.min(segment.room.height,cutawayHeight);
      if(!wall) {
        wall={id:'wall_'+walls.size,a:a.id,b:b.id,height};walls.set(id,wall);plan.walls.push(wall);wallSources.set(wall.id,[]);
      } else wall.height=Math.max(wall.height,height);
      const reversed=wall.a!==a.id;
      const part={wall,start:distinct[i].t,end:distinct[i+1].t,reversed};segment.parts.push(part);
      wallSources.get(wall.id).push({roomId:segment.room.id,wall:segment.wall,reversed,start:part.start,end:part.end});
    }
  }
  const concealedHeights=concealedOpeningHeights(layout);
  const bySource=new Map(segments.map(segment=>[`${segment.room.id}::${segment.wall}`,segment]));
  for(const {room} of rooms) for(const [index,opening] of (room.openings||[]).entries()) {
    if(!opening || !Number.isInteger(opening.wall) || !finite(opening.offset) || !finite(opening.width) || opening.offset<0||opening.offset>1||opening.width<.3||opening.type!=='passage'&&opening.width>(opening.type==='glazing'?40:4)) throw Error('Invalid opening projection');
    if(opening.finish!==undefined&&!(opening.finish==='concealed'&&['door','sliding'].includes(opening.type)||['bronze_entry','wood_uniform'].includes(opening.finish)&&opening.type==='door'))throw Error('Invalid door finish');
    if(opening.edgeMargin!==undefined&&(!['door','sliding'].includes(opening.type)||!finite(opening.edgeMargin)||opening.edgeMargin<0||opening.edgeMargin>.3))throw Error('Invalid door edge margin');
    if(opening.height!==undefined&&(!['door','sliding','window'].includes(opening.type)||!finite(opening.height)||opening.height<(opening.type==='window'?.2:.3)||opening.height>room.height))throw Error('Invalid opening height');
    if(opening.sill!==undefined&&(opening.type!=='window'||!finite(opening.sill)||opening.sill<0||opening.sill>room.height-.2))throw Error('Invalid window sill');
    if(opening.type==='window'){const metrics=windowOpeningMetrics(room,opening);if(metrics.top>room.height+EPS||metrics.top-metrics.bottom<.2-EPS)throw Error('Invalid window height');}
    if(opening.faceFinish!==undefined){const f=opening.faceFinish;if(opening.type!=='door'||opening.finish!=='wood_uniform'||!f||typeof f!=='object'||Array.isArray(f)||Object.keys(f).some(k=>!['style','color','offset','span'].includes(k))||f.style!=='concealed'||f.color!==undefined&&(typeof f.color!=='string'||!/^#[a-f0-9]{6}$/i.test(f.color))||f.offset!==undefined&&(!finite(f.offset)||f.offset<0||f.offset>.3)||(opening.doorAppearance?.angle??0)!==0)throw Error('Invalid room-facing door finish');}
    if(opening.doorAppearance!==undefined){const d=opening.doorAppearance;if(opening.type!=='door'||opening.finish!=='wood_uniform'||!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).some(k=>!['color','angle'].includes(k))||!Object.keys(d).length||d.color!==undefined&&(typeof d.color!=='string'||!/^#[a-f0-9]{6}$/i.test(d.color))||d.angle!==undefined&&(typeof d.angle!=='number'||!Number.isFinite(d.angle)||Math.abs(d.angle)>110))throw Error('Invalid wood door appearance');}
    const source=bySource.get(`${room.id}::${opening.wall}`);
    if(!source) throw Error('Invalid opening wall');
    if(!['door','window','passage','sliding','glazing'].includes(opening.type)) {warnings.push({code:'unsupported-opening',roomId:room.id,index,blocking:true});continue;}
    const length=distance(source.a,source.b);if(opening.faceFinish?.span!==undefined){const v=opening.faceFinish.span;if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==2||Object.keys(v).some(k=>!['start','end'].includes(k))||!finite(v.start)||!finite(v.end)||v.start<0||v.end>length||v.start>=v.end||v.start>opening.offset*length-opening.width/2+1e-7||v.end<opening.offset*length+opening.width/2-1e-7)throw Error('Invalid room-facing finish span');}const u0=opening.offset-opening.width/2/length,u1=opening.offset+opening.width/2/length;
    if(u0<-EPS||u1>1+EPS) throw Error('Opening outside wall');
    const parts=opening.type==='passage'?source.parts.filter(part=>Math.min(u1,part.end)-Math.max(u0,part.start)>EPS):source.parts.filter(part=>u0>=part.start-EPS&&u1<=part.end+EPS);
    if(!parts.length){warnings.push({code:'opening-crosses-junction',roomId:room.id,index,blocking:true});continue;}
    for(const part of parts){
      const start=opening.type==='passage'?Math.max(u0,part.start):u0,end=opening.type==='passage'?Math.min(u1,part.end):u1;
      const local=((start+end)/2-part.start)*length,partLength=(part.end-part.start)*length,width=(end-start)*length;
      const offset=part.reversed?partLength-local:local;
      const kind=opening.type==='sliding'?'slider':opening.type==='glazing'?'window':opening.type;
      const bay=opening.bay?bayWindowMetrics(room,opening):null;
      const fixedGlazing=opening.type==='glazing'||!!bay;
      const windowMetrics=opening.type==='window'?windowOpeningMetrics(room,opening):null;
      const projectedSill=bay?bay.sill:windowMetrics?windowMetrics.bottom:0;
      const projectedHeight=bay?bay.height:windowMetrics?(opening.height??(opening.sill===undefined&&room.height>=2.05?1.25:windowMetrics.top-windowMetrics.bottom)):opening.height!==undefined?doorOpeningHeight(room,opening):opening.finish==='concealed'?concealedHeights.get(room.id+'::'+index):fixedGlazing?Math.max(.2,room.height-.1):opening.type==='passage'?part.wall.height:opening.type==='sliding'?slidingOpeningHeight(room.height):Math.min(2.15,room.height);
      const repeated=plan.openings.find(item=>item.wall===part.wall.id&&Math.abs(item.offset-offset)<EPS&&Math.abs(item.width-width)<EPS&&item.kind===kind&&item.finish===opening.finish&&item.height===projectedHeight&&item.sill===projectedSill&&(item.doorAppearance?.color??'#a38a64').toLowerCase()===(opening.doorAppearance?.color??'#a38a64').toLowerCase()&&(item.doorAppearance?.angle??0)===(opening.doorAppearance?.angle??0)&&!!item.fixedGlazing===fixedGlazing&&JSON.stringify(item.bay||null)===JSON.stringify(opening.bay||null));
      if(repeated){openingSources.get(repeated.id).push({roomId:room.id,index});continue;}
      if(plan.openings.some(item=>item.wall===part.wall.id&&Math.abs(item.offset-offset)<(item.width+width)/2-EPS)) warnings.push({code:'conflicting-shared-opening',roomId:room.id,index,blocking:true});
      const id='opening_'+plan.openings.length;
      // A passage removes the complete selected wall interval, including its header.
      // Conventional doors/windows retain their heights; fixed glazing reaches the floor.
      plan.openings.push({id,kind,...(opening.finish!==undefined?{finish:opening.finish}:{}),...(opening.doorAppearance?{doorAppearance:{...opening.doorAppearance},woodDoorReversed:(()=>{const a=plan.nodes.find(n=>n.id===part.wall.a),b=plan.nodes.find(n=>n.id===part.wall.b);return a.x>b.x+1e-8||Math.abs(a.x-b.x)<=1e-8&&a.y>b.y;})()}:{}),...(opening.finish==='bronze_entry'?{interiorSide:Math.sign(area(room.points.map(p=>({x:p.x,y:p.z}))))*(part.reversed?-1:1)}:{}),...(opening.type==='sliding'&&[2,4].includes(opening.panels)?{panels:opening.panels}:{}),...(fixedGlazing?{fixedGlazing:true}:{}),...(bay?{bay:{...opening.bay}}:{}),wall:part.wall.id,offset,width,height:projectedHeight,sill:projectedSill,hinge:part.reversed?'end':'start',swing:part.reversed?'back':'front'});
      openingSources.set(id,[{roomId:room.id,index}]);
    }
  }
  const duplicates=duplicatedOpeningSources(layout);
  for(const opening of plan.openings){const sources=openingSources.get(opening.id)||[];if(sources.length&&sources.every(source=>duplicates.has(source.roomId+'::'+source.index)))opening.renderHidden=true;}
  return {plan,roomIds,wallSources,openingSources,warnings,supported:!warnings.some(item=>item.blocking)};
}
