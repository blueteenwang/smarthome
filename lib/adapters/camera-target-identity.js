const path=require('node:path');
const {createRequire}=require('node:module');
const {createHash}=require('node:crypto');
/** Local presentation only: bounded per-track face crops, no files or identity authority. */
function createCameraTargetIdentity({recognize,isCurrent=()=>false,canRecognize=()=>true,modulesPath=process.env.HOMESENSE_DETECTOR_MODULES,now=Date.now,crop}={}){
 let sharp,cursor=0,busy=false,generation=0;const cache=new Map();
 async function faceCrop(jpeg,bbox,size){
  if(crop)return crop(jpeg,bbox,size);
  sharp ||= (modulesPath?createRequire(path.join(path.resolve(modulesPath),'package.json')):require)('sharp');
  const [x,y,w,h]=bbox,left=Math.max(0,Math.floor(x*size.width)),top=Math.max(0,Math.floor(y*size.height));
  const width=Math.min(size.width-left,Math.ceil(w*size.width)),height=Math.min(size.height-top,Math.ceil(h*size.height));
  if(width<60||height<60)return null;
  return sharp(jpeg,{limitInputPixels:32*1024*1024}).rotate().extract({left,top,width,height}).resize({width:640,withoutEnlargement:true}).jpeg({quality:90}).toBuffer();
 }
 function safe(identity){try{return identity&&isCurrent(identity)===true?identity:null;}catch{return null;}}
 function keyFor(track,rev){return JSON.stringify([track.cameraId,rev,track.id]);}
 function forTrack(track,rev){const entry=cache.get(keyFor(track,rev));if(!entry||now()-entry.at>=5000||now()<entry.at)return null;const identity=safe(entry.identity);if(!identity)return null;
  for(const[key,value]of cache)if(key!==keyFor(track,rev)&&value.cameraId===track.cameraId&&value.sourceRevision===rev&&now()-value.at<5000&&safe(value.identity)?.memberId===identity.memberId)return null;
  return identity;
 }
 function resolve({jpeg,tracks,imageSize,cameraId,sourceRevision,frameAt,assertCurrent=()=>false}){
  if(typeof recognize!=='function'||canRecognize()!==true||assertCurrent()!==true)return tracks;
  for(const[key,value]of cache)if(now()-value.at>5000)cache.delete(key);
  const fresh=tracks.filter(t=>t.kind==='person'&&t.frameAt===frameAt),batch=[],start=cursor,epoch=generation;
  if(!busy)for(let i=0;i<fresh.length&&batch.length<2;i++){
   const track=fresh[(start+i)%fresh.length],key=keyFor(track,sourceRevision),prior=cache.get(key);
   if(prior&&now()-prior.at<1500)continue;batch.push({track,key});cursor=(start+i+1)%fresh.length;
  }
  if(batch.length){busy=true;void(async()=>{try{for(const{track,key}of batch){
   if(epoch!==generation||assertCurrent()!==true||now()-frameAt>=5000)break;
   try{const bytes=await faceCrop(jpeg,track.bbox,imageSize);if(epoch!==generation||assertCurrent()!==true)break;
    const identity=bytes?await recognize(bytes,{scopeKey:'camera-label:'+createHash('sha256').update(key).digest('hex'),frameAt,assertCurrent:()=>epoch===generation&&assertCurrent()===true}):null;
    if(epoch!==generation||assertCurrent()!==true)break;cache.set(key,{at:now(),cameraId,sourceRevision,identity:safe(identity)});
   }catch{if(epoch===generation)cache.set(key,{at:now(),cameraId,sourceRevision,identity:null});}
  }}finally{busy=false;while(cache.size>128)cache.delete(cache.keys().next().value);}})();}
  return tracks;
 }

 return {resolve,forTrack,isCurrent:safe,clear(){generation++;cache.clear();}};
}
module.exports={createCameraTargetIdentity};
