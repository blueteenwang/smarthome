// Optional local high-resolution crop evidence, never a replacement for the full image.
const finite=Number.isFinite;
function validRaster({data,width,height}) {
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<16||height<16||width>1600||height>1600||width*height>2560000||!ArrayBuffer.isView(data)||!['[object Uint8Array]','[object Uint8ClampedArray]'].includes(Object.prototype.toString.call(data))||data.length!==width*height*4)throw Error('户型预览图片尺寸无效');
}
function wallStrokes(mask,w,h) {
  const out=new Uint8Array(mask.length);
  // Conservative orthogonal/diagonal evidence. Unsupported angles retain the full image.
  for(const [dx,dy]of [[1,0],[0,1],[1,1],[1,-1]]){
    const minimum=Math.max(8,Math.ceil(Math.min(w,h)*.03/Math.hypot(dx,dy)));
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const px=x-dx,py=y-dy;if(px>=0&&px<w&&py>=0&&py<h)continue;
      let start=0,length=0;const stride=dy*w+dx;
      const flush=()=>{if(length>=minimum)for(let j=0,p=start;j<length;j++,p+=stride)out[p]=1;length=0;};
      for(let xx=x,yy=y;xx>=0&&xx<w&&yy>=0&&yy<h;xx+=dx,yy+=dy){const p=yy*w+xx;if(mask[p]){if(!length)start=p;length++;}else if(length)flush();}flush();
    }
  }
  return out;
}
function dilate(mask,w,h,radius) {
  let source=mask;
  for(const vertical of [false,true]){
    const length=vertical?h:w,lines=vertical?w:h,target=new Uint8Array(mask.length),sums=new Int32Array(length+1);
    for(let line=0;line<lines;line++){
      sums[0]=0;for(let i=0;i<length;i++)sums[i+1]=sums[i]+source[vertical?i*w+line:line*w+i];
      for(let i=0;i<length;i++)target[vertical?i*w+line:line*w+i]=Number(sums[Math.min(length,i+radius+1)]>sums[Math.max(0,i-radius)]);
    }
    source=target;
  }
  return source;
}
const gap=(a,b)=>Math.hypot(Math.max(a.left-b.right,b.left-a.right,0),Math.max(a.top-b.bottom,b.top-a.bottom,0));
const union=(a,b)=>({left:Math.min(a.left,b.left),top:Math.min(a.top,b.top),right:Math.max(a.right,b.right),bottom:Math.max(a.bottom,b.bottom)});
/** Bounded RGBA preview in image pixels; optional proposed region uses normalized coordinates. */
export function proposePlanRegion(input) {
  validRaster(input);const{data,width:w,height:h}=input,side=Math.min(w,h),mask=new Uint8Array(w*h);
  for(let i=0;i<mask.length;i++){const p=i*4,a=data[p+3]/255,r=data[p]*a+255*(1-a),g=data[p+1]*a+255*(1-a),b=data[p+2]*a+255*(1-a),hi=Math.max(r,g,b);mask[i]=Number(.2126*r+.7152*g+.0722*b<205&&(hi-Math.min(r,g,b)<=20||hi<=60));}
  const thick=new Uint8Array(mask.length);for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;let n=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)n+=mask[i+dy*w+dx];thick[i]=Number(n>=7);}
  const strokes=wallStrokes(thick,w,h),joined=dilate(strokes,w,h,Math.max(2,Math.round(side*.012))),seen=new Uint8Array(mask.length),queue=new Int32Array(mask.length),components=[];
  const result=(reason,region=null,extra={})=>({region,reason,fullImageRequired:true,evidence:{kind:'local-wall-strokes',componentCount:components.length,...extra}});
  for(let i=0;i<joined.length;i++)if(joined[i]&&!seen[i]){
    let head=0,tail=1,support=0,left=w,top=h,right=0,bottom=0;queue[0]=i;seen[i]=1;
    while(head<tail){const p=queue[head++],x=p%w,y=Math.floor(p/w);support+=strokes[p];left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);
      for(const n of [x>0?p-1:-1,x<w-1?p+1:-1,y>0?p-w:-1,y<h-1?p+w:-1])if(n>=0&&joined[n]&&!seen[n]){seen[n]=1;queue[tail++]=n;}
    }
    const bw=right-left,bh=bottom-top;
    if(support<Math.max(40,side*.12)||Math.min(bw,bh)<side*.08||support/(bw*bh)<.01)continue;
    if(bw>w*.85&&bh>h*.85&&left<w*.06&&top<h*.06&&right>w*.94&&bottom>h*.94)continue;
    components.push({left,top,right,bottom,support});if(components.length>128)return result('too-many-components');
  }
  if(!components.length)return result('no-wall-network');
  const unused=new Set(components.map((_,i)=>i)),groups=[];
  while(unused.size){const indices=[unused.values().next().value];unused.delete(indices[0]);let bounds=components[indices[0]],support=0;
    for(let i=0;i<indices.length;i++){const component=components[indices[i]];bounds=union(bounds,component);support+=component.support;
      for(const j of [...unused])if(gap(component,components[j])<=side*.06){unused.delete(j);indices.push(j);}
    }
    groups.push({bounds,support,count:indices.length});
  }
  groups.sort((a,b)=>b.support-a.support);const main=groups[0];
  if(groups.slice(1).some(g=>g.support>=main.support*.12))return result('separated-wall-networks',null,{groupCount:groups.length});
  const pad=Math.max(2,Math.round(side*.02)),left=Math.max(0,main.bounds.left-pad),top=Math.max(0,main.bounds.top-pad),right=Math.min(w,main.bounds.right+pad),bottom=Math.min(h,main.bounds.bottom+pad),area=(right-left)*(bottom-top)/(w*h);
  if(area>.9||area<.025||Math.min(right-left,bottom-top)<side*.12)return result('insufficient-crop-benefit');
  return result('crop-proposed',{x:left/w,y:top/h,width:(right-left)/w,height:(bottom-top)/h},{selectedComponents:main.count,areaFraction:area});
}
/** Source-pixel crop and bounded sample dimensions. Null proposal explicitly falls back to full image. */
export function planRegionSampling({sourceWidth,sourceHeight,region=null,maxEdge=1280,maxPixels=1638400}={}) {
  if(!Number.isSafeInteger(sourceWidth)||!Number.isSafeInteger(sourceHeight)||sourceWidth<1||sourceHeight<1||sourceWidth>32768||sourceHeight>32768||sourceWidth*sourceHeight>268435456||!Number.isSafeInteger(maxEdge)||maxEdge<16||maxEdge>1600||!Number.isSafeInteger(maxPixels)||maxPixels<256||maxPixels>2560000)throw Error('户型裁切参数无效');
  const r=region===null?{x:0,y:0,width:1,height:1}:region;
  if(!r||![r.x,r.y,r.width,r.height].every(finite)||r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>1+1e-10||r.y+r.height>1+1e-10)throw Error('户型裁切范围无效');
  const x=Math.floor(r.x*sourceWidth),y=Math.floor(r.y*sourceHeight),right=Math.min(sourceWidth,Math.ceil((r.x+r.width)*sourceWidth)),bottom=Math.min(sourceHeight,Math.ceil((r.y+r.height)*sourceHeight)),crop={x,y,width:right-x,height:bottom-y};
  if(crop.width<1||crop.height<1)throw Error('户型裁切范围无效');
  const ratio=Math.min(1,maxEdge/Math.max(crop.width,crop.height),Math.sqrt(maxPixels/(crop.width*crop.height)));
  let width=Math.max(1,Math.floor(crop.width*ratio)),height=Math.max(1,Math.floor(crop.height*ratio));
  // Clamping an extremely thin raster to one pixel must not exceed the pixel budget.
  if(width*height>maxPixels){if(width>=height)width=Math.max(1,Math.floor(maxPixels/height));else height=Math.max(1,Math.floor(maxPixels/width));}
  return{sourceWidth,sourceHeight,crop,width,height};
}
function validSampling(s) {
  return s&&[s.sourceWidth,s.sourceHeight,s.width,s.height,s.crop?.width,s.crop?.height].every(n=>Number.isSafeInteger(n)&&n>0)&&[s.crop?.x,s.crop?.y].every(n=>Number.isSafeInteger(n)&&n>=0)&&s.sourceWidth<=32768&&s.sourceHeight<=32768&&s.sourceWidth*s.sourceHeight<=268435456&&s.width<=1600&&s.height<=1600&&s.width*s.height<=2560000&&s.width<=s.crop.width&&s.height<=s.crop.height&&s.crop.x+s.crop.width<=s.sourceWidth&&s.crop.y+s.crop.height<=s.sourceHeight;
}
export function regionPointToSource(point,sampling) {
  if(!validSampling(sampling)||![point?.x,point?.y].every(finite)||point.x<0||point.y<0||point.x>sampling.width||point.y>sampling.height)throw Error('户型坐标无效');
  return{x:sampling.crop.x+point.x*sampling.crop.width/sampling.width,y:sampling.crop.y+point.y*sampling.crop.height/sampling.height};
}
export function sourcePointToRegion(point,sampling) {
  if(!validSampling(sampling)||![point?.x,point?.y].every(finite)||point.x<sampling.crop.x||point.y<sampling.crop.y||point.x>sampling.crop.x+sampling.crop.width||point.y>sampling.crop.y+sampling.crop.height)throw Error('户型坐标无效');
  return{x:(point.x-sampling.crop.x)*sampling.width/sampling.crop.width,y:(point.y-sampling.crop.y)*sampling.height/sampling.crop.height};
}
