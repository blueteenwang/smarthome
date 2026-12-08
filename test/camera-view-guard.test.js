const test=require('node:test'),assert=require('node:assert/strict');
const {viewSignature,compareViews}=require('../lib/camera-view-guard');
function image(width=480,height=360,{shift=0,brightness=0,gain=1,local=false}={}){
 const data=Buffer.alloc(width*height*3);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const u=(x+shift)/width,v=y/height;
  // Static room structure with varied vertical dividers and horizontal furniture edges.
  let value=65+70*Math.sin(u*21)+35*Math.cos(v*17)+30*Math.sin(u*7+v*11);
  if(u>.25&&u<.42&&v>.26&&v<.73)value=205;
  if(u>.62&&u<.85&&v>.45&&v<.81)value=38;
  if(local&&x>width*.46&&x<width*.55&&y>height*.35&&y<height*.62)value=20;
  value=Math.max(0,Math.min(255,Math.round(value*gain+brightness)));
  const i=(y*width+x)*3;data[i]=value;data[i+1]=value;data[i+2]=value;
 }
 return {data,width,height,channels:3};
}
test('same scene and global brightness/gain changes preserve view without storing pixels',()=>{
 const original=image(),reference=viewSignature(original);assert.equal(reference.data,undefined);assert.equal(reference.cells.length,432);
 for(const frame of [image(),image(480,360,{brightness:18}),image(480,360,{gain:.8,brightness:15}),image(960,720)]){
  const result=compareViews(reference,viewSignature(frame));assert.equal(result.reliable,true);assert.equal(result.changed,false,JSON.stringify(result));
 }
});
test('localized foreground movement is tolerated but large structural shifts are detected',()=>{
 const reference=viewSignature(image());
 assert.equal(compareViews(reference,viewSignature(image(480,360,{local:true}))).changed,false);
 for(const shift of [95,-110,170]){
  const result=compareViews(reference,viewSignature(image(480,360,{shift})));assert.equal(result.reliable,true);assert.equal(result.changed,true,JSON.stringify(result));
 }
});
test('insufficient detail and invalid frames never masquerade as a positive matched-view proof',()=>{
 const plain={data:Buffer.alloc(480*360*3,120),width:480,height:360},signature=viewSignature(plain);
 assert.deepEqual(compareViews(signature,signature),{changed:false,reliable:false,score:0,reason:'insufficient_detail'});
 assert.equal(viewSignature({data:Buffer.alloc(4),width:480,height:360}),null);
 assert.equal(compareViews(null,signature).reason,'signature_unavailable');
 const malformed={...signature,cells:signature.cells.slice(1)};assert.equal(compareViews(signature,malformed).reliable,false);
});
test('aspect ratio changes force a view change while RGB/RGBA decode paths agree',()=>{
 const frame=image(),reference=viewSignature(frame),data=Buffer.alloc(frame.width*frame.height*4);
 for(let i=0;i<frame.width*frame.height;i++){frame.data.copy(data,i*4,i*3,i*3+3);data[i*4+3]=255;}
 assert.equal(compareViews(reference,viewSignature({...frame,data,channels:4})).changed,false);
 assert.deepEqual(compareViews(reference,{...reference,aspect:1}),{changed:true,reliable:true,score:1,reason:'frame_shape_changed'});
});
