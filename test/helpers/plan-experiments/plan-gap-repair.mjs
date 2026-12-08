/** Experimental only: local, bounded support-backed gaps. Never uses metre calibration. */
export function repairPlanGaps({mask,width,height}) {
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>1536||height>1536||mask?.length!==width*height)throw Error('Invalid structural mask');
  const repaired=new Uint8Array(mask),segments=[],side=Math.min(width,height),maxGap=Math.max(5,Math.round(side*.08)),maxThickness=Math.max(12,Math.round(side*.04)),stats={examined:0,rejectedSupport:0,rejectedThickness:0,addedPixels:0};
  const value=(x,y)=>x>=0&&x<width&&y>=0&&y<height?Boolean(mask[y*width+x]):false;
  function thickness(x,y,px,py){
    if(!value(x,y))return null;
    let low=0,high=0;while(low<maxThickness&&value(x-px*(low+1),y-py*(low+1)))low++;while(high<maxThickness&&value(x+px*(high+1),y+py*(high+1)))high++;
    return {width:low+high+1,offset:(high-low)/2};
  }
  for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
    const step=Math.hypot(dx,dy),px=-dy,py=dx;
    for(let sy=0;sy<height;sy++)for(let sx=0;sx<width;sx++){
      if(sx-dx>=0&&sx-dx<width&&sy-dy>=0&&sy-dy<height)continue;
      const points=[];for(let x=sx,y=sy;x>=0&&x<width&&y>=0&&y<height;x+=dx,y+=dy)points.push({x,y,on:value(x,y)});
      const runs=[];for(let start=0;start<points.length;){let end=start+1;while(end<points.length&&points[end].on===points[start].on)end++;runs.push({start,end,on:points[start].on});start=end;}
      for(let i=1;i<runs.length-1;i++){
        const gap=runs[i],left=runs[i-1],right=runs[i+1];if(gap.on||!left.on||!right.on)continue;
        const gapLength=(gap.end-gap.start)*step;if(gapLength<2||gapLength>maxGap)continue;stats.examined++;
        const needed=Math.max(8,side*.035,gapLength*1.1),leftLength=(left.end-left.start)*step,rightLength=(right.end-right.start)*step;
        if(leftLength<needed||rightLength<needed){stats.rejectedSupport++;continue;}
        const inset=Math.max(2,Math.ceil(needed/step/2)),a=points[gap.start-1],b=points[gap.end],ap=points[Math.max(left.start,gap.start-inset)],bp=points[Math.min(right.end-1,gap.end+inset)],ta=thickness(ap.x,ap.y,px,py),tb=thickness(bp.x,bp.y,px,py);
        if(!ta||!tb||Math.min(ta.width,tb.width)<2||Math.max(ta.width,tb.width)>maxThickness||Math.max(ta.width,tb.width)>Math.min(ta.width,tb.width)*1.6||gapLength>Math.min(ta.width,tb.width)*step*10){stats.rejectedThickness++;continue;}
        const offset=(ta.offset+tb.offset)/2,ax=a.x+px*offset,ay=a.y+py*offset,bx=b.x+px*offset,by=b.y+py*offset,band=Math.min(ta.width,tb.width),mid={x:(ax+bx)/2,y:(ay+by)/2};
        if(segments.some(s=>s.direction[0]===dx&&s.direction[1]===dy&&Math.hypot(s.center.x-mid.x,s.center.z-mid.y)<band*step+1))continue;
        const half=Math.max(0,(band-1)/2);
        for(let k=0;k<=gap.end-gap.start+1;k++)for(let v=-half;v<=half;v++){
          const x=Math.round(ax+dx*k+px*v),y=Math.round(ay+dy*k+py*v);if(x<0||x>=width||y<0||y>=height)continue;const p=y*width+x;if(!repaired[p]){repaired[p]=1;stats.addedPixels++;}
        }
        segments.push({a:{x:ax,z:ay},b:{x:bx,z:by},center:{x:mid.x,z:mid.y},direction:[dx,dy],anchored:true,thickness:band*step,gap:gapLength,support:{a:leftLength,b:rightLength}});
      }
    }
  }
  return {mask:repaired,segments,stats,width,height,experimental:true};
}
