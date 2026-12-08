import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import {layoutUuid} from '../home3d/layout-id.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../home3d/object-dialog.mjs',import.meta.url),'utf8');
function fixture(t){
 const listeners=new Map(),queries=new Map(),drops=[],points=[];
 function node(){return {hidden:false,textContent:'',innerHTML:'',style:{},dataset:{},parentNode:null,children:[],classList:{add(){},remove(){}},setAttribute(name,value){this[name]=value;},querySelector(selector){if(!queries.has(selector))queries.set(selector,node());return queries.get(selector);},querySelectorAll(){return [];},contains(element){return element===this;},append(element){element.remove();this.children.push(element);element.parentNode=this;},remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.parentNode=null;},addEventListener(name,fn){listeners.set('stage:'+name,fn);},removeEventListener(name){listeners.delete('stage:'+name);},focus(){},showPopover(){this.popoverShows=(this.popoverShows||0)+1;},hidePopover(){this.popoverHides=(this.popoverHides||0)+1;}};}
 const body=node(),stage=node(),canvas=node();stage.style.transform='translate(230px, 90px)';stage.style.filter='blur(0)';canvas.getBoundingClientRect=()=>({left:100,top:80,right:900,bottom:700});let hit=canvas;
 const document={body,hidden:false,createElement:node,elementFromPoint:()=>hit,addEventListener(name,fn){listeners.set(name,fn);},removeEventListener(name){listeners.delete(name);}};
 const globals={addEventListener(name,fn){listeners.set(name,fn);},removeEventListener(name){listeners.delete(name);}};
 const G={furnitureCatalog:[{id:'sofa',label:'演示沙发 <客厅>'}],worldToLocal:(_room,p)=>p,interior:()=>({x:2,z:2}),validate(){}};
 const Library=vm.runInNewContext(source.slice(source.indexOf('class ObjectLibrary {'))+'\nObjectLibrary',{FurnitureLibrary,layoutUuid,G,document,globalThis:globals,clone:value=>JSON.parse(JSON.stringify(value)),libraryEsc:value=>String(value).replaceAll('<','&lt;').replaceAll('>','&gt;'),libraryIcon:(id)=>`<svg data-icon="${id}"></svg>`,libraryInside:()=>true,placementForModel:()=>({x:2,z:2,rotation:0}),placementForModelAt:(_layout,_room,_model,point)=>({...point,rotation:0}),crypto:{randomUUID:()=> 'synthetic-pointer-uuid'},setTimeout,Math,Number,JSON,Set});
 const layout={rooms:[{id:'synthetic-room',name:'演示空间',points:[{x:0,z:0},{x:5,z:0},{x:5,z:5}]}],devices:[]};
 const owner={root:{querySelector:()=>stage},beforeOpen:()=>true,getLayout:()=>layout,getCatalog:()=>({sourceRevision:'synthetic-source',devices:[]}),canvas,screenPoint(event){points.push([event.clientX,event.clientY]);return {x:2,z:3};},trigger:node(),onEmpty(){},apply(next,selection){drops.push({next,selection});}};
 const library=new Library(owner);library.create();library.opened=true;library.roomId='synthetic-room';library.render=()=>{};library.renderCards=()=>{};library.status=()=>{};library.bind();library.arm({kind:'model',id:'sofa'});library.drag={pointerId:7,x:200,y:100,moved:false};
 t.after(()=>library.destroy());return {library,document,body,stage,canvas,drops,points,setHit(value){hit=value;}};
}
const event=(extra={})=>({pointerId:7,button:0,isPrimary:true,clientX:320,clientY:180,preventDefault(){this.prevented=true;},stopImmediatePropagation(){},...extra});

test('drag preview is portalled out of transformed stage and exact pointer coordinates anchor it',t=>{
 const f=fixture(t),e=event();f.library.onMove(e);assert.equal(e.prevented,true);assert.equal(f.library.ghost.parentNode,f.body);assert.notEqual(f.library.ghost.parentNode,f.stage);assert.equal(f.library.ghost.style.left,'320px');assert.equal(f.library.ghost.style.top,'180px');assert.equal(f.library.ghost.hidden,false);assert.equal(f.library.ghost.dataset.valid,'true');assert.match(f.library.ghost.innerHTML,/data-icon="sofa"/);assert.match(f.library.ghost.innerHTML,/沙发/);assert.match(f.library.ghost.innerHTML,/h3-library-ghost-anchor/);assert.equal(f.drops.length,0);
});
test('drop ray uses the same client point as the preview without ghost offsets',t=>{
 const f=fixture(t);f.library.onMove(event());f.library.onUp(event());assert.deepEqual(f.points,[[320,180]]);assert.equal(f.drops.length,1);assert.equal(f.library.ghost.hidden,true);assert.equal(f.library.ghost.parentNode,null);
});
test('preview marks canvas bounds and overlaid controls invalid without changing its anchor',t=>{
 const f=fixture(t);f.library.onMove(event({clientX:99}));assert.equal(f.library.ghost.dataset.valid,'false');assert.equal(f.library.ghost.style.left,'99px');f.setHit(f.library.panel);f.library.onMove(event());assert.equal(f.library.ghost.dataset.valid,'false');assert.equal(f.library.ghost.style.left,'320px');f.library.onUp(event());assert.equal(f.drops.length,0);
});
test('cancel removes top-layer preview and late pointer movement cannot restore or commit it',t=>{
 const f=fixture(t);f.library.onMove(event());assert.equal(f.library.ghost.popoverShows,1);f.library.cancel();assert.equal(f.library.ghost.hidden,true);assert.equal(f.library.ghost.parentNode,null);assert.equal(f.library.ghost.popoverHides,1);f.library.onMove(event());f.library.onUp(event());assert.equal(f.library.ghost.parentNode,null);assert.equal(f.drops.length,0);
});
test('other pointers, hidden documents and nonfinite coordinates never leave a floating preview',t=>{
 const f=fixture(t);f.library.onMove(event({pointerId:8}));assert.equal(f.library.ghost.hidden,true);f.library.onMove(event());f.document.hidden=true;f.library.moveGhost(event());assert.equal(f.library.ghost.hidden,true);assert.equal(f.library.ghost.parentNode,null);f.document.hidden=false;f.library.moveGhost(event({clientX:NaN}));assert.equal(f.library.ghost.hidden,true);assert.equal(f.drops.length,0);
});
test('browsers without popover still use the body portal and close detaches it',t=>{
 const f=fixture(t);f.library.ghost.showPopover=undefined;f.library.onMove(event());assert.equal(f.library.ghost.parentNode,f.body);f.library.close();assert.equal(f.library.ghost.parentNode,null);assert.equal(f.library.ghost.hidden,true);assert.equal(f.drops.length,0);
});
