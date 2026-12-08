/** Local YOLOX ONNX contract: float32 BGR NCHW, top-left 114 letterbox,
 * raw stride 8/16/32 predictions. No images or tensors leave this call. */
function decodeYolox(output,{size,width,height,ratio,threshold=.5,maxObjects=32}){
 const expected=[8,16,32].reduce((n,s)=>n+(size/s)**2,0);
 if(!output||output.length!==expected*85)throw Error('invalid_yolox_output');
 const candidates=[],kinds={0:'person',15:'cat',16:'dog'};let index=0;
 for(const stride of [8,16,32])for(let gy=0;gy<size/stride;gy++)for(let gx=0;gx<size/stride;gx++,index++){
  const j=index*85;let label=0;for(let c=1;c<80;c++)if(output[j+5+c]>output[j+5+label])label=c;
  const objectness=output[j+4],classScore=output[j+5+label];if(![objectness,classScore].every(v=>Number.isFinite(v)&&v>=0&&v<=1))continue;
  const kind=kinds[label],confidence=objectness*classScore;if(!kind||!Number.isFinite(confidence)||confidence<threshold||confidence>1)continue;
  const cx=(output[j]+gx)*stride/ratio,cy=(output[j+1]+gy)*stride/ratio,w=Math.exp(output[j+2])*stride/ratio,h=Math.exp(output[j+3])*stride/ratio;
  if(![cx,cy,w,h].every(Number.isFinite)||w<=0||h<=0)continue;
  const x=Math.max(0,Math.min(1,(cx-w/2)/width)),y=Math.max(0,Math.min(1,(cy-h/2)/height)),right=Math.max(0,Math.min(1,(cx+w/2)/width)),bottom=Math.max(0,Math.min(1,(cy+h/2)/height));
  if(![x,y,right,bottom].every(Number.isFinite)||right-x<=.005||bottom-y<=.005)continue;
  candidates.push({kind,confidence,bbox:[x,y,right-x,bottom-y]});
 }
 return suppress(candidates,maxObjects);
}
function suppress(candidates,maxObjects){
 const objects=[];for(const row of candidates.sort((a,b)=>b.confidence-a.confidence)){
  const duplicate=objects.some(other=>{if(other.kind!==row.kind)return false;const [a,b,c,d]=other.bbox,[x,y,w,h]=row.bbox,intersection=Math.max(0,Math.min(a+c,x+w)-Math.max(a,x))*Math.max(0,Math.min(b+d,y+h)-Math.max(b,y));return intersection/(c*d+w*h-intersection)>.45;});
  if(!duplicate)objects.push(row);if(objects.length>=maxObjects)break;
 }
 return objects;
}

async function detectYolox({jpeg,metadata,sharp,ort,session,threshold,maxObjects,viewSignature}){
 const input=session.inputMetadata?.[0],shape=input?.shape,size=shape?.[2];
 if(input?.type!=='float32'||shape?.length!==4||shape[0]!==1||shape[1]!==3||shape[3]!==size||![416,640].includes(size))throw Error('unsupported_detector_input');
 const rotated=metadata.orientation>=5,width=rotated?metadata.height:metadata.width,height=rotated?metadata.width:metadata.height;
 async function regionObjects(region){
  const rw=region?.width||width,rh=region?.height||height,ratio=Math.min(size/rw,size/rh),w=Math.max(1,Math.floor(rw*ratio)),h=Math.max(1,Math.floor(rh*ratio));
  let image=sharp(jpeg,{failOn:'error',limitInputPixels:32*1024*1024}).rotate().removeAlpha().toColourspace('srgb');if(region)image=image.extract(region);
  const {data,info}=await image.resize(w,h,{fit:'fill',kernel:'linear'}).raw().toBuffer({resolveWithObject:true});
  if(info.channels!==3||info.width!==w||info.height!==h)throw Error('invalid_image');
  const pixels=size*size,tensor=new Float32Array(3*pixels).fill(114);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let c=0;c<3;c++)tensor[c*pixels+y*size+x]=data[(y*w+x)*3+2-c];
  const result=await session.run({[session.inputNames[0]]:new ort.Tensor('float32',tensor,[1,3,size,size])}),output=result[session.outputNames[0]];
  if(output?.dims?.length!==3||output.dims[0]!==1||output.dims[2]!==85)throw Error('invalid_yolox_output');
  return decodeYolox(output.data,{size,width:rw,height:rh,ratio,threshold,maxObjects});
 }
 const objects=await regionObjects(null);
 // Reuse the exact same JPEG, never extra captures. Wide room views need bounded
 // local detail for seated people, even when another person is already found.
 // An internal crop edge cannot become a measured foot.
 if(Math.max(width,height)>=960){
  const tw=Math.ceil(width*.5),th=Math.ceil(height*.7);
  for(const left of [0,Math.floor((width-tw)/2),width-tw])for(const top of [0,height-th]){
   for(const object of await regionObjects({left,top,width:tw,height:th})){
    if(object.kind!=='person')continue;const [x,y,w,h]=object.bbox;
    if(left>0&&x<.005||top>0&&y<.005||left+tw<width&&x+w>.995||top+th<height&&y+h>.995)continue;
    objects.push({...object,bbox:[(left+x*tw)/width,(top+y*th)/height,w*tw/width,h*th/height]});
   }
  }
 }
 return {width,height,objects:suppress(objects,maxObjects),viewSignature};
}

module.exports={detectYolox,decodeYolox};
