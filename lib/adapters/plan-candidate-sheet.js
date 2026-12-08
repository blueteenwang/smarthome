const {decodeReviewPng,encodeReviewPng}=require('./plan-review-png');
const DIGITS=['111101101101111','010110010010111','111001111100111','111001111001111','101101111001001','111100111001111','111100111101111','111001001001001','111101111101111','111101111001111'];
const TILE=512,HEADER=64,PAD=16,MAX_PER_SHEET=16;
function inside(x,y,polygon){let value=false;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
 const a=polygon[i],b=polygon[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])value=!value;
}return value;}
function nearWall(x,y,polygon){
 for(let i=0;i<polygon.length;i++){const a=polygon[i],b=polygon[(i+1)%polygon.length],dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
  const t=length?Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/length)):0;
  if((x-a[0]-t*dx)**2+(y-a[1]-t*dy)**2<=16)return true;
 }return false;
}
/** Individual masked evidence tiles keep adjacent room text out of each ID.
 * Multiple bounded pages retain readable 512px tiles for large plans. */
function createPlanCandidateSheet(bytes,candidates){
 const image=decodeReviewPng(bytes);if(!image||!Array.isArray(candidates)||!candidates.length||candidates.length>60)return null;
 const ids=new Set(),prepared=[];
 for(const item of candidates){
  if(!item||typeof item.id!=='string'||!item.id||item.id.length>200||ids.has(item.id)||!Array.isArray(item.polygon)||item.polygon.length<3||item.polygon.length>64)return null;
  const polygon=[];for(const p of item.polygon){if(!Array.isArray(p)||p.length!==2||p.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1000))return null;polygon.push([p[0]/1000*image.width,p[1]/1000*image.height]);}
  let area=0;polygon.forEach((p,i)=>{const q=polygon[(i+1)%polygon.length];area+=p[0]*q[1]-p[1]*q[0];});if(Math.abs(area)<1e-6)return null;
  const xs=polygon.map(p=>p[0]),ys=polygon.map(p=>p[1]);
  const x=Math.max(0,Math.floor(Math.min(...xs))-4),y=Math.max(0,Math.floor(Math.min(...ys))-4),right=Math.min(image.width,Math.ceil(Math.max(...xs))+4),bottom=Math.min(image.height,Math.ceil(Math.max(...ys))+4);
  if(right<=x||bottom<=y)return null;
  prepared.push({id:item.id,polygon,rect:{x,y,width:right-x,height:bottom-y}});ids.add(item.id);
 }
 const sheets=[],candidateMap=Object.create(null);
 for(let start=0;start<prepared.length;start+=MAX_PER_SHEET){
  const count=Math.min(MAX_PER_SHEET,prepared.length-start),columns=Math.min(4,count),rows=Math.ceil(count/columns),width=columns*TILE,height=rows*TILE;
  const rgba=Buffer.alloc(width*height*4,255),map=Object.create(null),tiles=[];
  function pixel(x,y,color){if(x<0||y<0||x>=width||y>=height)return;const offset=(y*width+x)*4;rgba[offset]=color[0];rgba[offset+1]=color[1];rgba[offset+2]=color[2];rgba[offset+3]=255;}
  function rect(x,y,w,h,color){for(let py=y;py<y+h;py++)for(let px=x;px<x+w;px++)pixel(px,py,color);}
  for(let slot=0;slot<count;slot++){
   const entry=prepared[start+slot],index=start+slot+1,ox=slot%columns*TILE,oy=Math.floor(slot/columns)*TILE;
   rect(ox,oy,TILE,HEADER,[13,54,69]);const text=String(index),font=9,numberWidth=(text.length*4-1)*font;
   [...text].forEach((digit,k)=>{for(let row=0;row<5;row++)for(let col=0;col<3;col++)if(DIGITS[Number(digit)][row*3+col]==='1')rect(ox+Math.round((TILE-numberWidth)/2)+(k*4+col)*font,oy+9+row*font,font,font,[255,255,255]);});
   const box=entry.rect,scale=Math.min((TILE-PAD*2)/box.width,(TILE-HEADER-PAD*2)/box.height),drawWidth=Math.max(1,Math.round(box.width*scale)),drawHeight=Math.max(1,Math.round(box.height*scale));
   const dx=ox+Math.round((TILE-drawWidth)/2),dy=oy+HEADER+Math.round((TILE-HEADER-drawHeight)/2);
   for(let py=0;py<drawHeight;py++)for(let px=0;px<drawWidth;px++){
    const sx=Math.min(image.width-1,box.x+(px+.5)/drawWidth*box.width),sy=Math.min(image.height-1,box.y+(py+.5)/drawHeight*box.height);
    if(!inside(sx,sy,entry.polygon)&&!nearWall(sx,sy,entry.polygon))continue;
    const source=(Math.min(image.height-1,Math.floor(sy))*image.width+Math.min(image.width-1,Math.floor(sx)))*4;
    const target=((dy+py)*width+dx+px)*4;
    for(let channel=0;channel<3;channel++)rgba[target+channel]=Math.round(image.rgba[source+channel]*image.rgba[source+3]/255+255*(1-image.rgba[source+3]/255));
   }
   map[index]=entry.id;candidateMap[index]=entry.id;tiles.push({index,id:entry.id,rect:entry.rect,draw:{x:dx,y:dy,width:drawWidth,height:drawHeight}});
  }
  sheets.push({bytes:encodeReviewPng({width,height,rgba}),width,height,candidateMap:map,tiles});
 }
 return {bytes:sheets[0].bytes,sheetBytes:sheets[0].bytes,width:sheets[0].width,height:sheets[0].height,candidateMap,sheets};
}
module.exports={createPlanCandidateSheet};
