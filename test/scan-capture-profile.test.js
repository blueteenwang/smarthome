const test=require('node:test');
const assert=require('node:assert/strict');
const {validateScanCaptureProfile}=require('../lib/scan-capture-profile');
function fixture() {
  return {extras:{homesenseCapture:{version:1,kind:'single-view-depth',cameraIndex:0,sourceAspect:16/9}},
    cameras:[{name:'HomeSense Source View',type:'perspective',perspective:{yfov:Math.PI/3,aspectRatio:16/9,znear:.01,zfar:100}}],
    nodes:[{mesh:0},{camera:0}],scenes:[{nodes:[0,1]}],scene:0};
}
test('only the explicit single source-view camera profile is admitted without changing source data',()=>{
  const json=fixture(),before=JSON.stringify(json);assert.equal(validateScanCaptureProfile(json),true);assert.equal(JSON.stringify(json),before);
  assert.equal(validateScanCaptureProfile({nodes:[{mesh:0}],scenes:[{nodes:[0]}]}),false);
  const ordinary=fixture();delete ordinary.extras;assert.equal(validateScanCaptureProfile(ordinary),false);
});
test('unknown contracts, extra cameras, wrong projections and arbitrary camera references stay rejected',()=>{
  const changes=[
    g=>g.extras.homesenseCapture.version=2,g=>g.extras.homesenseCapture.kind='full-room',
    g=>g.extras.homesenseCapture.cameraIndex=1,g=>g.extras.homesenseCapture.cameraIndex='0',
    g=>g.extras.homesenseCapture.extra='untrusted',g=>g.extras.homesenseCapture.sourceAspect=NaN,
    g=>g.cameras.push(structuredClone(g.cameras[0])),g=>g.cameras[0].name='Arbitrary camera',
    g=>g.cameras[0].type='orthographic',g=>g.cameras[0].perspective.yfov=0,
    g=>g.cameras[0].perspective.yfov='1',g=>g.cameras[0].perspective.aspectRatio=1,
    g=>g.cameras[0].perspective.znear=0,g=>g.cameras[0].perspective.zfar=Infinity,
    g=>g.cameras[0].perspective.zfar=.001,g=>g.nodes[1].camera=1,
    g=>g.nodes[1].camera='0',g=>g.nodes[1].mesh=0,g=>g.nodes[0].camera=0,
    g=>delete g.nodes[1].camera,g=>g.scenes[0].nodes=[0],g=>g.scenes.push({nodes:[]}),
    g=>g.nodes[1].children=[1],g=>g.nodes[1].children=[-1],g=>g.scenes[0].nodes.push(1),
  ];
  for(const change of changes){const json=fixture();change(json);assert.equal(validateScanCaptureProfile(json),false);}
});
test('camera may be nested once in the active graph but not reused or hidden in an unrelated graph',()=>{
  const json=fixture();json.nodes.push({children:[1]});json.scenes[0].nodes=[0,2];assert.equal(validateScanCaptureProfile(json),true);
  json.nodes[0].children=[1];assert.equal(validateScanCaptureProfile(json),false);
});
