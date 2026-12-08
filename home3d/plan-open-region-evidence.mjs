// Supplemental exterior-wall evidence from repeated colored dashes. A colored
// floor, isolated annotation or an unanchored dashed rectangle is never a wall.
export function extractPlanOpenRegionEvidence({data,width,height,acceptSegment}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>1536||height>1536||data?.length!==width*height*4)throw Error('墙线证据图片尺寸无效');
 if(acceptSegment!==undefined&&typeof acceptSegment!=='function')throw Error('墙线证据过滤器无效');
 const side=Math.min(width,height),gap=Math.max(3,Math.round(side*.035)),minimum=Math.max(14,side*.085),raw=[];let overBudget=false;
 const rgb=p=>[data[p*4],data[p*4+1],data[p*4+2]];
 const similar=(a,b)=>{const ca=a.map(v=>v-(a[0]+a[1]+a[2])/3),cb=b.map(v=>v-(b[0]+b[1]+b[2])/3);return ca.reduce((n,v,i)=>n+v*cb[i],0)>=.9*Math.hypot(...ca)*Math.hypot(...cb);};
 const colored=p=>{if(data[p*4+3]<240)return false;const c=rgb(p);return Math.max(...c)-Math.min(...c)>35;};
 for(const horizontal of [true,false]){
  const across=horizontal?height:width,along=horizontal?width:height,index=(u,v)=>horizontal?v*width+u:u*width+v;
  for(let v=0;v<across&&!overBudget;v++){
   let runs=[];
   const flush=()=>{
    if(runs.length>=3){const lo=runs[0][0],hi=runs.at(-1)[1],span=hi-lo+1,ink=runs.reduce((n,[a,b])=>n+b-a+1,0);
     if(span>=minimum&&ink/span>=.2&&ink/span<=.88){if(raw.length>=2048)overBudget=true;else raw.push({horizontal,v,lo,hi,color:rgb(index(lo,v))});}
    }runs=[];
   };
   for(let u=0;u<along;){
    if(!colored(index(u,v))){u++;continue;}
    const start=u,color=rgb(index(u,v));while(u+1<along&&colored(index(u+1,v))&&similar(color,rgb(index(u+1,v))))u++;
    const end=u++;if(end-start+1<2)continue;
    if(runs.length&&(start-runs.at(-1)[1]-1>gap||!similar(rgb(index(runs[0][0],v)),color)))flush();
    runs.push([start,end]);
   }flush();
   if(raw.length>2048)return {mask:new Uint8Array(width*height),segments:[],stats:{rejectedBudget:1,addedPixels:0},width,height,method:'anchored-dashed-exterior-wall-evidence'};
  }
 }
 if(overBudget)return {mask:new Uint8Array(width*height),segments:[],stats:{candidates:0,rejectedBudget:1,addedPixels:0},width,height,method:'anchored-dashed-exterior-wall-evidence'};
 const bands=[];
 for(const line of raw){
  const peer=bands.find(b=>b.horizontal===line.horizontal&&line.v-b.high===1&&Math.abs(line.lo-b.lo)<=gap*.5&&Math.abs(line.hi-b.hi)<=gap*.5&&similar(b.color,line.color));
  if(peer){peer.high=line.v;peer.lo=Math.min(peer.lo,line.lo);peer.hi=Math.max(peer.hi,line.hi);}else bands.push({...line,low:line.v,high:line.v});
 }
 for(let i=0;i<bands.length;i++)for(let j=bands.length-1;j>i;j--){const a=bands[i],b=bands[j];if(a.horizontal!==b.horizontal||!similar(a.color,b.color)||Math.abs((a.low+a.high-b.low-b.high)/2)>3||Math.max(a.lo,b.lo)>Math.min(a.hi,b.hi)+gap)continue;a.lo=Math.min(a.lo,b.lo);a.hi=Math.max(a.hi,b.hi);a.low=Math.min(a.low,b.low);a.high=Math.max(a.high,b.high);bands.splice(j,1);}
 const neutral=(x,z)=>{x=Math.round(x);z=Math.round(z);if(x<0||z<0||x>=width||z>=height)return false;if(data[(z*width+x)*4+3]<240)return false;const c=rgb(z*width+x);return Math.max(...c)-Math.min(...c)<=20&&Math.max(...c)<205;};
 const white=(x,z)=>{x=Math.round(x);z=Math.round(z);if(x<0||z<0||x>=width||z>=height)return false;if(data[(z*width+x)*4+3]<240)return false;const c=rgb(z*width+x);return Math.min(...c)>225&&Math.max(...c)-Math.min(...c)<=20;};
 const stats={candidates:bands.length,rejectedShape:0,rejectedBackground:0,rejectedAnchors:0,rejectedPolicy:0,rejectedBudget:0,addedPixels:0};
 const candidates=[];
 for(const b of bands){
  const thickness=b.high-b.low+1;if(thickness>Math.max(4,side*.012)||b.hi-b.lo<7*thickness){stats.rejectedShape++;continue;}
  const center=(b.low+b.high)/2,p=(u,offset=0)=>b.horizontal?{x:u,z:center+offset}:{x:center+offset,z:u};
  let left=0,right=0,count=0;
  for(let u=b.lo+(b.hi-b.lo)*.1;u<=b.hi-(b.hi-b.lo)*.1;u+=Math.max(1,(b.hi-b.lo)/32)){
   count++;for(const sign of [-1,1]){const q=p(u,sign*Math.max(4,thickness*2));if(white(q.x,q.z))sign<0?left++:right++;}
  }
  const hasBackground=Math.max(left,right)>=count*.65;
  const endpoints=[p(b.lo),p(b.hi)],anchors=endpoints.map((point,i)=>{
   let run=0;const sign=i?1:-1,minimumRun=Math.max(3,Math.round(side*.005));
   for(let distance=0;distance<=gap+minimumRun;distance++){
    const q=b.horizontal?{x:point.x+sign*distance,z:point.z}:{x:point.x,z:point.z+sign*distance};
    run=[-2,-1,0,1,2].some(offset=>neutral(q.x+(b.horizontal?0:offset),q.z+(b.horizontal?offset:0)))?run+1:0;if(run>=minimumRun){const offset=distance-run+1;return b.horizontal?{x:point.x+sign*offset,z:point.z}:{x:point.x,z:point.z+sign*offset};}
   }return null;
  });
  candidates.push({...b,center,thickness,hasBackground,endpoints,anchors,connections:[[],[]]});
 }
 // Dashed exterior corners can anchor each other, but their connected network
 // must still reach two distinct original (non-synthesized) wall anchors.
 for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++){
  const a=candidates[i],b=candidates[j];if(a.horizontal===b.horizontal||!similar(a.color,b.color))continue;
  const crossing=a.horizontal?{x:b.center,z:a.center}:{x:a.center,z:b.center};
  for(let ei=0;ei<2;ei++)for(let ej=0;ej<2;ej++)if(Math.hypot(a.endpoints[ei].x-crossing.x,a.endpoints[ei].z-crossing.z)<=gap&&Math.hypot(b.endpoints[ej].x-crossing.x,b.endpoints[ej].z-crossing.z)<=gap){a.connections[ei].push({index:j,point:crossing});b.connections[ej].push({index:i,point:crossing});}
 }
 const mask=new Uint8Array(width*height),segments=[];
 for(const [index,candidate]of candidates.entries()){
  const connected=new Set([index]),pending=[index],anchors=[];
  while(pending.length){const i=pending.pop(),b=candidates[i];for(const anchor of b.anchors)if(anchor&&!anchors.some(p=>Math.hypot(p.x-anchor.x,p.z-anchor.z)<gap))anchors.push(anchor);for(const edge of b.connections.flat())if(!connected.has(edge.index)){connected.add(edge.index);pending.push(edge.index);}}
  if(![...connected].some(i=>candidates[i].hasBackground)){stats.rejectedBackground++;continue;}
  if(anchors.length<2||candidate.endpoints.some((_,i)=>!candidate.anchors[i]&&!candidate.connections[i].length)){stats.rejectedAnchors++;continue;}
  const [a,b]=candidate.endpoints.map((point,i)=>candidate.anchors[i]||candidate.connections[i][0]?.point||point),axis=candidate.horizontal?{x:1,z:0}:{x:0,z:1},segment={a,b,axis,halfWidth:Math.max(.5,candidate.thickness/2),source:'anchored-dashed-exterior'};
  if(acceptSegment&&!acceptSegment(segment)){
   // Remove only a few endpoint pixels if raster closing extended an existing
   // room over the proposed stroke's end. Never paint through a protected room
   // or move the protected boundary; fully overlapping strokes remain rejected.
   const limit=Math.min(4,Math.ceil(segment.halfWidth+2)),length=Math.hypot(b.x-a.x,b.z-a.z);
   let clipped=null;
   for(let trim=1;trim<=limit&&!clipped;trim++)for(const [start,end] of [[trim,0],[0,trim],[trim,trim]]){
    if(length-start-end<minimum)continue;
    const proposal={...segment,a:{x:a.x+axis.x*start,z:a.z+axis.z*start},b:{x:b.x-axis.x*end,z:b.z-axis.z*end}};
    if(acceptSegment(proposal)){clipped=proposal;break;}
   }
   if(!clipped){stats.rejectedPolicy++;continue;}
   segment.a=clipped.a;segment.b=clipped.b;
  }
  const start=segment.a,finish=segment.b,length=Math.hypot(finish.x-start.x,finish.z-start.z),steps=Math.ceil(length);
  if(stats.addedPixels+(steps+1)*(2*Math.floor(segment.halfWidth)+1)>width*height*.025){stats.rejectedBudget++;continue;}
  for(let k=0;k<=steps;k++)for(let offset=-Math.floor(segment.halfWidth);offset<=Math.floor(segment.halfWidth);offset++){
   const x=Math.round(start.x+(finish.x-start.x)*k/steps-axis.z*offset),z=Math.round(start.z+(finish.z-start.z)*k/steps+axis.x*offset);
   if(x<0||z<0||x>=width||z>=height)continue;const pixel=z*width+x;if(!mask[pixel]){mask[pixel]=1;stats.addedPixels++;}
  }segments.push(segment);
 }
 return {mask,segments,stats,width,height,method:'anchored-dashed-exterior-wall-evidence'};
}
