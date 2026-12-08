const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFile,spawn}=require('node:child_process');
const UNKNOWN=()=>({state:'unknown',confidence:null,source:null});
const point=p=>p&&[p.x,p.y,p.confidence].every(Number.isFinite)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1&&p.confidence>=.65&&p.confidence<=1;
const angle=(a,b,c)=>{const u=[a.x-b.x,a.y-b.y],v=[c.x-b.x,c.y-b.y],n=Math.hypot(...u)*Math.hypot(...v);return n>1e-6?Math.acos(Math.max(-1,Math.min(1,(u[0]*v[0]+u[1]*v[1])/n)))*180/Math.PI:null;};
const tilt=(a,b)=>Math.atan2(Math.abs(b.x-a.x),Math.abs(b.y-a.y))*180/Math.PI;
/** Conservative image-keypoint geometry; no bbox proportions or furniture priors. */
function classifyBody(joints,{width,height}={}){
 if(!(width>0&&height>0))return UNKNOWN();
 const candidates=[];
 for(const side of ['left','right']){
  const raw=['Shoulder','Hip','Knee','Ankle'].map(k=>joints?.[side+k]);if(!raw.every(point))continue;
  const [s,h,k,a]=raw.map(p=>({...p,x:p.x*width,y:p.y*height})),torso=tilt(s,h),thigh=tilt(h,k),shin=tilt(k,a),bend=angle(h,k,a);
  if(bend===null||Math.hypot(s.x-h.x,s.y-h.y)<height*.035||Math.hypot(h.x-k.x,h.y-k.y)<height*.025)continue;
  let state='unknown';
  if(torso<30&&thigh<30&&shin<30&&bend>150&&s.y<h.y&&h.y<k.y&&k.y<a.y)state='standing';
  else if(torso<40&&thigh>55&&shin<40&&bend>=55&&bend<=135&&s.y<h.y&&k.y<a.y)state='sitting';
  else if(torso>65&&thigh>60&&bend>145&&Math.abs(s.x-h.x)>Math.abs(s.y-h.y)*2)state='lying';
  if(state!=='unknown')candidates.push({state,confidence:Math.min(...raw.map(p=>p.confidence)),source:'local_body_keypoints'});
 }
 if(!candidates.length||new Set(candidates.map(c=>c.state)).size!==1)return UNKNOWN();
 return candidates.sort((a,b)=>b.confidence-a.confidence)[0];
}
function matchBodyPostures(objects,bodies,size){
 const remaining=new Set((Array.isArray(bodies)?bodies:[]).slice(0,32).map((_,i)=>i));
 return objects.map(object=>{
  if(object.kind!=='person')return object;
  const [x,y,w,h]=object.bbox;const fits=[];
  for(const i of remaining){const joints=bodies[i],core=['leftShoulder','rightShoulder','leftHip','rightHip'].map(k=>joints?.[k]).filter(point);if(core.length<3)continue;
   const cx=core.reduce((n,p)=>n+p.x,0)/core.length,cy=core.reduce((n,p)=>n+p.y,0)/core.length;
   if(core.some(p=>p.x<x-.015||p.x>x+w+.015||p.y<y-.015||p.y>y+h+.015))continue;
   fits.push({i,d:Math.hypot((cx-x-w/2)/w,(cy-y-h/2)/h)});
  }
  fits.sort((a,b)=>a.d-b.d);const match=fits[0];
  // Overlapping people with indistinguishable torso association stay unknown.
  if(!match||fits[1]&&fits[1].d-match.d<.15)return {...object,posture:UNKNOWN()};
  const core=['leftShoulder','rightShoulder','leftHip','rightHip'].map(k=>bodies[match.i]?.[k]).filter(point);
  if(objects.filter(o=>o.kind==='person'&&Array.isArray(o.bbox)&&core.every(p=>p.x>=o.bbox[0]-.015&&p.x<=o.bbox[0]+o.bbox[2]+.015&&p.y>=o.bbox[1]-.015&&p.y<=o.bbox[1]+o.bbox[3]+.015)).length!==1)return {...object,posture:UNKNOWN()};
  remaining.delete(match.i);return {...object,posture:classifyBody(bodies[match.i],size)};
 });
}
/** Lazy private executable; import/construction do no IO, capture or background work. */
function createLocalBodyPosture({platform=process.platform,compile=execFile,run=spawn,helperSource=path.resolve(__dirname,'../../scripts/body-pose-vision.swift')}={}){
 let directory=null,executable=null,loading=null,closed=false,failed=false;const children=new Set();
 async function ready(){
  if(closed||failed||platform!=='darwin')return false;if(executable)return true;if(loading)return loading;
  loading=(async()=>{try{directory=fs.mkdtempSync(path.join(os.tmpdir(),'homesense-body-pose-'));fs.chmodSync(directory,0o700);const target=path.join(directory,'body-pose');await new Promise((resolve,reject)=>compile('/usr/bin/swiftc',['-O',helperSource,'-o',target],{timeout:30000,maxBuffer:65536},error=>error?reject(error):resolve()));if(closed)return false;executable=target;return true;}catch{failed=true;return false;}finally{loading=null;if(!executable&&directory){fs.rmSync(directory,{recursive:true,force:true});directory=null;}}})();return loading;
 }
 async function enrich(jpeg,result){
  if(closed||!result.objects.some(o=>o.kind==='person')||!await ready())return {...result,objects:result.objects.map(o=>o.kind==='person'?{...o,posture:UNKNOWN()}:o)};
  try{const bodies=await new Promise((resolve,reject)=>{const child=run(executable,[],{stdio:['pipe','pipe','ignore']}),chunks=[];children.add(child);let bytes=0,done=false;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);children.delete(child);error?reject(error):resolve(value);};const timer=setTimeout(()=>{child.kill('SIGKILL');finish(Error('pose_timeout'));},2000);timer.unref?.();child.on('error',e=>finish(e));child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>65536){child.kill('SIGKILL');finish(Error('pose_output_limit'));}else chunks.push(chunk);});child.stdin.on('error',()=>{});child.on('close',code=>{if(code!==0)return finish(Error('pose_failed'));try{finish(null,JSON.parse(Buffer.concat(chunks)).bodies);}catch(e){finish(e);}});child.stdin.end(jpeg);});if(closed)throw Error('closed');return {...result,objects:matchBodyPostures(result.objects,bodies,result)};}catch{return {...result,objects:result.objects.map(o=>o.kind==='person'?{...o,posture:UNKNOWN()}:o)};}
 }
 async function close(){closed=true;for(const child of children)child.kill('SIGKILL');if(loading)await loading;if(directory)fs.rmSync(directory,{recursive:true,force:true});directory=null;executable=null;}
 return {ready,enrich,close,get status(){return {state:closed?'stopped':platform!=='darwin'?'unsupported':failed?'unavailable':executable?'ready':'starting'};}};
}
function postureEvidence(value,observedAt){
 const valid=['standing','sitting','lying'].includes(value?.state)&&value?.source==='local_body_keypoints'&&Number.isFinite(value.confidence)&&value.confidence>=.65&&value.confidence<=1;
 return {...(valid?{state:value.state,confidence:value.confidence,source:value.source}:UNKNOWN()),observedAt,expiresAt:observedAt+3000};
}
module.exports={createLocalBodyPosture,classifyBody,matchBodyPostures,postureEvidence};
