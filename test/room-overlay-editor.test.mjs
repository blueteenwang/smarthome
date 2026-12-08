import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomOverlayEditor, imagePoint} from '../home3d/room-overlay-editor.mjs';
const element=()=>({disabled:false,textContent:'',focus(){}});
function fixture({fail=false,video=false}={}) {
 const calls=[],controls=new Map();
 const editor=Object.create(RoomOverlayEditor.prototype),anchor={entityId:'light.synthetic',x:.25,y:.6,origin:'user',verified:true,manual:true},state={contextToken:'synthetic-saved',overlayToken:'synthetic-saved-video',markerRevision:1,views:[{photoId:'synthetic-photo',anchors:[anchor],manualEntityIds:['light.synthetic']}],anchors:[anchor],manualEntityIds:['light.synthetic']};
 const host={roomId:'synthetic-room',mode:video?'live':'photo',photoId:'synthetic-photo',state:{old:true},devices:()=>[{entity_id:'light.synthetic'}],currentView(){return this.state.views?.[0];},q:()=>element(),app:{api:async(path,options)=>{calls.push({path,body:JSON.parse(options.body)});if(fail)throw Error('模拟保存故障，草稿保留');return state;}},render(){this.renders=(this.renders||0)+1;},video:{present(){},lastCheck:0}};
 Object.assign(editor,{host,video,active:true,marker:{hidden:false,style:{}},point:{x:.25,y:.6},dirty:true,roomId:host.roomId,entityId:'light.synthetic',photoId:'synthetic-photo',token:'synthetic-token',markerRevision:0,path:'/synthetic/anchor',manualIds:new Set(['light.synthetic']),message:element(),select:element(),bar:{querySelector:s=>{if(!controls.has(s))controls.set(s,element());return controls.get(s);}},paint(){},close(){this.active=false;this.dirty=false;}});
 return {editor,host,calls,state};
}
test('image coordinates use the displayed image bounds and reject letterbox/outside clicks',()=>{
 const rect={left:100,top:200,width:400,height:300};
 assert.deepEqual(imagePoint(rect,200,350),{x:.25,y:.5});
 assert.equal(imagePoint(rect,99,350),null);assert.equal(imagePoint({...rect,width:0},100,200),null);
});
test('manual photo save writes only a canonical reference and local coordinates, then renders returned state',async()=>{
 const {editor,host,calls,state}=fixture();await editor.save();
 assert.deepEqual(calls,[{path:'/synthetic/anchor',body:{entityId:'light.synthetic',photoId:'synthetic-photo',contextToken:'synthetic-token',markerRevision:0,x:.25,y:.6}}]);
 assert.equal(host.state,state);assert.equal(editor.active,true);assert.equal(editor.dirty,false);assert.equal(editor.token,'synthetic-saved');assert.equal(host.renders,1);
});
test('save failure retains the chosen point and permits retry without a device action',async()=>{
 const {editor,host,calls}=fixture({fail:true});await editor.save();
 assert.equal(calls.length,1);assert.equal(editor.active,true);assert.equal(editor.dirty,true);assert.equal(editor.busy,false);
 assert.deepEqual(editor.point,{x:.25,y:.6});assert.match(editor.message.textContent,/草稿保留/);assert.deepEqual(host.state,{old:true});
});
test('video save uses only its overlay token, does not send a photo ID or cloud agreement',async()=>{
 const {editor,host,calls,state}=fixture({video:true});await editor.save();
 assert.equal(host.video.validated,state);assert.equal('photoId' in calls[0].body,false);assert.equal('consent' in calls[0].body,false);
});
test('late saved response cannot replace the next room state',async()=>{
 const {editor,host}=fixture();let resolve;host.app.api=()=>new Promise(r=>resolve=r);
 const saving=editor.save();host.roomId='synthetic-next';resolve({views:['old-room']});await saving;
 assert.deepEqual(host.state,{old:true});assert.equal(host.renders,undefined);
});
test('navigation is blocked while positioning, preserving the draft until save or explicit cancel',()=>{
 const {editor}=fixture();assert.equal(editor.canLeave(),false);assert.match(editor.message.textContent,/先保存/);assert.equal(editor.dirty,true);
});
