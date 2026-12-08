import {contourOverlap,overlapsContours} from './plan-recognition.mjs';
const points=candidate=>candidate.polygon.map(([x,z])=>({x,z}));
function validateCandidates(input){
 if(!Array.isArray(input)||input.length>40)throw Error('候选轮廓数量无效');
 for(const candidate of input)if(!Array.isArray(candidate?.polygon)||candidate.polygon.length<3||candidate.polygon.length>32||candidate.polygon.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>1000)))throw Error('候选轮廓坐标无效');
}
function raster(polygon,width,height){
 const vertices=polygon.map(([x,z])=>({x:x*width/1000,z:z*height/1000})),mask=new Uint8Array(width*height);
 const top=Math.max(0,Math.floor(Math.min(...vertices.map(p=>p.z)))),bottom=Math.min(height,Math.ceil(Math.max(...vertices.map(p=>p.z))));
 for(let y=top;y<bottom;y++){
  const z=y+.5,crossings=[];
  for(let i=0;i<vertices.length;i++){const a=vertices[i],b=vertices[(i+1)%vertices.length];if((a.z>z)!==(b.z>z))crossings.push(a.x+(b.x-a.x)*(z-a.z)/(b.z-a.z));}
  crossings.sort((a,b)=>a-b);
  for(let i=0;i+1<crossings.length;i+=2){const start=Math.max(0,Math.ceil(crossings[i]-.5)),end=Math.min(width,Math.ceil(crossings[i+1]-.5));if(end>start)mask.fill(1,y*width+start,y*width+end);}
 }
 return mask;
}
function dilate(mask,width,height){
 const result=new Uint8Array(mask.length);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(mask[y*width+x])for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)if(x+dx>=0&&x+dx<width&&y+dy>=0&&y+dy<height)result[(y+dy)*width+x+dx]=1;
 return result;
}
function trace(mask,width,height){
 const size=mask.length,labels=new Int32Array(size),queue=new Int32Array(size),zeros=new Uint8Array(size);let count=0,seed=-1;
 for(let p=0;p<size;p++)if(mask[p]){seed=p;break;}
 if(seed<0)return null;
 const adjacent=p=>{const x=p%width,y=Math.floor(p/width);return [x?p-1:-1,x<width-1?p+1:-1,y?p-width:-1,y<height-1?p+width:-1];};
 queue[0]=seed;labels[seed]=1;let tail=1;
 while(count<tail)for(const n of adjacent(queue[count++]))if(n>=0&&mask[n]&&!labels[n]){labels[n]=1;queue[tail++]=n;}
 for(let p=0;p<size;p++)if(mask[p]&&!labels[p])return null;
 const indices=queue.slice(0,tail);
 // A hole cannot be represented by the canonical single simple polygon.
 // Never silently fill it when extracting the largest outside loop.
 let head=0;tail=0;
 const outside=p=>{if(!mask[p]&&!zeros[p]){zeros[p]=1;queue[tail++]=p;}};
 for(let x=0;x<width;x++){outside(x);outside((height-1)*width+x);}for(let y=0;y<height;y++){outside(y*width);outside(y*width+width-1);}
 while(head<tail)for(const n of adjacent(queue[head++]))if(n>=0&&!mask[n]&&!zeros[n]){zeros[n]=1;queue[tail++]=n;}
 for(let p=0;p<size;p++)if(!mask[p]&&!zeros[p])return null;
 const edges=new Map(),stride=width+1;
 const edge=(x,z,nx,nz)=>{const from=z*stride+x;if(edges.has(from)||edges.size>=8192)return false;edges.set(from,nz*stride+nx);return true;};
 for(const p of indices){const x=p%width,z=Math.floor(p/width);
  if((!z||!mask[p-width])&&!edge(x,z,x+1,z))return null;
  if((x===width-1||!mask[p+1])&&!edge(x+1,z,x+1,z+1))return null;
  if((z===height-1||!mask[p+width])&&!edge(x+1,z+1,x,z+1))return null;
  if((!x||!mask[p-1])&&!edge(x,z+1,x,z))return null;
 }
 const start=edges.keys().next().value,loop=[];let current=start;
 do{loop.push({x:current%stride,z:Math.floor(current/stride)});const next=edges.get(current);if(next===undefined)return null;edges.delete(current);current=next;}while(current!==start&&loop.length<=size*4);
 if(current!==start||edges.size)return null;
 return loop.filter((p,i)=>{const a=loop[(i+loop.length-1)%loop.length],b=loop[(i+1)%loop.length];return (p.x-a.x)*(b.z-p.z)!==(p.z-a.z)*(b.x-p.x);});
}
function compactOutline(input,allowed,width,height){
 if(input.length>128)return null;
 const polygon=input.map(point=>({...point}));
 const turn=(a,b,c)=>(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
 const onSegment=(p,a,b)=>Math.abs(turn(a,b,p))<1e-8&&p.x>=Math.min(a.x,b.x)&&p.x<=Math.max(a.x,b.x)&&p.z>=Math.min(a.z,b.z)&&p.z<=Math.max(a.z,b.z);
 const intersects=(a,b,c,d)=>{const first=turn(a,b,c),second=turn(a,b,d),third=turn(c,d,a),fourth=turn(c,d,b);return first*second<0&&third*fourth<0||onSegment(c,a,b)||onSegment(d,a,b)||onSegment(a,c,d)||onSegment(b,c,d);};
 const inside=(p,shape)=>{let yes=false;for(let i=0,j=shape.length-1;i<shape.length;j=i++){const a=shape[i],b=shape[j];if((a.z>p.z)!==(b.z>p.z)&&p.x<(b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x)yes=!yes;}return yes;};
 while(polygon.length>32){
  const proposals=polygon.map((point,i)=>{const a=polygon[(i+polygon.length-1)%polygon.length],b=polygon[(i+1)%polygon.length],length=Math.hypot(b.x-a.x,b.z-a.z),distance=length?Math.abs(turn(a,b,point))/length:Infinity;return {i,a,b,point,distance,area:Math.abs(turn(a,point,b))};}).filter(item=>item.distance<=1.05).sort((a,b)=>a.area-b.area);
  let removed=false;
  for(const {i,a,b,point} of proposals){
   if(polygon.some((c,k)=>{const d=polygon[(k+1)%polygon.length];return c!==a&&c!==b&&d!==a&&d!==b&&c!==point&&d!==point&&intersects(a,b,c,d);}))continue;
   const trial=polygon.filter((_,k)=>k!==i);let safe=true;
   const left=Math.max(0,Math.floor(Math.min(a.x,b.x,point.x))),right=Math.min(width,Math.ceil(Math.max(a.x,b.x,point.x))),top=Math.max(0,Math.floor(Math.min(a.z,b.z,point.z))),bottom=Math.min(height,Math.ceil(Math.max(a.z,b.z,point.z)));
   for(let z=top;z<bottom&&safe;z++)for(let x=left;x<right;x++){const p=z*width+x,inTrial=inside({x:x+.5,z:z+.5},trial);if(inTrial&&!allowed[p]){safe=false;break;}}
   if(!safe)continue;polygon.splice(i,1);removed=true;break;
  }
  if(!removed)return null;
 }
 return polygon;
}
// Subtraction is only image-space evidence. It does not prove wall semantics,
// infer a new physical room, or authorize any household layout/device write.
export function protectedPlanExpansions({baseline,auxiliary,width,height}){
 validateCandidates(baseline);validateCandidates(auxiliary);
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>1536||height>1536)throw Error('候选证据图片尺寸无效');
 const size=width*height,candidates=[],diagnostics={examined:0,rejectedTarget:0,rejectedTopology:0,rejectedEnvelope:0,rejectedOverlap:0,rejectedBudget:0,rejected:[],sources:[]};
 // Account for retained masks, a per-target protection cache, flood labels /
 // queue, temporary masks and contour round trips before allocating rasters.
 const estimatedMaskBytes=size*(baseline.length*2+22);
 if(estimatedMaskBytes>64*1024*1024){diagnostics.rejectedBudget=1;diagnostics.estimatedMaskBytes=estimatedMaskBytes;return {candidates,diagnostics};}
 if(!baseline.length||!auxiliary.length)return {candidates,diagnostics};
 const basePoints=baseline.map(points),baseMasks=baseline.map(candidate=>raster(candidate.polygon,width,height)),counts=new Uint8Array(size),protectionCache=new Map();
 for(const mask of baseMasks)for(let p=0;p<size;p++)counts[p]+=mask[p];
 for(const aux of auxiliary){
  const scores=basePoints.map(base=>contourOverlap(points(aux),base)),eligible=scores.map((score,j)=>score?.local>=.45&&score.semantic>=.92?j:-1).filter(j=>j>=0);
  eligible.sort((a,b)=>scores[b].local-scores[a].local);
  if(!eligible.length||eligible.length>1&&Math.abs(scores[eligible[0]].local-scores[eligible[1]].local)<1e-7){diagnostics.rejectedTarget++;continue;}
  const target=eligible[0],auxMask=raster(aux.polygon,width,height);diagnostics.examined++;
  if(!protectionCache.has(target)){
   const other=new Uint8Array(size);for(let p=0;p<size;p++)other[p]=Number(counts[p]>baseMasks[target][p]);
   protectionCache.set(target,dilate(other,width,height));
  }
  const protectedMask=protectionCache.get(target),union=new Uint8Array(size),allowed=new Uint8Array(size);let added=0;
  for(let p=0;p<size;p++){allowed[p]=Number(auxMask[p]||baseMasks[target][p]);union[p]=Number(baseMasks[target][p]||auxMask[p]&&!protectedMask[p]);if(union[p]&&!baseMasks[target][p])added++;}
  if(!added)continue;
  const boundary=trace(union,width,height),traced=boundary?compactOutline(boundary,allowed,width,height):null;
  if(!traced||traced.length<3||traced.length>32){diagnostics.rejectedTopology++;diagnostics.rejected.push({sourceId:aux.id,targetId:baseline[target].id,reason:'topology',vertices:boundary?.length??0});continue;}
  const polygon=traced.map(p=>[p.x/width*1000,p.z/height*1000]),roundTrip=raster(polygon,width,height);
  if(roundTrip.some((on,p)=>on&&!allowed[p])){diagnostics.rejectedEnvelope++;diagnostics.rejected.push({sourceId:aux.id,targetId:baseline[target].id,reason:'envelope',pixels:roundTrip.reduce((sum,on,p)=>sum+(on&&!allowed[p]?1:0),0)});continue;}
  if(basePoints.some((base,j)=>j!==target&&overlapsContours(points({polygon}),base))){diagnostics.rejectedOverlap++;continue;}
  const retainedPixels=roundTrip.reduce((sum,on,p)=>sum+(on&&baseMasks[target][p]?1:0),0),baselinePixels=baseMasks[target].reduce((sum,on)=>sum+on,0);
  if(retainedPixels<baselinePixels*.995){diagnostics.rejectedEnvelope++;continue;}
  const id='protected-'+(candidates.length+1);candidates.push({id,polygon});diagnostics.sources.push({id,sourceId:aux.id,targetId:baseline[target].id,addedPixels:added,baselineRetention:retainedPixels/baselinePixels});
 }
 return {candidates,diagnostics};
}

// The canonical metre schema may remove sub-17 cm raster steps afterwards.
// Recheck that path too: its numerical boundary drift is bounded to three
// sample pixels, never permission to occupy another established room.
export function validateProtectedExpansion({baseline,auxiliary,candidate,targetId,sourceId,width,height}){
 validateCandidates(baseline);validateCandidates(auxiliary);validateCandidates([candidate]);
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>1536||height>1536)throw Error('候选证据图片尺寸无效');
 const target=baseline.find(row=>row.id===targetId),source=auxiliary.find(row=>row.id===sourceId);
 if(!target||!source)return {safe:false,reason:'missing-source'};
 if(baseline.some(row=>row!==target&&overlapsContours(points(row),points(candidate))))return {safe:false,reason:'protected-room-overlap'};
 const targetMask=raster(target.polygon,width,height),sourceMask=raster(source.polygon,width,height),resultMask=raster(candidate.polygon,width,height),boundaries=[target,source].map(row=>row.polygon.map(([x,z])=>({x:x/1000*width,z:z/1000*height})));
 const distance=p=>Math.min(...boundaries.flatMap(polygon=>polygon.map((a,i)=>{const b=polygon[(i+1)%polygon.length],dx=b.x-a.x,dz=b.z-a.z,den=dx*dx+dz*dz,t=den?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/den)):0;return Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz);}))); 
 let targetPixels=0,retained=0,sourceDriftPixels=0,maxSourceDriftPixels=0;
 for(let p=0;p<resultMask.length;p++){
  if(targetMask[p]){targetPixels++;if(resultMask[p])retained++;}
  if(!resultMask[p]||targetMask[p]||sourceMask[p])continue;
  sourceDriftPixels++;maxSourceDriftPixels=Math.max(maxSourceDriftPixels,distance({x:p%width+.5,z:Math.floor(p/width)+.5}));
  if(maxSourceDriftPixels>3+1e-7)return {safe:false,reason:'source-envelope-drift',sourceDriftPixels,maxSourceDriftPixels};
 }
 const baselineRetention=targetPixels?retained/targetPixels:0;
 if(baselineRetention<.995)return {safe:false,reason:'baseline-loss',baselineRetention};
 return {safe:true,baselineRetention,sourceDriftPixels,maxSourceDriftPixels};
}
