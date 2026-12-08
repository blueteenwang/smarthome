const test=require('node:test'),assert=require('node:assert/strict'),zlib=require('node:zlib');
const {createPlanReviewImage}=require('../lib/adapters/plan-review-image');
const {decodeReviewPng,encodeReviewPng}=require('../lib/adapters/plan-review-png');
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const chunk=(name,data)=>{const bytes=Buffer.alloc(data.length+12);bytes.writeUInt32BE(data.length);bytes.write(name,4);data.copy(bytes,8);bytes.writeUInt32BE(zlib.crc32(bytes.subarray(4,8+data.length)),8+data.length);return bytes;};
function png({width=400,height=300,type=6,depth=8,interlace=0,raw,extra=[]}={}){const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=depth;header[9]=type;header[12]=interlace;const channels={0:1,2:3,3:1,4:2,6:4}[type]||1;return Buffer.concat([signature,chunk('IHDR',header),...extra,chunk('IDAT',zlib.deflateSync(raw||Buffer.alloc(height*(width*channels+1)))),chunk('IEND',Buffer.alloc(0))]);}
const proposal=(polygon=[[250,250],[750,250],[750,750],[250,750]])=>({rooms:[{polygon}]});
function gradient(width,height){const rgba=Buffer.alloc(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const n=(y*width+x)*4;rgba[n]=x%256;rgba[n+1]=y%256;rgba[n+2]=(x+y)%256;rgba[n+3]=(x*y)%256;}return {width,height,rgba};}
function assertPoints(actual,expected){assert.equal(actual.length,expected.length);for(let i=0;i<actual.length;i++)for(let j=0;j<2;j++)assert.ok(Math.abs(actual[i][j]-expected[i][j])<1e-9);}
test('detail crop uses all room bounds plus original-image margins and copies exact RGBA pixels without mutating input',()=>{
 const image=gradient(400,300),input=encodeReviewPng(image),before=Buffer.from(input),raw={rooms:[{polygon:[[200,300],[400,300],[400,700],[200,700]]},{polygon:[[450,400],[600,400],[600,600],[450,600]]}]};
 const copy=structuredClone(raw),detail=createPlanReviewImage(input,raw);assert.ok(detail);assert.deepEqual(detail.rect,{x:64,y:78,width:192,height:144});assert.equal(detail.originalWidth,400);assert.equal(detail.originalHeight,300);assert.deepEqual(input,before);assert.deepEqual(raw,copy);
 const decoded=decodeReviewPng(detail.bytes);assert.equal(decoded.width,192);assert.equal(decoded.height,144);for(const [x,y]of [[0,0],[191,143],[80,63]])assert.deepEqual(decoded.rgba.subarray((y*192+x)*4,(y*192+x)*4+4),image.rgba.subarray(((y+78)*400+x+64)*4,((y+78)*400+x+64)*4+4));
});
test('normalised detail coordinates roundtrip through actual integer crop on independently rounded axes',()=>{
 const raw=proposal(),detail=createPlanReviewImage(encodeReviewPng(gradient(101,97)),raw);assert.ok(detail);assert.deepEqual(detail.rect,{x:21,y:20,width:59,height:57});const original=raw.rooms[0].polygon;
 assertPoints(detail.toOriginal(detail.toDetail(original)),original);
 assertPoints(detail.toOriginal([[0,0],[1000,0],[1000,1000],[0,1000]]),[[21/101*1000,20/97*1000],[80/101*1000,20/97*1000],[80/101*1000,77/97*1000],[21/101*1000,77/97*1000]]);
});
test('image-edge proposals clamp crop to source bounds and transforms reject outside or malformed coordinates',()=>{
 const detail=createPlanReviewImage(encodeReviewPng(gradient(400,300)),proposal([[0,0],[400,0],[400,500],[0,500]]));assert.ok(detail);assert.deepEqual(detail.rect,{x:0,y:0,width:176,height:162});
 for(const invalid of [[[0,0],[1001,0],[0,500]],[[0,0],[NaN,0],[0,500]],[[0,0],[Infinity,0],[0,500]],[[0,0],[1,1]]])assert.throws(()=>detail.toOriginal(invalid),/坐标无效/);
 assert.throws(()=>detail.toDetail([[0,0],[1000,0],[1000,1000]]),/超出细节图/);
});
test('unhelpful full-image and tiny or invalid room spans return null without executing accessors',()=>{
 const image=encodeReviewPng(gradient(400,300));assert.equal(createPlanReviewImage(image,proposal([[0,0],[1000,0],[1000,1000],[0,1000]])),null);assert.equal(createPlanReviewImage(image,proposal([[100,100],[110,100],[110,110],[100,110]])),null);assert.equal(createPlanReviewImage(image,proposal([[100,100],[200,200],[300,300]])),null);
 for(const raw of [{rooms:[]},{rooms:new Array(41).fill({polygon:proposal().rooms[0].polygon})},proposal([[0,0],[NaN,0],[0,400]])])assert.equal(createPlanReviewImage(image,raw),null);
 let accessed=false;const room={};Object.defineProperty(room,'polygon',{get(){accessed=true;throw Error('untrusted')}});assert.equal(createPlanReviewImage(image,{rooms:[room]}),null);assert.equal(accessed,false);
 const raw={rooms:[room,proposal().rooms[0]]};assert.ok(createPlanReviewImage(image,raw));assert.equal(accessed,false);
});
test('PNG metadata is stripped from detail output and unsupported encodings fail safely',()=>{
 const bytes=png({extra:[chunk('tEXt',Buffer.from('Author\0synthetic-private-metadata')),chunk('eXIf',Buffer.from('synthetic-location'))]});const detail=createPlanReviewImage(bytes,proposal());assert.ok(detail);assert.equal(detail.bytes.includes(Buffer.from('synthetic-private-metadata')),false);const types=[];for(let offset=8;offset<detail.bytes.length;){types.push(detail.bytes.toString('ascii',offset+4,offset+8));offset+=detail.bytes.readUInt32BE(offset)+12;}assert.deepEqual(types,['IHDR','IDAT','IEND']);
 for(const invalid of [Buffer.from('notpng'),bytes.subarray(0,bytes.length-1),png({interlace:1}),png({depth:16}),png({width:2049,height:2}),png({width:1,height:1,raw:Buffer.alloc(1000000)}),Buffer.alloc(8*1024*1024+1)])assert.equal(createPlanReviewImage(invalid,proposal()),null);
 const corrupt=Buffer.from(bytes);corrupt[30]^=1;assert.equal(createPlanReviewImage(corrupt,proposal()),null);
});
test('8-bit RGB, gray, gray-alpha and palette transparency decode correctly for detail preparation',()=>{
 const cases=[{type:2,raw:Buffer.from([0,10,20,30]),expected:[10,20,30,255]}, {type:0,raw:Buffer.from([0,72]),expected:[72,72,72,255]}, {type:4,raw:Buffer.from([0,72,80]),expected:[72,72,72,80]}, {type:3,raw:Buffer.from([0,1]),extra:[chunk('PLTE',Buffer.from([10,20,30,40,50,60])),chunk('tRNS',Buffer.from([255,12]))],expected:[40,50,60,12]}];
 for(const row of cases){const image=decodeReviewPng(png({width:1,height:1,...row}));assert.ok(image);assert.deepEqual([...image.rgba],row.expected);}
 assert.equal(decodeReviewPng(png({width:1,height:1,type:3,raw:Buffer.from([0,2]),extra:[chunk('PLTE',Buffer.from([10,20,30]))]})),null);
});
test('all five PNG row filters retain exact browser pixels',()=>{
 const width=3,height=5,channels=4,stride=width*channels,image=gradient(width,height),raw=Buffer.alloc(height*(stride+1));const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c};
 for(let y=0;y<height;y++){raw[y*(stride+1)]=y;for(let x=0;x<stride;x++){const a=x>=channels?image.rgba[y*stride+x-channels]:0,b=y?image.rgba[(y-1)*stride+x]:0,c=y&&x>=channels?image.rgba[(y-1)*stride+x-channels]:0;const prediction=y===0?0:y===1?a:y===2?b:y===3?Math.floor((a+b)/2):paeth(a,b,c);raw[y*(stride+1)+1+x]=(image.rgba[y*stride+x]-prediction)&255;}}
 assert.deepEqual(decodeReviewPng(png({width,height,raw})).rgba,image.rgba);
});
