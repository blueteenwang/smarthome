const test=require('node:test'),assert=require('node:assert/strict');
const Layout=require('../home-layout-model');
const {createPlanLocalCandidates:create}=require('../lib/adapters/plan-local-candidates');
const {encodeReviewPng:encode,decodeReviewPng:decode}=require('../lib/adapters/plan-review-png');
function synthetic(width=400,height=300,columns=2,rows=1){
 const rgba=Buffer.alloc(width*height*4,255),wall=(x0,y0,x1,y1)=>{for(let y=Math.floor(y0);y<Math.ceil(y1);y++)for(let x=Math.floor(x0);x<Math.ceil(x1);x++){if(x>=0&&y>=0&&x<width&&y<height)rgba.set([20,20,20,255],(y*width+x)*4);}};
 const cellWidth=width/columns,cellHeight=height/rows;
 for(let row=0;row<rows;row++)for(let col=0;col<columns;col++){
  const x0=col*cellWidth+cellWidth*.1,x1=(col+1)*cellWidth-cellWidth*.1,y0=row*cellHeight+cellHeight*.1,y1=(row+1)*cellHeight-cellHeight*.1,t=Math.max(3,Math.min(cellWidth,cellHeight)*.04);
  wall(x0,y0,x1,y0+t);wall(x0,y1-t,x1,y1);wall(x0,y0,x0+t,y1);wall(x1-t,y0,x1,y1);
 }return encode({width,height,rgba});
}
function validateCandidates(result,plan){
 assert.ok(result&&result.candidates.length);const ids=new Set();
 for(const candidate of result.candidates){assert.ok(!ids.has(candidate.id));ids.add(candidate.id);assert.ok(candidate.polygon.every(point=>point.every(n=>Number.isFinite(n)&&n>=0&&n<=1000)));
  const points=candidate.polygon.map(([u,v])=>({x:u/1000*plan.width,z:v/1000*plan.depth}));
  const cx=points.reduce((sum,p)=>sum+p.x,0)/points.length,cz=points.reduce((sum,p)=>sum+p.z,0)/points.length;
  assert.doesNotThrow(()=>Layout.validate({...Layout.empty(),rooms:[{id:'synthetic-room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#40586b',points:points.map(p=>({x:p.x-cx,z:p.z-cz})),openings:[]}]}));
 }
}
test('actual PNG structural path emits canonical valid candidates without mutating pixels or plan',async()=>{
 const bytes=synthetic(),before=Buffer.from(bytes),plan={width:20,depth:11,x:8,z:-9,rotation:43},snapshot=structuredClone(plan),result=await create(bytes,plan);
 assert.equal(result.candidates.length,2);assert.equal(result.width,400);assert.equal(result.height,300);validateCandidates(result,plan);assert.deepEqual(bytes,before);assert.deepEqual(plan,snapshot);
});
test('uniform and nonuniform physical dimensions do not relocate rectangular image-space rooms',async()=>{
 const bytes=synthetic(),plans=[{width:20,depth:15},{width:35,depth:8},{width:8,depth:35}],results=[];
 for(const plan of plans){const result=await create(bytes,plan);validateCandidates(result,plan);results.push(result.candidates);}
 for(const candidates of results.slice(1)){assert.equal(candidates.length,results[0].length);for(let i=0;i<candidates.length;i++)for(let j=0;j<candidates[i].polygon.length;j++)for(let k=0;k<2;k++)assert.ok(Math.abs(candidates[i].polygon[j][k]-results[0][i].polygon[j][k])<1e-7);}
});
test('half-pixel bilinear reduction preserves large non-square PNG room location and validates against physical aspect',async()=>{
 const bytes=synthetic(1801,1207),plan={width:18.4,depth:11.7},result=await create(bytes,plan);validateCandidates(result,plan);assert.equal(result.width,1801);assert.equal(result.height,1207);assert.equal(result.candidates.length,2);
 const small=await create(synthetic(600,402),plan);
 const bounds=p=>[Math.min(...p.map(p=>p[0])),Math.min(...p.map(p=>p[1])),Math.max(...p.map(p=>p[0])),Math.max(...p.map(p=>p[1]))];
 for(let i=0;i<2;i++){const a=bounds(result.candidates[i].polygon),b=bounds(small.candidates[i].polygon);a.forEach((n,j)=>assert.ok(Math.abs(n-b[j])<8,`${n} vs ${b[j]}`));}
});
test('empty, malformed, unsupported and over-budget image inputs fail without candidate fabrication',async()=>{
 for(const bytes of [Buffer.alloc(0),Buffer.alloc(40),Buffer.alloc(8*1024*1024+1),encode({width:8,height:8,rgba:Buffer.alloc(8*8*4,255)}),encode({width:400,height:300,rgba:Buffer.alloc(400*300*4,255)})])assert.equal(await create(bytes,{width:20,depth:15}),null);
 const broken=Buffer.from(synthetic());broken[24]=16;assert.equal(await create(broken,{width:20,depth:15}),null);
});
test('over forty separate canonical candidates are rejected as a batch rather than silently truncated',async()=>{
 const bytes=synthetic(1200,1200,7,6),result=await create(bytes,{width:40,depth:40});assert.equal(result,null);
});
function metadataChunk(text){
 const data=Buffer.from(text),type=Buffer.from('tEXt'),chunk=Buffer.alloc(data.length+12);chunk.writeUInt32BE(data.length);type.copy(chunk,4);data.copy(chunk,8);
 let crc=0xffffffff;for(const byte of Buffer.concat([type,data])){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;}chunk.writeUInt32BE((crc^0xffffffff)>>>0,data.length+8);return chunk;
}
test('PNG metadata cannot influence candidate coordinates or be returned as household context',async()=>{
 const plain=synthetic(),withMetadata=Buffer.concat([plain.subarray(0,33),metadataChunk('Comment\0synthetic-private-context-do-not-forward'),plain.subarray(33)]),plan={width:20,depth:15};
 const first=await create(plain,plan),second=await create(withMetadata,plan);assert.deepEqual(second,first);assert.equal(JSON.stringify(second).includes('synthetic-private-context'),false);
});
test('invalid physical dimensions produce no usable room coordinates',async()=>{
 for(const plan of [{width:0,depth:20},{width:NaN,depth:20},{width:20,depth:Infinity},{width:-1,depth:20},{width:"20",depth:20},{width:20,depth:-20}])assert.equal(await create(synthetic(),plan),null);
});
