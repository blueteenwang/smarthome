/** Compact structural view check; never stores image pixels or identifies subjects. */
const GRID_WIDTH=24,GRID_HEIGHT=18,VERSION=1;
function viewSignature({data,width,height,channels=3}={}){
 if(!data||!Number.isInteger(width)||!Number.isInteger(height)||width<GRID_WIDTH||height<GRID_HEIGHT||![3,4].includes(channels)||data.length<width*height*channels)return null;
 const means=new Float64Array(GRID_WIDTH*GRID_HEIGHT);
 // Fixed samples bound the work even for a full-resolution decoder frame.
 for(let gy=0;gy<GRID_HEIGHT;gy++)for(let gx=0;gx<GRID_WIDTH;gx++){
  let total=0;
  for(let sy=0;sy<4;sy++)for(let sx=0;sx<4;sx++){
   const x=Math.min(width-1,Math.floor((gx+(sx+.5)/4)*width/GRID_WIDTH));
   const y=Math.min(height-1,Math.floor((gy+(sy+.5)/4)*height/GRID_HEIGHT));
   const i=(y*width+x)*channels;total+=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
  }
  means[gy*GRID_WIDTH+gx]=total/16;
 }
 const vectors=[],energies=[];
 for(let y=0;y<GRID_HEIGHT;y++)for(let x=0;x<GRID_WIDTH;x++){
  const dx=means[y*GRID_WIDTH+Math.min(GRID_WIDTH-1,x+1)]-means[y*GRID_WIDTH+Math.max(0,x-1)];
  const dy=means[Math.min(GRID_HEIGHT-1,y+1)*GRID_WIDTH+x]-means[Math.max(0,y-1)*GRID_WIDTH+x];
  const magnitude=Math.hypot(dx,dy);vectors.push({dx,dy,magnitude});energies.push(magnitude);
 }
 const sorted=energies.slice().sort((a,b)=>a-b),scale=sorted[Math.floor(sorted.length*.75)]||0;
 const threshold=Math.max(4,scale*.3),cells=vectors.map(({dx,dy,magnitude})=>{
  if(magnitude<threshold)return 0;
  const orientation=((Math.round(Math.atan2(dy,dx)*4/Math.PI)%8)+8)%8;
  const strength=magnitude>Math.max(12,scale)*1.3?2:1;
  return 1+orientation+8*(strength-1);
 });
 return {version:VERSION,columns:GRID_WIDTH,rows:GRID_HEIGHT,aspect:width/height,cells};
}
function valid(signature){return signature?.version===VERSION&&signature.columns===GRID_WIDTH&&signature.rows===GRID_HEIGHT&&Number.isFinite(signature.aspect)&&signature.aspect>0&&Array.isArray(signature.cells)&&signature.cells.length===GRID_WIDTH*GRID_HEIGHT&&signature.cells.every(cell=>Number.isInteger(cell)&&cell>=0&&cell<=16);}
function foregroundMask(objects){
 const boxes=(Array.isArray(objects)?objects:[]).filter(o=>['person','cat','dog'].includes(o?.kind)&&Number.isFinite(o.confidence)&&o.confidence>=.5&&o.confidence<=1&&Array.isArray(o.bbox)&&o.bbox.length===4&&o.bbox.every(Number.isFinite)&&o.bbox[0]>=0&&o.bbox[1]>=0&&o.bbox[2]>0&&o.bbox[3]>0&&o.bbox[0]+o.bbox[2]<=1.001&&o.bbox[1]+o.bbox[3]<=1.001).slice(0,32).map(o=>o.bbox);
 return Array.from({length:GRID_WIDTH*GRID_HEIGHT},(_,i)=>{const x=(i%GRID_WIDTH+.5)/GRID_WIDTH,y=(Math.floor(i/GRID_WIDTH)+.5)/GRID_HEIGHT;return boxes.some(([a,b,w,h])=>x>=a-.04&&x<=a+w+.04&&y>=b-.04&&y<=b+h+.04);});
}
// Illumination can create/erase edges without moving the room. Accept only
// abundant same-cell directed edges distributed across several background regions.
function stableBackground(reference,current,mask){
 const regions=Array.from({length:9},()=>({shared:0,matched:0}));let shared=0,matched=0;
 for(let i=0;i<reference.cells.length;i++){
  if(mask[i])continue;const a=reference.cells[i],b=current.cells[i];if(!a||!b)continue;
  const x=i%GRID_WIDTH,y=Math.floor(i/GRID_WIDTH),region=regions[Math.floor(y/6)*3+Math.floor(x/8)];shared++;region.shared++;
  const delta=Math.abs((a-1)%8-(b-1)%8);if(Math.min(delta,8-delta)<=1){matched++;region.matched++;}
 }
 const stable=regions.flatMap((r,i)=>r.shared>=8&&r.matched/r.shared>=.70?[i]:[]);
 return shared>=120&&matched/shared>=.68&&stable.length>=5&&new Set(stable.map(i=>i%3)).size>=2&&new Set(stable.map(i=>Math.floor(i/3))).size===3;
}
function compareViews(reference,current,{objects}={}){
 if(!valid(reference)||!valid(current))return {changed:false,reliable:false,score:0,reason:'signature_unavailable'};
 if(Math.abs(reference.aspect/current.aspect-1)>.01)return {changed:true,reliable:true,score:1,reason:'frame_shape_changed'};
 const mask=foregroundMask(objects);if(mask.filter(Boolean).length>reference.cells.length*.35)return {changed:false,reliable:false,score:0,reason:'foreground_occlusion'};
 let activeReference=0,activeCurrent=0,activeUnion=0,changed=0;
 for(let i=0;i<reference.cells.length;i++){
  if(mask[i])continue;const a=reference.cells[i],b=current.cells[i];if(a)activeReference++;if(b)activeCurrent++;
  if(!a&&!b)continue;activeUnion++;
  if(!a||!b){changed++;continue;}
  const directionA=(a-1)%8,directionB=(b-1)%8,difference=Math.abs(directionA-directionB);
  if(Math.min(difference,8-difference)>1)changed++;
 }
 const fraction=changed/(reference.cells.length-mask.filter(Boolean).length),relative=activeUnion?changed/activeUnion:0;
 const reliable=Math.min(activeReference,activeCurrent)>=reference.cells.length*.12;
 const stable=reliable&&stableBackground(reference,current,mask);
 const shifted=reliable&&!stable&&fraction>=.24&&relative>=.48;
 return {changed:shifted,reliable,score:Math.round(Math.min(1,fraction/.4)*1000)/1000,reason:!reliable?'insufficient_detail':shifted?'structural_view_changed':stable?'distributed_background_match':'no_widespread_change'};
}
module.exports={viewSignature,compareViews};
