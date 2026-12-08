const test=require('node:test'),assert=require('node:assert/strict');
const {decodeYolox,detectYolox}=require('../lib/adapters/local-yolox-detector');
function blank(size){return new Float32Array([8,16,32].reduce((n,s)=>n+(size/s)**2,0)*85);}
function put(out,index,{label=0,confidence=.9,objectness=.8,cx=320,cy=144,w=128,h=144,gx=40,gy=18,stride=8}={}){const j=index*85;out[j]=(cx/stride)-gx;out[j+1]=(cy/stride)-gy;out[j+2]=Math.log(w/stride);out[j+3]=Math.log(h/stride);out[j+4]=objectness;out[j+5+label]=confidence;}
test('YOLOX decodes letterbox into original coordinates, suppresses duplicates and excludes non-target classes',()=>{
 const out=blank(640),index=18*80+40;put(out,index);put(out,index+1,{gx:41,confidence:.8});put(out,index+2,{gx:42,label:59});
 const rows=decodeYolox(out,{size:640,width:1280,height:720,ratio:.5});assert.equal(rows.length,1);assert.equal(rows[0].kind,'person');rows[0].bbox.forEach((v,i)=>assert.ok(Math.abs(v-[.4,.2,.2,.4][i])<1e-6));assert.ok(rows[0].confidence>.7);
 assert.throws(()=>decodeYolox(new Float32Array(1),{size:640,width:1280,height:720,ratio:.5}),/invalid_yolox_output/);
});
test('YOLOX preprocessing uses BGR float32, top-left padding and preserves independent full-frame signature',async()=>{
 let feed;const size=416,signature={synthetic:true},sharp=()=>({rotate(){return this;},removeAlpha(){return this;},toColourspace(){return this;},resize(w,h){this.w=w;this.h=h;return this;},raw(){return this;},async toBuffer(){const data=Buffer.alloc(this.w*this.h*3);for(let i=0;i<data.length;i+=3){data[i]=10;data[i+1]=20;data[i+2]=30;}return {data,info:{width:this.w,height:this.h,channels:3}};}});
 const session={inputMetadata:[{type:'float32',shape:[1,3,size,size]}],inputNames:['images'],outputNames:['output'],async run(value){feed=value.images;return {output:{dims:[1,3549,85],data:blank(size)}};}};
 const ort={Tensor:class{constructor(type,data,dims){Object.assign(this,{type,data,dims});}}};const r=await detectYolox({jpeg:Buffer.from('synthetic'),metadata:{width:800,height:400},sharp,ort,session,threshold:.5,maxObjects:32,viewSignature:signature});
 assert.equal(feed.type,'float32');assert.deepEqual(feed.dims,[1,3,416,416]);assert.equal(feed.data[0],30);assert.equal(feed.data[size*size],20);assert.equal(feed.data[size*size*2],10);assert.equal(feed.data[300*size],114);assert.equal(r.width,800);assert.equal(r.height,400);assert.deepEqual(r.objects,[]);assert.equal(r.viewSignature,signature);
});

test('malformed model scores and overflowing box dimensions cannot become people',()=>{
 for(const mode of ['overflow','negative','nan']){const out=blank(640),index=18*80+40;put(out,index);const j=index*85;if(mode==='overflow')out[j+2]=1000;if(mode==='negative'){out[j+4]=-1;out[j+5]=-.9;for(let c=1;c<80;c++)out[j+5+c]=-1;}if(mode==='nan')out[j]=NaN;assert.deepEqual(decodeYolox(out,{size:640,width:1280,height:720,ratio:.5}),[]);}
});
test('wide-frame scan uses at most six same-frame crops and maps an unclipped seated person back to the whole image',async()=>{
 let region=null,calls=0;const size=416,signature={whole:true};
 const sharp=()=>({rotate(){return this;},removeAlpha(){return this;},toColourspace(){return this;},extract(value){this.region=value;return this;},resize(w,h){this.w=w;this.h=h;return this;},raw(){return this;},async toBuffer(){region=this.region;return {data:Buffer.alloc(this.w*this.h*3),info:{width:this.w,height:this.h,channels:3}};}});
 const session={inputMetadata:[{type:'float32',shape:[1,3,size,size]}],inputNames:['images'],outputNames:['output'],async run(){calls++;const data=blank(size);if(!region)put(data,10*52+10,{cx:350,cy:100,w:40,h:30,gx:10,gy:10});if(region?.left===0&&region.top===300){const ratio=size/1000;put(data,10*52+10,{cx:350*ratio,cy:300*ratio,w:300*ratio,h:200*ratio,gx:10,gy:10});}return {output:{dims:[1,3549,85],data}};}};
 const r=await detectYolox({jpeg:Buffer.from('synthetic'),metadata:{width:2000,height:1000},sharp,ort:{Tensor:class{}},session,threshold:.5,maxObjects:32,viewSignature:signature});
 assert.equal(calls,7);assert.equal(r.objects.length,2);r.objects.find(o=>o.bbox[0]<.2).bbox.forEach((v,i)=>assert.ok(Math.abs(v-[.1,.5,.15,.2][i])<1e-6));assert.equal(r.viewSignature,signature);
});
