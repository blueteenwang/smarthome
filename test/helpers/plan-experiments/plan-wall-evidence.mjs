/** Conservative extra wall evidence. Never replaces baseline walls or creates rooms. */
export function extractPlanWallEvidence({data,width,height}) {
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>1536||height>1536||data?.length!==width*height*4)throw Error('墙线证据图片尺寸无效');
  const size=width*height,neutral=new Uint8Array(size),color=new Uint8Array(size),seen=new Uint8Array(size),queue=new Int32Array(size),mask=new Uint8Array(size),segments=[];
  const side=Math.min(width,height),minLength=Math.max(12,side*.045),maxThickness=Math.max(3,side*.012+1.5),anchorLength=Math.max(5,Math.round(side*.012)),maxGap=Math.max(3,Math.round(side*.035));
  const stats={components:0,rejectedShape:0,rejectedAnchors:0,addedPixels:0};
  for(let i=0;i<size;i++){
    const p=i*4,a=data[p+3]/255,r=data[p]*a+255*(1-a),g=data[p+1]*a+255*(1-a),b=data[p+2]*a+255*(1-a),hi=Math.max(r,g,b),lo=Math.min(r,g,b),l=.2126*r+.7152*g+.0722*b;
    neutral[i]=Number(l<205&&(hi-lo<=20||hi<=60));
    color[i]=Number(a>.8&&hi-lo>28&&l>65&&l<245);
  }
  const at=(x,y,array)=>{x=Math.round(x);y=Math.round(y);return x>=0&&x<width&&y>=0&&y<height?array[y*width+x]:0;};
  const anchor=(cx,cy,ux,uy,vx,vy,end,sign,thickness)=>{
    const half=Math.max(1,Math.ceil(Math.min(thickness,6)/2));let run=0;
    for(let distance=1;distance<=maxGap+anchorLength;distance++){
      const along=end+sign*distance;let hits=0;
      for(let offset=-half;offset<=half;offset++)hits+=at(cx+ux*along+vx*offset,cy+uy*along+vy*offset,neutral);
      if(hits>=Math.ceil((half*2+1)*.6))run++;else run=0;
      if(run>=anchorLength)return {distance:distance-run+1,length:run};
    }
    return null;
  };
  for(let seed=0;seed<size;seed++){
    if(!color[seed]||seen[seed])continue;
    stats.components++;let count=1;queue[0]=seed;seen[seed]=1;let sx=0,sy=0,sxx=0,syy=0,sxy=0;
    for(let cursor=0;cursor<count;cursor++){
      const p=queue[cursor],x=p%width,y=(p/width)|0;sx+=x;sy+=y;sxx+=x*x;syy+=y*y;sxy+=x*y;
      const neighbors=[x>0?p-1:-1,x+1<width?p+1:-1,y>0?p-width:-1,y+1<height?p+width:-1];
      for(const n of neighbors)if(n>=0&&color[n]&&!seen[n]){seen[n]=1;queue[count++]=n;}
    }
    if(count<minLength){stats.rejectedShape++;continue;}
    const cx=sx/count,cy=sy/count,xx=sxx/count-cx*cx,yy=syy/count-cy*cy,xy=sxy/count-cx*cy,angle=.5*Math.atan2(2*xy,xx-yy),ux=Math.cos(angle),uy=Math.sin(angle),vx=-uy,vy=ux;
    let left=Infinity,right=-Infinity,low=Infinity,high=-Infinity;
    for(let j=0;j<count;j++){const p=queue[j],x=p%width-cx,y=((p/width)|0)-cy,u=x*ux+y*uy,v=x*vx+y*vy;left=Math.min(left,u);right=Math.max(right,u);low=Math.min(low,v);high=Math.max(high,v);}
    const length=right-left+1,thickness=high-low+1;
    if(length<minLength||thickness>maxThickness||length/thickness<7||count/(length*thickness)<.35){stats.rejectedShape++;continue;}
    const a=anchor(cx,cy,ux,uy,vx,vy,left,-1,thickness),b=anchor(cx,cy,ux,uy,vx,vy,right,1,thickness);
    if(!a||!b){stats.rejectedAnchors++;continue;}
    for(let j=0;j<count;j++)if(!mask[queue[j]]){mask[queue[j]]=1;stats.addedPixels++;}
    // Bridge only the measured narrow corridor to the supported wall ends.
    const half=Math.max(0,Math.floor((thickness-1)/2));
    for(let u=left-a.distance;u<=right+b.distance;u+=.5)for(let v=-half;v<=half;v++){
      const x=Math.round(cx+ux*u+vx*v),y=Math.round(cy+uy*u+vy*v);
      if(x<0||x>=width||y<0||y>=height)continue;const p=y*width+x;if(!mask[p]){mask[p]=1;stats.addedPixels++;}
    }
    segments.push({kind:'window-band',a:{x:cx+ux*(left-a.distance),z:cy+uy*(left-a.distance)},b:{x:cx+ux*(right+b.distance),z:cy+uy*(right+b.distance)},anchored:true,center:{x:cx,y:cy,z:cy},axis:{x:ux,y:uy,z:uy},length,thickness,anchors:{a,b},confidence:'candidate'});
  }
  return {mask,segments,stats,width,height,method:'thin-color-band-with-collinear-wall-anchors'};
}
