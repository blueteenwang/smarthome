// Preserve already enclosed raster spaces that doorway closing erased.
// A nearby outline alone is insufficient: its shared wall must exist in ink.
function closest(p,a,b){
  const dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz||1)));
  return {x:a.x+t*dx,z:a.z+t*dz};
}
function wallBetween(p,q,{mask,width,height}){
  const steps=Math.max(2,Math.ceil(Math.hypot(q.x-p.x,q.z-p.z)));
  const sample=t=>{const x=Math.round(p.x+(q.x-p.x)*t),z=Math.round(p.z+(q.z-p.z)*t);return x>=0&&z>=0&&x<width&&z<height&&mask[z*width+x]===1;};
  for(let k=1;k<steps;k++)if(!sample(k/steps))return false;
  return true;
}
function sharesWall(points,other,{mask,width,height,radius}){
  const tolerance=Math.min(32,Math.max(2,radius+2));
  const bounds=points=>points.reduce((box,p)=>({minX:Math.min(box.minX,p.x),maxX:Math.max(box.maxX,p.x),minZ:Math.min(box.minZ,p.z),maxZ:Math.max(box.maxZ,p.z)}),{minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity});
  const first=bounds(points),second=bounds(other);
  if(first.maxX+tolerance<second.minX||second.maxX+tolerance<first.minX||first.maxZ+tolerance<second.minZ||second.maxZ+tolerance<first.minZ)return false;
  for(let i=0;i<points.length;i++)for(let j=0;j<other.length;j++){
    const a=points[i],b=points[(i+1)%points.length],c=other[j],d=other[(j+1)%other.length];
    const length=Math.hypot(b.x-a.x,b.z-a.z),peer=Math.hypot(d.x-c.x,d.z-c.z);
    if(!length||!peer||Math.abs((b.x-a.x)*(d.x-c.x)+(b.z-a.z)*(d.z-c.z))/(length*peer)<.98)continue;
    const steps=Math.max(2,Math.ceil(length/2));let run=0;
    for(let k=0;k<steps;k++){
      const t=(k+.5)/steps,p={x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t},q=closest(p,c,d);
      const near=Math.hypot(q.x-p.x,q.z-p.z)<=tolerance;
      const support=near&&wallBetween(p,q,{mask,width,height});
      run=support?run+length/steps:0;
      if(run>=Math.max(8,Math.min(length,peer)*.2))return true;
    }
  }return false;
}
export function recoverClosedRegions(original,closed,options){
  const {width,height,scale,contains,overlaps}=options;
  // Results belong to this invocation only; rejected neighbours need not be rescanned.
  const walls=new WeakMap(),intersections=new WeakMap();
  const cached=(table,a,b,check)=>{
    let peers=table.get(a);if(!peers){peers=new WeakMap();table.set(a,peers);}
    if(!peers.has(b))peers.set(b,check());
    return peers.get(b);
  };
  const regions=[...closed],restored=[];
  const candidates=original.filter((region,index)=>region.area/(scale*scale)<=width*height*.8&&
    !original.some((parent,other)=>other!==index&&contains(parent.points,region.points)));
  let changed=true;
  while(changed&&regions.length<60){
    changed=false;
    for(const region of candidates){
      if(restored.includes(region)||regions.some(other=>cached(intersections,region,other,()=>overlaps(other.points,region.points))))continue;
      if(!regions.some(other=>cached(walls,region,other,()=>sharesWall(region.points,other.points,options))))continue;
      regions.push(region);restored.push(region);changed=true;
      if(regions.length>=60)break;
    }
  }
  return {regions,restoredCount:restored.length};
}
