// Pixel-space candidate acceptance. Never replaces baseline geometry or names.
const cross=(a,b,p)=>(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z);
function onEdge(p,a,b){return Math.abs(cross(a,b,p))<1e-6&&p.x>=Math.min(a.x,b.x)-1e-6&&p.x<=Math.max(a.x,b.x)+1e-6&&p.z>=Math.min(a.z,b.z)-1e-6&&p.z<=Math.max(a.z,b.z)+1e-6;}
function intervals(points,z){
  const xs=[];for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];if((a.z>z)!==(b.z>z))xs.push(a.x+(b.x-a.x)*(z-a.z)/(b.z-a.z));}
  xs.sort((a,b)=>a-b);return xs;
}
function conflict(a,b){
  const extent=(points,key)=>[Math.min(...points.map(p=>p[key])),Math.max(...points.map(p=>p[key]))];
  for(const key of ['x','z']){const aa=extent(a,key),bb=extent(b,key);if(Math.min(aa[1],bb[1])-Math.max(aa[0],bb[0])<=1e-6)return false;}
  for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++){const p=a[i],q=a[(i+1)%a.length],r=b[j],t=b[(j+1)%b.length];if(cross(p,q,r)*cross(p,q,t)<0&&cross(r,t,p)*cross(r,t,q)<0)return true;}
  const levels=[...new Set([...a,...b].map(p=>p.z))].sort((a,b)=>a-b);
  for(let i=1;i<levels.length;i++){
    const z=(levels[i-1]+levels[i])/2,aa=intervals(a,z),bb=intervals(b,z);
    for(let j=0;j+1<aa.length;j+=2)for(let k=0;k+1<bb.length;k+=2)if(Math.min(aa[j+1],bb[k+1])-Math.max(aa[j],bb[k])>1e-6)return true;
  }return false;
}
function simple(points){
  const keys=new Set(points.map(p=>p.x+','+p.z));if(keys.size!==points.length)return false;
  let area=0;for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];area+=a.x*b.z-a.z*b.x;
    for(let j=i+1;j<points.length;j++){if(j===i+1||i===0&&j===points.length-1)continue;const c=points[j],d=points[(j+1)%points.length];
      if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0||onEdge(c,a,b)||onEdge(d,a,b)||onEdge(a,c,d)||onEdge(b,c,d))return false;
    }
  }return Math.abs(area)>4;
}
function connected(points,raw,width,height){
  const tolerance=Math.max(2,Math.min(8,Math.min(width,height)*.012));
  for(const room of raw){if(room.recommended===false||room.reason||room.conflictsWith?.length)continue;
    for(let i=0;i<points.length;i++)for(let j=0;j<room.points.length;j++){
      const a=points[i],b=points[(i+1)%points.length],c=room.points[j],d=room.points[(j+1)%room.points.length];
      const len=Math.hypot(b.x-a.x,b.z-a.z),other=Math.hypot(d.x-c.x,d.z-c.z);if(!len||!other)continue;
      if(Math.abs((b.x-a.x)*(d.x-c.x)+(b.z-a.z)*(d.z-c.z))/(len*other)<.98)continue;
      let near=0;const steps=Math.max(2,Math.ceil(len/2));for(let k=0;k<steps;k++){const t=(k+.5)/steps;if(distance({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t},c,d)<=tolerance)near++;}
      if(near/steps*len>=Math.max(12,Math.min(len,other)*.25))return true;
    }
  }return false;
}
function distance(p,a,b){const dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz||1)));return Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz);}
function supported(points,{width,height,wallMask,windowSegments}){
  const windows=(windowSegments||[]).filter(s=>s.anchored===true&&finite(s.a)&&finite(s.b));
  let supportedSamples=0,totalSamples=0,strongWalls=0;
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length],steps=Math.max(2,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/2));
    let wall=0,all=0;
    for(let j=0;j<steps;j++){
      const t=(j+.5)/steps,p={x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t};let hit=false;
      for(let dz=-2;dz<=2&&!hit;dz++)for(let dx=-2;dx<=2;dx++){
        const x=Math.round(p.x)+dx,z=Math.round(p.z)+dz;
        if(x>=0&&z>=0&&x<width&&z<height&&wallMask[z*width+x]){hit=true;break;}
      }
      if(hit)wall++;
      if(hit||windows.some(s=>distance(p,s.a,s.b)<=2))all++;
    }
    if(all/steps<.55)return false;
    if(wall/steps>=.72)strongWalls++;
    supportedSamples+=all;totalSamples+=steps;
  }
  return strongWalls>=2&&supportedSamples/totalSamples>=.72;
}
export function mergePlanEvidence(baseline,alternatives,{width=baseline.width,height=baseline.height,wallMask,windowSegments=[]}={}){
  const result=structuredClone(baseline),raw=result.rawRegions||structuredClone(result.regions||[]);
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>1536||height>1536||width!==baseline.width||height!==baseline.height||wallMask?.length!==width*height)return result;
  const added=[];
  for(const alternative of alternatives||[]){
    if(alternative.width!==width||alternative.height!==height)continue;
    for(const region of alternative.rawRegions||alternative.regions||[]){
      if(raw.length+added.length>=60)break;
      const points=region.points;
      if(region.recommended===false||region.reason||region.conflictsWith?.length||!Array.isArray(points)||points.length<3||points.length>512||points.some(p=>!finite(p)||p.x<0||p.z<0||p.x>=width||p.z>=height))continue;
      if(!simple(points)||[...raw,...added].some(existing=>conflict(points,existing.points)))continue;
      if(!connected(points,raw,width,height))continue;
      if(!supported(points,{width,height,wallMask,windowSegments}))continue;
      const copy=structuredClone(region);copy.id='evidence-'+(added.length+1);copy.recommended=true;copy.geometrySource='local-wall-evidence';added.push(copy);
    }
  }
  if(!added.length)return result;
  result.rawRegions=[...raw,...added];result.regions=[...(result.regions||[]),...added];
  result.candidateCount=result.rawRegions.length;result.recommendedCount=result.regions.length;
  result.evidenceAddedCount=added.length;return result;
}
