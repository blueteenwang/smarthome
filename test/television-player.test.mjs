import test from 'node:test';
import assert from 'node:assert/strict';
import {TelevisionPlayer} from '../home3d/television-player.mjs';
class Element extends EventTarget{
 constructor(tag,doc){super();this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.dataset={};this.children=[];this.paused=true;this.loads=0;}
 set innerHTML(value){this.children=[];for(const m of value.matchAll(/data-tv-play-([a-z]+)/g)){const node=new Element('button',this.ownerDocument);node.key=m[1];this.append(node);}}
 append(...nodes){this.children.push(...nodes);for(const n of nodes)n.parent=this;}
 querySelector(s){return this.children.find(n=>s==='[data-tv-play-'+n.key+']');}
 setAttribute(name,value){this[name]=value;}
 removeAttribute(name){delete this[name];}
 remove(){this.removed=true;}
 pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}
 async play(){this.paused=false;this.dispatchEvent(new Event('playing'));}
 load(){this.loads++;}
}
const choice={entityId:'media_player.synthetic_tv',selectionToken:'a'.repeat(32),title:'Synthetic film'};
const response={canPreview:true,previewToken:'b'.repeat(32),previewUrl:'/api/ha-media/preview/'+'b'.repeat(32)};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(request=async()=>response){
 const doc={createElement:tag=>new Element(tag,doc)},host=new Element('section',doc),calls=[],timers=new Set();let active=true,source='synthetic-source';const display={},nodes=new Map([[choice.entityId,{userData:{televisionDisplay:display}}]]);
 const scene={deviceNodes:nodes,setTelevisionPreview:(...args)=>{calls.push(['attach',...args]);return true;},clearTelevisionPreview:()=>{calls.push(['clear']);player.sceneCleared();}};
 const player=new TelevisionPlayer({host,request:(...args)=>{calls.push(['request',...args]);return request(...args);},getScene:()=>scene,isActive:()=>active,getSource:()=>source,setInterval:function(fn){assert.equal(this,globalThis);timers.add(fn);return fn;},clearInterval:function(fn){assert.equal(this,globalThis);timers.delete(fn);}});
 return {player,host,calls,timers,scene,setActive:value=>active=value,setSource:value=>source=value};
}
test('explicit 3D content creates one independent screen source, with no physical television calls',async()=>{
 const f=fixture();assert.equal(await f.player.start(choice),true);const row=f.player.current;assert.equal(row.video.paused,false);assert.equal(row.video.muted,true);assert.equal(row.video.playsInline,true);assert.equal(f.calls.find(c=>c[0]==='attach')[3].independent,true);assert.equal(f.calls.filter(c=>c[0]==='request').length,1);
 await row.toggle.onclick();assert.equal(row.video.paused,true);await row.toggle.onclick();assert.equal(row.video.paused,false);assert.equal(f.calls.some(c=>c[1]?.includes?.('/services/')||c[1]?.endsWith?.('/play')),false);
 f.player.stop();assert.equal(row.video.paused,true);assert.equal(row.video.src,undefined);assert.equal(row.video.removed,true);assert.equal(row.bar.removed,true);assert.equal(f.timers.size,0);
});
test('a drawer-independent source survives ordinary controls but explicit scene cleanup stops it',async()=>{
 const f=fixture();await f.player.start(choice);const row=f.player.current;f.player.sceneCleared();assert.equal(f.player.current,null);assert.equal(row.video.src,undefined);assert.equal(f.timers.size,0);
});
test('stop, view leave and source changes reject delayed resolve without attaching media',async()=>{
 for(const mode of ['stop','inactive','source']){const wait=deferred(),f=fixture(()=>wait.promise),pending=f.player.start(choice);const row=f.player.current;if(mode==='stop')f.player.stop();else if(mode==='inactive')f.setActive(false);else f.setSource('synthetic-new-source');wait.resolve(response);await pending;assert.equal(f.calls.some(c=>c[0]==='attach'),false);assert.equal(f.player.current,null);assert.equal(row.video.src,undefined);assert.equal(f.timers.size,0);}
});
test('new selections discard old resolve results and foreign URLs never reach a video texture',async()=>{
 const old=deferred();let n=0;const f=fixture(()=>++n===1?old.promise:Promise.resolve(response));const one=f.player.start(choice);await f.player.start({...choice,selectionToken:'c'.repeat(32)});const current=f.player.current;old.resolve(response);await one;assert.equal(f.player.current,current);assert.equal(f.calls.filter(c=>c[0]==='attach').length,1);f.player.stop();
 const bad=fixture(async()=>({...response,previewUrl:'https://invalid.example/private'}));await bad.player.start(choice);assert.equal(bad.calls.some(c=>c[0]==='attach'),false);assert.equal(bad.player.current.state,'error');assert.equal(bad.timers.size,0);bad.player.stop();
});
test('only an active visible session renews its actor-scoped preview and failure clears playback',async()=>{
 let reject=false;const f=fixture(async path=>{if(path.endsWith('/renew')&&reject)throw Error('expired');return response;});await f.player.start(choice);const row=f.player.current;await f.player.renew(row);const renew=f.calls.find(c=>c[0]==='request'&&c[1].endsWith('/renew'));assert.deepEqual(JSON.parse(renew[2].body),{entityId:choice.entityId,previewToken:response.previewToken});reject=true;await f.player.renew(row);assert.equal(row.state,'error');assert.equal(row.video.src,undefined);assert.equal(f.timers.size,0);f.player.stop();
 const hidden=fixture();await hidden.player.start(choice);const previous=hidden.player.current;hidden.setActive(false);await hidden.player.renew(previous);assert.equal(hidden.player.current,null);assert.equal(hidden.calls.some(c=>c[0]==='request'&&c[1].endsWith('/renew')),false);
});
test('browser autoplay rejection leaves an explicit play control, rather than a false success',async()=>{
 const f=fixture();const create=f.host.ownerDocument.createElement;let block=true;f.host.ownerDocument.createElement=tag=>{const node=create(tag);if(tag==='video')node.play=async()=>{if(block)throw Error('gesture required');node.paused=false;node.dispatchEvent(new Event('playing'));};return node;};await f.player.start(choice);assert.equal(f.player.current.state,'paused');assert.equal(f.player.current.toggle.disabled,false);block=false;await f.player.current.toggle.onclick();assert.equal(f.player.current.state,'playing');f.player.stop();
});



test('a pending autoplay promise exposes a manual play control once video data is ready',async()=>{
 const f=fixture(),wait=deferred(),create=f.host.ownerDocument.createElement;f.host.ownerDocument.createElement=tag=>{const node=create(tag);if(tag==='video')node.play=async()=>{await wait.promise;node.paused=false;node.dispatchEvent(new Event('playing'));};return node;};
 const pending=f.player.start(choice);await new Promise(resolve=>setImmediate(resolve));const row=f.player.current;row.video.readyState=4;row.video.dispatchEvent(new Event('loadeddata'));assert.equal(row.state,'paused');assert.equal(row.toggle.disabled,false);wait.resolve();await pending;assert.equal(row.state,'playing');f.player.stop();
});
