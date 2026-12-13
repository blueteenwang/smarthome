import test from 'node:test';import assert from 'node:assert/strict';
import {DeviceAnchorOverlay} from '../home3d/device-anchor.mjs';
function fixture(){
 const counts={elements:0,geometryElements:0,attributes:0,clears:0,appends:0};
 const doc={createElementNS(namespaceURI,tagName){counts.elements++;if(tagName!=='svg')counts.geometryElements++;return{namespaceURI,tagName,ownerDocument:doc,style:{},attrs:{},children:[],setAttribute(k,v){counts.attributes++;this.attrs[k]=String(v)},removeAttribute(k){counts.attributes++;delete this.attrs[k]},append(node){counts.appends++;this.children.push(node)},replaceChildren(){counts.clears++;this.children=[]}}}};
 const host={ownerDocument:doc,append(){}};return{counts,overlay:new DeviceAnchorOverlay({host})};
}
const geometry=i=>({width:390,height:600,line:{x1:20+i/10,y1:30+i/20,x2:150+i/8,y2:180-i/20},point:{x:20+i/10,y:30+i/20}});
const expected=g=>[{tagName:'line',attrs:{x1:String(g.line.x1),y1:String(g.line.y1),x2:String(g.line.x2),y2:String(g.line.y2),stroke:'var(--accent, #67d7dc)','stroke-width':'1.5','stroke-opacity':'0.75','stroke-dasharray':'3 3','vector-effect':'non-scaling-stroke'}},{tagName:'circle',attrs:{cx:String(g.point.x),cy:String(g.point.y),r:'3',fill:'var(--accent, #67d7dc)',stroke:'var(--bg, #14252d)','stroke-width':'1','vector-effect':'non-scaling-stroke'}}];
const snapshot=o=>o.svg.children.map(({tagName,attrs})=>({tagName,attrs:{...attrs}}));
test('120 changing camera projections create two geometry nodes total and preserve every rendered SVG value',()=>{
 const {overlay,counts}=fixture();let nodes;
 for(let frame=0;frame<120;frame++){const g=geometry(frame),before=structuredClone(g);overlay.update(g);if(!nodes)nodes=[...overlay.svg.children];assert.equal(overlay.svg.children[0],nodes[0]);assert.equal(overlay.svg.children[1],nodes[1]);assert.deepEqual(snapshot(overlay),expected(g));assert.equal(overlay.svg.attrs.viewBox,'0 0 390 600');assert.deepEqual(g,before);}
 assert.equal(counts.geometryElements,2);assert.equal(counts.elements,3);assert.equal(counts.clears,0);assert.equal(counts.appends,2);
 // Former update cleared/recreated line+circle for every changed projection:
 // 120 updates × 2 geometry elements = 240. This measures the DOM creation
 // boundary, not browser rendering time, FPS, GPU cost or battery use.
 assert.equal(120*2/counts.geometryElements,120);
});
test('attribute diffs touch only changed coordinates; equal geometry writes nothing',()=>{
 const {overlay,counts}=fixture();const g=geometry(0);overlay.update(g);const base={...counts};overlay.update(structuredClone(g));assert.deepEqual(counts,base);
 const changed=structuredClone(g);changed.line.x2++;overlay.update(changed);assert.equal(counts.attributes,base.attributes+1);assert.equal(counts.appends,base.appends);assert.equal(counts.clears,0);
 const resized={...changed,width:400};overlay.update(resized);assert.equal(counts.attributes,base.attributes+2);assert.deepEqual(snapshot(overlay),expected(resized));
});
test('invalid or hidden anchors detach immediately and repeated clears are inert; valid updates reuse clean nodes',()=>{
 const {overlay,counts}=fixture();const g=geometry(1);overlay.update(g);const nodes=[...overlay.svg.children];
 for(const invalid of [null,{...g,width:0},{...g,line:null},{...g,point:{x:NaN,y:30}},{...g,height:Infinity}]){overlay.update(invalid);assert.equal(overlay.svg.children.length,0);assert.equal(overlay.svg.attrs.viewBox,undefined);const before={...counts};overlay.clear();overlay.update(invalid);assert.deepEqual(counts,before);overlay.update(g);assert.equal(overlay.svg.children[0],nodes[0]);assert.equal(overlay.svg.children[1],nodes[1]);assert.deepEqual(snapshot(overlay),expected(g));}
 assert.equal(counts.geometryElements,2);overlay.clear();assert.equal(overlay.signature,null);assert.equal(overlay.mounted,false);
});
