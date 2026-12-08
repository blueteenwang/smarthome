const test=require('node:test'),assert=require('node:assert/strict');
const {readFloorplanModelResponse:read}=require('../lib/adapters/floorplan-model-response');
const event=value=>'data: '+(typeof value==='string'?value:JSON.stringify(value))+'\n\n';
const choice=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
const stream=(tail='[DONE]')=>event(choice({reasoning_content:'private reasoning'}))+event(choice({content:'{"rooms":'}))+event(choice({content:'[]}'},'stop'))+event({choices:[],usage:{prompt_tokens:31,completion_tokens:12,total_tokens:43}})+(tail?event(tail):'');
function response(bytes,type='text/event-stream',step=7){return {headers:new Headers({'content-type':type}),body:{async *[Symbol.asyncIterator](){const data=Buffer.from(bytes);for(let offset=0;offset<data.length;offset+=step)yield data.subarray(offset,offset+step);}}};}
test('JSON compatibility returns only final answer and exact accounting, excluding reasoning',async()=>{
 const value=await read(response(JSON.stringify({choices:[{message:{content:'{"rooms":[]}',reasoning_content:'private'}}],usage:{total_tokens:4}}),'application/json'));
 assert.deepEqual(value,{choices:[{message:{content:'{"rooms":[]}'}}],usage:{total_tokens:4}});assert.equal(JSON.stringify(value).includes('private'),false);
});
test('SSE tolerates UTF8 split bytes, CRLF, comments, multiple data lines and final usage after stop',async()=>{
 const data=': keepalive\r\n\r\n'+event(choice({content:'你好'})).replace(/\n/g,'\r\n')+'data: {"choices":\n'+'data: [{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n'+event({choices:[],usage:{completion_tokens:2}})+event('[DONE]');
 const result=await read(response(data,'text/event-stream',1));assert.equal(result.choices[0].message.content,'你好');assert.deepEqual(result.usage,{completion_tokens:2});
});
test('SSE ignores reasoning and retains trailing usage; missing content type is detected',async()=>{
 const result=await read(response(stream(),'application/octet-stream'));assert.equal(result.choices[0].message.content,'{"rooms":[]}');assert.deepEqual(result.usage,{prompt_tokens:31,completion_tokens:12,total_tokens:43});assert.equal(JSON.stringify(result).includes('reasoning'),false);
});
for(const [name,data]of Object.entries({
 missingDone:stream(''),missingStop:event(choice({content:'answer'}))+event('[DONE]'),
 truncated:event(choice({content:'answer'},'length'))+event('[DONE]'),
 blocked:event(choice({content:'answer'},'content_filter'))+event('[DONE]'),
 providerError:event({error:{message:'https://private.example/?key=secret'}}),
 namedError:'event: error\ndata: private secret\n\n',
 malformed:'data: {invalid private\n\n',
 afterDone:stream()+event(choice({content:'extra'})),
 postStop:event(choice({content:'first'},'stop'))+event(choice({content:'second'}))+event('[DONE]'),
 reasoningOnly:event(choice({reasoning_content:'private'},'stop'))+event('[DONE]'),
 tool:event(choice({tool_calls:[{}]},'stop'))+event('[DONE]'),
 multipleChoices:event({choices:[{index:1,delta:{content:'private'},finish_reason:'stop'}]})+event('[DONE]'),
}))test('rejects incomplete or unsafe '+name+' without exposing provider text',async()=>{
 await assert.rejects(read(response(data)),error=>error.message==='模型响应无效或未完整返回');
});
test('size limit counts bytes and invalid UTF8 cannot be silently substituted',async()=>{
 await assert.rejects(read(response(Buffer.alloc(2*1024*1024+1,65),'application/json',65536)),/过大/);
 await assert.rejects(read(response(Buffer.from([0xff]),'application/json')),/响应无效/);
});
test('AbortSignal promptly stops stalled body and closes iterator without waiting for return',async()=>{
 let entered,returned=false;const gate=new Promise(resolve=>entered=resolve),controller=new AbortController();
 const body={ [Symbol.asyncIterator](){return {next(){entered();return new Promise(()=>{});},return(){returned=true;return new Promise(()=>{});}};}};
 const pending=read({body},{signal:controller.signal});await gate;controller.abort();await assert.rejects(pending,/取消/);assert.equal(returned,true);
});
test('service bounded awaits and authority checks are retained without swallowing status',async()=>{
 let calls=0,checks=0;
 await read(response(stream(),'text/event-stream',128),{bounded:promise=>{calls++;return promise;},assertCurrent:()=>checks++});assert.ok(calls>1);assert.ok(checks>calls);
 await assert.rejects(read(response(stream()),{assertCurrent:()=>{throw Object.assign(Error('revoked'),{status:403});}}),{status:403});
 await assert.rejects(read(response(stream()),{bounded:()=>Promise.reject(Object.assign(Error('changed'),{status:409}))}),{status:409});
});
