const {decodeReviewPng,encodeReviewPng}=require('./plan-review-png');
const DIGITS=['111101101101111','010110010010111','111001111100111','111001111001111','101101111001001','111100111001111','111100111101111','111001001001001','111101111101111','111101111001111'];
function inside(p,polygon){let odd=false;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
 const a=polygon[i],b=polygon[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])odd=!odd;
}return odd;}
function crossings(polygon,y){const xs=[];for(let i=0;i<polygon.length;i++){
 const a=polygon[i],b=polygon[(i+1)%polygon.length];if((a[1]>y)!==(b[1]>y))xs.push(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]));
}return xs.sort((a,b)=>a-b);}
function labelPoint(polygon){
 let twiceArea=0,cx=0,cy=0;for(let i=0;i<polygon.length;i++){const a=polygon[i],b=polygon[(i+1)%polygon.length],cross=a[0]*b[1]-b[0]*a[1];twiceArea+=cross;cx+=(a[0]+b[0])*cross;cy+=(a[1]+b[1])*cross;}
 if(Math.abs(twiceArea)<1e-6)return null;
 const centroid=[cx/(3*twiceArea),cy/(3*twiceArea)];
 // Keep the number away from the room name usually printed at its centre.
 const top=Math.min(...polygon.map(p=>p[1])),bottom=Math.max(...polygon.map(p=>p[1]));
 const upper=[centroid[0],top+(bottom-top)*.22];
 if(inside(upper,polygon))return upper;if(inside(centroid,polygon))return centroid;
 let best=null,score=-1;
 // Search across the interior instead of placing labels in the void of a concave room.
 for(let row=0;row<41;row++){const y=top+(bottom-top)*(row+.5)/41,xs=crossings(polygon,y);
  for(let i=0;i+1<xs.length;i+=2){const width=xs[i+1]-xs[i],candidate=[(xs[i]+xs[i+1])/2,y];const value=width/(1+Math.abs(y-centroid[1])/(bottom-top));if(value>score&&inside(candidate,polygon)){best=candidate;score=value;}}
 }return best;
}
/** Number structural candidates on a private copy of the image. IDs are opaque;
 * labels contain only sequence numbers, never household/device metadata. */
function createPlanCandidateImage(bytes,candidates){
 const image=decodeReviewPng(bytes);if(!image||!Array.isArray(candidates)||!candidates.length||candidates.length>60)return null;
 const ids=new Set(),polygons=[];
 for(const candidate of candidates){
  if(!candidate||typeof candidate.id!=='string'||!candidate.id||candidate.id.length>200||ids.has(candidate.id)||!Array.isArray(candidate.polygon)||candidate.polygon.length<3||candidate.polygon.length>64)return null;
  const polygon=[];for(const point of candidate.polygon){if(!Array.isArray(point)||point.length!==2||point.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1000))return null;polygon.push([point[0]*image.width/1000,point[1]*image.height/1000]);}
  const center=labelPoint(polygon);if(!center)return null;ids.add(candidate.id);polygons.push({id:candidate.id,polygon,center});
 }
 const rgba=Buffer.from(image.rgba),{width,height}=image,scale=Math.max(1,Math.round(Math.min(width,height)/300)),lineWidth=Math.max(1,Math.round(Math.min(width,height)/650));
 function pixel(x,y,color,alpha=1){x=Math.round(x);y=Math.round(y);if(x<0||y<0||x>=width||y>=height)return;const offset=(y*width+x)*4;for(let c=0;c<3;c++)rgba[offset+c]=Math.round(rgba[offset+c]*(1-alpha)+color[c]*alpha);rgba[offset+3]=255;}
 function rect(x,y,w,h,color){for(let row=Math.max(0,Math.floor(y));row<Math.min(height,y+h);row++)for(let col=Math.max(0,Math.floor(x));col<Math.min(width,x+w);col++)pixel(col,row,color);}
 function line(a,b,color,radius){const count=Math.max(1,Math.ceil(Math.max(Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]))));for(let step=0;step<=count;step++){
  const x=a[0]+(b[0]-a[0])*step/count,y=a[1]+(b[1]-a[1])*step/count;
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++)pixel(x+dx,y+dy,color);
 }}
 const labels=[],candidateMap=Object.create(null);
 polygons.forEach(({id,polygon,center},i)=>{
  const ys=polygon.map(p=>p[1]);for(let y=Math.max(0,Math.floor(Math.min(...ys)));y<Math.min(height,Math.ceil(Math.max(...ys)));y++){
   const xs=crossings(polygon,y+.5);for(let k=0;k+1<xs.length;k+=2)for(let x=Math.max(0,Math.ceil(xs[k]));x<Math.min(width,xs[k+1]);x++)pixel(x,y,[0,174,215],.08);
  }
  for(let k=0;k<polygon.length;k++)line(polygon[k],polygon[(k+1)%polygon.length],[255,255,255],lineWidth+1);
  for(let k=0;k<polygon.length;k++)line(polygon[k],polygon[(k+1)%polygon.length],[0,103,131],lineWidth-1);
  const index=i+1,text=String(index),w=(text.length*4+1)*scale,h=7*scale;
  const x=Math.max(0,Math.min(width-w,Math.round(center[0]-w/2))),y=Math.max(0,Math.min(height-h,Math.round(center[1]-h/2)));
  rect(x-scale,y-scale,w+scale*2,h+scale*2,[255,255,255]);rect(x,y,w,h,[0,66,84]);
  [...text].forEach((digit,k)=>{for(let row=0;row<5;row++)for(let col=0;col<3;col++)if(DIGITS[Number(digit)][row*3+col]==='1')rect(x+(1+k*4+col)*scale,y+(1+row)*scale,scale,scale,[255,255,255]);});
  candidateMap[index]=id;labels.push({index,id,x:center[0],y:center[1]});
 });
 return {bytes:encodeReviewPng({width,height,rgba}),width,height,candidateMap,labels};
}
module.exports={createPlanCandidateImage};
