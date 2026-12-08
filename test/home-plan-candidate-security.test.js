const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Layout=require('../home-layout-model');
const {createHomePlanUnderstanding}=require('../lib/services/home-plan-understanding');
const {encodeReviewPng}=require('../lib/adapters/plan-review-png');
function metadataChunk(text){const data=Buffer.from(text),type=Buffer.from('tEXt'),chunk=Buffer.alloc(data.length+12);chunk.writeUInt32BE(data.length);type.copy(chunk,4);data.copy(chunk,8);let crc=0xffffffff;for(const byte of Buffer.concat([type,data])){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;}chunk.writeUInt32BE((crc^0xffffffff)>>>0,data.length+8);return chunk;}
function fixture(t,{revoked=false,consent=true}={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-plan-security-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 const plain=encodeReviewPng({width:400,height:300,rgba:Buffer.alloc(400*300*4,255)}),secret='synthetic-private-metadata-must-not-be-uploaded';
 const bytes=Buffer.concat([plain.subarray(0,33),metadataChunk('Comment\0'+secret),plain.subarray(33)]);
 const plan={imageId:'00000000-0000-0000-0000-000000000000',x:0,z:0,width:20,depth:15,rotation:0,opacity:.7},layout={...Layout.empty(),plan,revision:1},calls=[];
 const value={rooms:[{name:'Synthetic room',kind:'living',polygon:[[200,200],[700,200],[700,700],[200,700]]}]};
 const service=createHomePlanUnderstanding({config:{ai:{model:'synthetic',baseUrl:'https://synthetic.invalid/chat'}},store:{get:()=>structuredClone(layout),image:()=>bytes},dataDir,TokenUsage:{recordFromResponse(){}},request:async(_url,options)=>{calls.push(JSON.parse(options.body));return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}]}));}});
 return {service,calls,secret,layout,input:{plan,revision:1,consent,assertAuthorized:()=>{if(revoked)throw Object.assign(Error('revoked'),{status:403});}}};
}
test('free-geometry fallback must strip PNG metadata from every dispatched image',async t=>{
 const f=fixture(t),proposal=await f.service.analyze(f.input);assert.match(proposal.warnings.join(' '),/模型推断轮廓/);assert.equal(f.calls.length,2);
 for(const call of f.calls)for(const part of call.messages[0].content.filter(part=>part.type==='image_url'))assert.equal(Buffer.from(part.image_url.url.split(',')[1],'base64').includes(Buffer.from(f.secret)),false,'image metadata was uploaded through fallback');
});
test('missing consent, revoked authority and pre-cancelled signals dispatch no paid model request',async t=>{
 for(const options of [{consent:false},{revoked:true},{}]){const f=fixture(t,options),controller=new AbortController();if(!Object.keys(options).length)controller.abort();await assert.rejects(f.service.analyze({...f.input,signal:controller.signal}));assert.equal(f.calls.length,0);assert.equal(f.service.get().proposal,null);assert.equal(f.layout.rooms.length,0);}
});
test('nonstandard provider HTTP status rejects the attempt without an uncaught process exception',()=>{
 const {spawnSync}=require('node:child_process');
 const script=`const http=require('node:http');const {createFloorplanModelRequest}=require('./lib/adapters/floorplan-model-request');process.on('uncaughtException',()=>process.exit(13));const server=http.createServer((_req,res)=>{res.writeHead(600);res.end('{}');});server.listen(0,'127.0.0.1',async()=>{try{await createFloorplanModelRequest({timeoutMs:500})( 'http://127.0.0.1:'+server.address().port,{method:'POST',body:'{}'});process.exitCode=2;}catch{process.exitCode=0;}finally{server.close();}});`;
 const child=spawnSync(process.execPath,['-e',script],{cwd:path.resolve(__dirname,'..'),timeout:3000,encoding:'utf8'});
 assert.equal(child.error,undefined);assert.equal(child.status,0,'provider response must reject safely rather than crash');
});
