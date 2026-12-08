import test from 'node:test';
import assert from 'node:assert/strict';
import {SpatialNavigationMap} from '../home3d/spatial-navigation-map.mjs';
import Model from '../home-layout-model.js';

class Node {
 constructor(name,doc){this.name=name;this.ownerDocument=doc;this.children=[];this.attributes=new Map();this.listeners=new Map();this.rebuilds=0;this.writes=0;}
 append(...nodes){this.children.push(...nodes);}
 setAttribute(k,v){this.attributes.set(k,String(v));this.writes++;}
 getAttribute(k){return this.attributes.get(k);}
 removeAttribute(k){this.attributes.delete(k);this.writes++;}
 replaceChildren(...nodes){this.children=nodes;this.rebuilds++;}
 addEventListener(k,fn){this.listeners.set(k,fn);}
 querySelector(name){return this.children.find(n=>n.name===name);}
 focus(){this.ownerDocument.activeElement=this;}
 remove(){this.removed=true;}
}
function fixture(){const doc={createElement:n=>new Node(n,doc),createElementNS:(_,n)=>new Node(n,doc)};const host=new Node('host',doc),actions=[];let accept=true,interactions=0;const map=new SpatialNavigationMap({host,onRoom:id=>{actions.push(id);return accept;},onInteract:()=>interactions++,worldPoint:(r,p)=>Model.localToWorld(r,p),interiorPoint:points=>({x:points.reduce((a,p)=>a+p.x,0)/points.length,z:points.reduce((a,p)=>a+p.z,0)/points.length})});const layout={rooms:[{id:'r',name:'Synthetic',x:8,z:-3,rotation:90,points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}]}]};const snapshot={mode:'interior',currentRoomId:'r',eye:{x:9,z:-2},heading:Math.PI/2,waypoints:[{id:'p',point:{x:9,z:-1}}]};return {map,layout,snapshot,actions,setAccept:v=>accept=v,interactions:()=>interactions};}

test('map rotates room coordinates once and renders world eye/heading; observation has no fake person',()=>{const f=fixture();f.map.update(f.layout,f.snapshot,true);const path=f.map.roomNodes.get('r').children[0].getAttribute('d');const points=f.layout.rooms[0].points.map(p=>Model.localToWorld(f.layout.rooms[0],p));assert.equal(path,points.map((p,i)=>(i?'L':'M')+p.x+','+p.z).join(' ')+'Z');assert.equal(f.map.pose.getAttribute('transform'),'translate(9 -2) rotate(90)');assert.equal(f.map.roomNodes.get('r').getAttribute('data-current'),'true');f.map.update(f.layout,{mode:'observe',currentRoomId:'r'},true);assert.equal(f.map.pose.getAttribute('visibility'),'hidden');assert.equal(f.map.pointsLayer.children.length,0);});

test('navigation guard preserves selected room, same-room action accepted; Escape folds without navigation',()=>{const f=fixture();f.map.update(f.layout,f.snapshot,true);f.setAccept(false);f.map.select.value='other';assert.equal(f.map.choose('r'),false);assert.equal(f.map.select.value,'r');assert.equal(f.map.feedback.hidden,false);f.setAccept(true);assert.equal(f.map.choose('r'),true);assert.equal(f.map.feedback.hidden,true);const actions=f.actions.length;let prevented=false,stopped=false;f.map.node.listeners.get('keydown')({key:'Escape',target:f.map.summary,preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});assert.equal(f.map.node.open,false);assert.equal(f.map.node.ownerDocument.activeElement,f.map.summary);assert.equal(f.actions.length,actions);assert.ok(prevented&&stopped);assert.equal(f.interactions(),1);f.map.node.listeners.get('pointerdown')();assert.equal(f.interactions(),2);});

test('stable snapshots avoid DOM reconstruction; pose-only updates change attributes and visibility restores safely',()=>{const f=fixture();f.map.update(f.layout,f.snapshot,true);const room=f.map.roomNodes.get('r'),dot=f.map.pointsLayer.children[0],rebuilds=f.map.roomsLayer.rebuilds,pointRebuilds=f.map.pointsLayer.rebuilds,writes=f.map.pose.writes;f.map.update(f.layout,f.snapshot,true);assert.equal(f.map.roomsLayer.rebuilds,rebuilds);assert.equal(f.map.pointsLayer.rebuilds,pointRebuilds);assert.equal(f.map.pose.writes,writes);f.map.update(f.layout,{...f.snapshot,eye:{x:10,z:-2}},true);assert.equal(f.map.roomNodes.get('r'),room);assert.equal(f.map.pointsLayer.children[0],dot);assert.equal(f.map.roomsLayer.rebuilds,rebuilds);assert.equal(f.map.pointsLayer.rebuilds,pointRebuilds);assert.equal(f.map.pose.getAttribute('transform'),'translate(10 -2) rotate(90)');f.map.update(f.layout,f.snapshot,false);assert.equal(f.map.node.hidden,true);const n=f.actions.length;assert.equal(f.map.choose('r'),false);assert.equal(f.actions.length,n);f.map.update(f.layout,f.snapshot,true);assert.equal(f.map.node.hidden,false);assert.equal(f.map.select.value,'r');f.map.dispose();assert.equal(f.map.node.removed,true);});
