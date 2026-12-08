import test from 'node:test';
import assert from 'node:assert/strict';
import {bindDevicePin} from '../home3d/display-policy.mjs';
function fixture(){
 let actions=0,details=0,holding=false;
 const node={disabled:false,setPointerCapture(){},releasePointerCapture(){}};
 bindDevicePin(node,{activate:()=>actions++,details:()=>details++,hold:v=>holding=v});
 const event=(extra={})=>({button:0,isPrimary:true,pointerId:7,clientX:10,clientY:10,...extra});
 return {node,event,get actions(){return actions},get details(){return details},get holding(){return holding}};
}
test('release activates exactly once even when the compatibility click is delayed or missing',()=>{
 const f=fixture();f.node.onpointerdown(f.event());assert.equal(f.holding,true);
 f.node.onpointerup(f.event());assert.equal(f.actions,1);assert.equal(f.holding,false);
 f.node.onclick({detail:1});assert.equal(f.actions,1);
 f.node.onlostpointercapture();assert.equal(f.actions,1);
});
test('drag, cancellation, non-primary presses and disabled controls never actuate',()=>{
 for(const mode of ['drag','cancel','secondary','disabled']){
  const f=fixture();if(mode==='disabled')f.node.disabled=true;
  f.node.onpointerdown(f.event(mode==='secondary'?{button:2}:{}));
  if(mode==='drag')f.node.onpointermove(f.event({clientX:30}));
  if(mode==='cancel')f.node.onpointercancel();
  f.node.onpointerup(f.event());assert.equal(f.actions,0,mode);
 }
});
test('keyboard activation and right-click details remain available',()=>{
 const f=fixture();f.node.onclick({detail:0});assert.equal(f.actions,1);
 let prevented=false;f.node.oncontextmenu({preventDefault(){prevented=true}});
 assert.equal(f.details,1);assert.equal(prevented,true);
});
