const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Navigation=require('../family-navigation');
function node({key='',className='',root=false}={}){
 const value={dataset:key?{h3:key}:{},className,children:[],parentElement:null,attributes:{},get isConnected(){return root||Boolean(this.parentElement?.isConnected)},setAttribute(k,v){this.attributes[k]=v},append(child){child.remove();this.children.push(child);child.parentElement=this},remove(){if(this.parentElement){const index=this.parentElement.children.indexOf(this);this.parentElement.children.splice(index,1);this.parentElement=null}},before(child){const parent=this.parentElement;if(!parent)return;child.remove();const at=parent.children.indexOf(this);parent.children.splice(at,0,child);child.parentElement=parent},after(child){const parent=this.parentElement;if(!parent)return;child.remove();const at=parent.children.indexOf(this);parent.children.splice(at+1,0,child);child.parentElement=parent},querySelectorAll(selector){const list=[];for(const child of this.children){if(selector==='[data-h3]'&&child.dataset.h3)list.push(child);list.push(...child.querySelectorAll(selector))}return list},querySelector(selector){if(selector==='.h3-left')return this.children.find(n=>n.className==='h3-left')||null;const match=selector.match(/^\[data-h3="([^"]+)"\]$/);return match?this.querySelectorAll('[data-h3]').find(n=>n.dataset.h3===match[1])||null:null}};
 return value;
}
test('unified family browsing removes the duplicate room chooser; editing restores the same controls and standalone remains intact',t=>{
 const previous={window:globalThis.window,document:globalThis.document};globalThis.window=new EventTarget();globalThis.document={createComment:()=>node()};t.after(()=>Object.assign(globalThis,previous));
 const root=node({root:true}),toggle=node({key:'spacesToggle'}),panel=node({className:'h3-left'}),count=node({key:'count'}),spaces=node({key:'spaces'}),connection=node({key:'connection'});panel.append(count);panel.append(spaces);panel.append(connection);root.append(toggle);root.append(panel);
 const text=fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');const context=vm.createContext({});vm.runInContext(text+'\nglobalThis.App=Home3DApp;',context);
 const app=Object.assign(Object.create(context.App.prototype),{root,active:false,initialized:false,edit:false});
 assert.equal(app.el('spacesToggle'),toggle,'standalone chooser remains present before a family shell binds');
 Navigation.bindSpatialApp(app);
 assert.equal(root.querySelector('[data-h3="spacesToggle"]'),null);assert.equal(root.querySelector('.h3-left'),null);
 assert.equal(app.el('spacesToggle'),toggle);assert.equal(app.el('count'),count);assert.equal(app.el('spaces'),spaces);assert.equal(app.el('connection'),connection,'offscreen internal adapters keep their original DOM owners');
 app.edit=true;app.syncFamilyControls();assert.equal(root.querySelector('[data-h3="spacesToggle"]'),toggle);assert.equal(root.querySelector('.h3-left'),panel);
 app.edit=false;app.syncFamilyControls();assert.equal(toggle.isConnected,false);assert.equal(panel.isConnected,false);assert.equal(app.el('spacesToggle'),toggle);
});
async function roomFixture(){
 const {RoomExperience}=await import('../home3d/room-experience.mjs');const selected=[],focused=[],rooms=[{id:'synthetic-context-room',spaceId:'synthetic-context-area'}],element={hidden:false,inert:false,value:'',textContent:'',setAttribute(){},removeAttribute(){}},app={edit:false,layout:{rooms},selected:{type:'device',id:'light.synthetic_previous'},select(value){selected.push(value);this.selected=value;return true},scene:{focusRoom(...args){focused.push(args)}}};
 const experience=Object.assign(Object.create(RoomExperience.prototype),{app,roomId:null,sequence:0,header:element,navigation:element,panel:element,stage:element,selectionBar:element,status:element,q:()=>element,stopLive(){},cancelOwnedAnalysis(){},setMode(){},async refresh(){this.sequence++;this.state={preferences:{},photos:[],cameras:[]};}});
 return {experience,app,selected,focused};
}
test('choosing the viewed room clears object selection and focuses without opening a room inspector',async()=>{
 const f=await roomFixture();await f.experience.chooseRoom('synthetic-context-room',{familyMode:'3d',contextOnly:true});
 assert.deepEqual(f.selected,[null]);assert.equal(f.app.selected,null);assert.equal(f.experience.roomId,'synthetic-context-room');assert.deepEqual(f.focused,[['synthetic-context-room',{select:false}]]);
});
test('explicit room selection retains object-detail semantics while a direct 3D room click is not cleared',async()=>{
 const f=await roomFixture();await f.experience.chooseRoom('synthetic-context-room');assert.deepEqual(f.selected,[{type:'room',id:'synthetic-context-room'}]);
 const direct=await roomFixture();direct.app.selected={type:'room',id:'synthetic-context-room'};await direct.experience.chooseRoom('synthetic-context-room',{from3d:true});assert.equal(direct.selected.length,0);assert.deepEqual(direct.app.selected,{type:'room',id:'synthetic-context-room'});
});
