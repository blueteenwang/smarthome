const test=require('node:test'),assert=require('node:assert/strict');
const {viewState}=require('../lib/room-view-model');
const context={fingerprint:'synthetic-current',objects:[{id:'synthetic-object',name:'示例物件',kind:'lamp'}],devices:[{entity_id:'light.synthetic'}]};
const photos=[{id:'photo-one'},{id:'photo-two'}];
function record(photoIds){const binding={entityId:'light.synthetic',name:'示例物件',kind:'lamp',context:context.fingerprint};if(photoIds!==undefined)binding.photoIds=photoIds;return {bindings:{'synthetic-object':binding},analysis:{context:context.fingerprint,views:photos.map(p=>({photoId:p.id,quality:{usable:true},anchors:[{objectId:'synthetic-object',entityId:null,x:.3,y:.4,verified:false,origin:'model'}]}))}};}
test('a new object binding confirms only the photo views explicitly included at user confirmation',()=>{
 const result=viewState(record(['photo-one']),photos,context);assert.equal(result.views[0].anchors[0].verified,true);assert.equal(result.views[1].anchors[0].verified,false);assert.equal(result.views[1].anchors[0].entityId,null);
});
test('empty or malformed per-view restrictions cannot be treated as a global user confirmation',()=>{
 for(const ids of [[],null,'photo-one',['photo-one','photo-one'],['photo-one',null]])assert.ok(viewState(record(ids),photos,context).views.every(view=>view.anchors[0].verified===false));
});
test('legacy object associations require the exact current context and are never implicitly migrated',()=>{
 const legacy=record();assert.ok(viewState(legacy,photos,context).views.every(view=>view.anchors[0].verified));legacy.bindings['synthetic-object'].context='synthetic-old';assert.ok(viewState(legacy,photos,context).views.every(view=>!view.anchors[0].verified));assert.equal(Object.hasOwn(legacy.bindings['synthetic-object'],'photoIds'),false);
});
