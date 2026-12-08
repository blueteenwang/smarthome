const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createLocalObjectDetector}=require('../lib/adapters/local-object-detector');
test('missing model does not import native dependencies or capture anything',async()=>{
 let imports=0;const d=createLocalObjectDetector({modelPath:'/synthetic-not-a-model',loadModule(){imports++;}});assert.equal(await d.ready(),false);assert.equal(imports,0);assert.equal(d.status.state,'setup_required');await assert.rejects(d.detect(Buffer.alloc(0)));await d.close();
});
test('SSD adapter uses runtime input names, supports :0 outputs and emits only person/cat/dog normalized boxes',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-local-detector-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'model.onnx');fs.writeFileSync(file,'synthetic');
 let releases=0,feeds;const data=Buffer.alloc(12,127);const image={metadata:async()=>({width:2,height:2}),rotate(){return this;},removeAlpha(){return this;},toColourspace(){return this;},resize(){return this;},raw(){return this;},toBuffer:async()=>({data,info:{width:2,height:2,channels:3}})};
 const session={inputNames:['inputs'],run:async f=>{feeds=f;return {'detection_boxes:0':{data:new Float32Array([.1,.2,.8,.7,0,0,1,1,0,0,.5,.5])},'detection_classes:0':{data:[1,17,3]},'detection_scores:0':{data:[.9,.8,.99]},'num_detections:0':{data:[3]}};},release:async()=>releases++};
 const ort={Tensor:class {constructor(type,data,dims){Object.assign(this,{type,data,dims});}},InferenceSession:{create:async()=>session}};
 const d=createLocalObjectDetector({modelPath:file,loadModule:n=>n==='sharp'?()=>image:ort,viewSignatureFactory:()=>({synthetic:true})});
 assert.equal(await d.ready(),true);const result=await d.detect(Buffer.from('synthetic'));assert.deepEqual(Object.keys(feeds),['inputs']);assert.deepEqual(feeds.inputs.dims,[1,2,2,3]);assert.deepEqual(result.objects.map(x=>x.kind),['person','cat']);assert.ok(Math.abs(result.objects[0].bbox[0]-.2)<.00001);assert.equal(result.viewSignature.synthetic,true);await d.close();assert.equal(releases,1);
});
