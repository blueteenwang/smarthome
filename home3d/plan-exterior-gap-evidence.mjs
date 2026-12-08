/** Exterior wall gaps supported by neutral wall ends and asymmetric floor / white
 * outside evidence. Does not infer rooms or use drawing-specific coordinates. */
export function extractPlanExteriorGapEvidence({data,width,height,referenceSide,acceptSegment}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>1536||height>1536||data?.length!==width*height*4)throw Error('墙线证据图片尺寸无效');
 if(referenceSide!==undefined&&(!Number.isFinite(referenceSide)||referenceSide<16||referenceSide>3072))throw Error('墙线参考尺度无效');
 if(acceptSegment!==undefined&&typeof acceptSegment!=='function')throw Error('墙线证据过滤器无效');
 const size=width*height,neutral=new Uint8Array(size),white=new Uint8Array(size),floor=new Uint8Array(size),mask=new Uint8Array(size),segments=[];
 const side=referenceSide??Math.min(width,height),anchor=Math.max(4,Math.round(side*.008)),minimum=Math.max(14,side*.04),maximum=side*.7,offsets=[Math.max(4,Math.round(side*.008)),Math.max(7,Math.round(side*.014))];
 const stats={tested:0,rejectedSides:0,rejectedPolicy:0,rejectedBudget:0,addedPixels:0};
 for(let i=0;i<size;i++){const p=i*4,a=data[p+3]/255,r=data[p]*a+255*(1-a),g=data[p+1]*a+255*(1-a),b=data[p+2]*a+255*(1-a),hi=Math.max(r,g,b),lo=Math.min(r,g,b),l=.2126*r+.7152*g+.0722*b;
  neutral[i]=Number(hi-lo<=20&&l>=45&&l<205);white[i]=Number(lo>235&&hi-lo<12);floor[i]=Number(hi-lo>24&&l>65&&l<248);
 }
 for(const vertical of [false,true]){
  const along=vertical?height:width,across=vertical?width:height,index=(u,v)=>vertical?u*width+v:v*width+u;
  for(let v=0;v<across;v++){
   const runs=[];let start=-1;
   for(let u=0;u<=along;u++){if(u<along&&neutral[index(u,v)]){if(start<0)start=u;}else if(start>=0){if(u-start>=anchor)runs.push([start,u-1]);start=-1;}}
   for(let i=0;i+1<runs.length;i++){
    const left=runs[i][1],right=runs[i+1][0],length=right-left-1;if(length<minimum||length>maximum)continue;stats.tested++;
    const sideStats=[{white:0,floor:0},{white:0,floor:0}],samples=Math.min(36,Math.max(10,Math.ceil(length/5)));
    for(let sample=0;sample<samples;sample++){const u=Math.round(left+(sample+.5)/samples*(right-left));for(let k=0;k<2;k++)for(const distance of offsets){const cv=v+(k?1:-1)*distance;if(cv<0||cv>=across)continue;const p=index(u,cv);sideStats[k].white+=white[p];sideStats[k].floor+=floor[p];}}
    const total=samples*offsets.length,orientation=sideStats.findIndex((s,k)=>s.white/total>=.85&&sideStats[1-k].floor/total>=.68);
    if(orientation<0){stats.rejectedSides++;continue;}
    // A floor/background edge alone is not a window: require visible narrow
    // colored material on the proposed axis, distinct from the interior fill.
    let bandHits=0,distinct=0;
    for(let sample=0;sample<samples;sample++){
     const u=Math.round(left+(sample+.5)/samples*(right-left)),p=index(u,v),inner=v+(orientation===0?1:-1)*offsets[1];
     if(!floor[p]||inner<0||inner>=across)continue;bandHits++;
     const q=index(u,inner),alpha=data[p*4+3]/255,otherAlpha=data[q*4+3]/255;
     let difference=0;for(let k=0;k<3;k++)difference=Math.max(difference,Math.abs(data[p*4+k]*alpha+255*(1-alpha)-data[q*4+k]*otherAlpha-255*(1-otherAlpha)));
     if(difference>=20)distinct++;
    }
    if(bandHits/samples<.68||distinct/samples<.65){stats.rejectedSides++;continue;}
    const a=vertical?{x:v,z:left}:{x:left,z:v},b=vertical?{x:v,z:right}:{x:right,z:v};
    const segment={kind:'exterior-gap',a,b,axis:vertical?{x:0,z:1}:{x:1,z:0},halfWidth:0,anchored:true,length,thickness:1,confidence:'candidate'};
    if(acceptSegment&&acceptSegment(segment)===false){stats.rejectedPolicy++;continue;}
    if(segments.length>=128||stats.addedPixels+length>size*.025){stats.rejectedBudget++;continue;}
    for(let u=left;u<=right;u++){const p=index(u,v);if(!mask[p]){mask[p]=1;stats.addedPixels++;}}
    segments.push(segment);
   }
  }
 }
 return {width,height,mask,segments,stats,method:'neutral-anchored-exterior-floor-gap'};
}
