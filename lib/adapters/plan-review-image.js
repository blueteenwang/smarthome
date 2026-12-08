const {decodeReviewPng,encodeReviewPng}=require('./plan-review-png');
const ownData=(object,key)=>{
  if(!object||typeof object!=='object')return undefined;
  const descriptor=Object.getOwnPropertyDescriptor(object,key);return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined;
};
function points(value){
  if(!Array.isArray(value)||value.length<3||value.length>32)return null;
  const result=[];
  for(let i=0;i<value.length;i++){
    const point=ownData(value,String(i));if(!Array.isArray(point)||point.length!==2)return null;
    const x=ownData(point,'0'),y=ownData(point,'1');
    if(![x,y].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1000))return null;
    result.push([x,y]);
  }
  return result;
}
/** A private image detail for geometry review, with explicit reversible mapping.
 * Cropping follows proposed room bounds, never image-specific coordinates or walls. */
function createPlanReviewImage(bytes,rawProposal){
  const image=decodeReviewPng(bytes),rooms=ownData(rawProposal,'rooms');
  if(!image||!Array.isArray(rooms)||rooms.length>40)return null;
  const polygons=[];
  for(let i=0;i<rooms.length;i++){
    const room=ownData(rooms,String(i)),polygon=points(ownData(room,'polygon'));
    if(polygon&&Math.abs(polygon.reduce((sum,p,i)=>{const q=polygon[(i+1)%polygon.length];return sum+p[0]*q[1]-q[0]*p[1];},0))>1e-7)polygons.push(polygon);
  }
  if(!polygons.length)return null;
  const all=polygons.flat(),xs=all.map(p=>p[0]/1000*image.width),ys=all.map(p=>p[1]/1000*image.height);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  if(right-left<32||bottom-top<32)return null;
  const x=Math.max(0,Math.floor(left-image.width*.04)),y=Math.max(0,Math.floor(top-image.height*.04));
  const endX=Math.min(image.width,Math.ceil(right+image.width*.04)),endY=Math.min(image.height,Math.ceil(bottom+image.height*.04));
  const width=endX-x,height=endY-y;
  if(width*height>image.width*image.height*.85)return null;
  const rgba=Buffer.alloc(width*height*4);
  for(let row=0;row<height;row++)image.rgba.copy(rgba,row*width*4,((y+row)*image.width+x)*4,((y+row)*image.width+x+width)*4);
  function transform(polygon,toOriginal){
    const input=points(polygon);if(!input)throw Error('图纸轮廓坐标无效');
    return input.map(([px,py])=>{
      const output=toOriginal?[(x+px/1000*width)/image.width*1000,(y+py/1000*height)/image.height*1000]:
        [(px/1000*image.width-x)/width*1000,(py/1000*image.height-y)/height*1000];
      if(output.some(n=>!Number.isFinite(n)||n< -1e-7||n>1000+1e-7))throw Error('图纸轮廓超出细节图范围');
      return output.map(n=>Math.max(0,Math.min(1000,n)));
    });
  }
  return {bytes:encodeReviewPng({width,height,rgba}),width,height,originalWidth:image.width,originalHeight:image.height,
    rect:{x,y,width,height},toOriginal:polygon=>transform(polygon,true),toDetail:polygon=>transform(polygon,false)};
}
module.exports={createPlanReviewImage};
