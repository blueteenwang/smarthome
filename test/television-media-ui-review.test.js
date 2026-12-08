const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../television-media'),'utf8');
class Element extends EventTarget {
 constructor(tag='div',document){super();this.tagName=tag.toUpperCase();this.ownerDocument=document;this.children=[];this.dataset={};this.hidden=false;this.disabled=false;this.value='jellyfin';this.paused=true;this.loads=0;this.textContent='';}
 set innerHTML(value){this.children=[];for(const match of value.matchAll(/<([a-z]+)[^>]*\sdata-tv-([a-z-]+)(?:\s|>|=)/g)){const element=new Element(match[1],this.ownerDocument);element.key=match[2];this.append(element);}}
 append(...children){this.children.push(...children);for(const child of children)child.parent=this;}
 replaceChildren(){this.children=[];}
 insertBefore(child){this.append(child);}
 querySelector(query){if(query==='.device-control-body')return this.body;if(query==='.device-diagnostics')return null;const key=query.match(/^\[data-tv-(.+)\]$/)?.[1];return this.children.find(child=>child.key===key)||null;}
 querySelectorAll(query){const rows=this.children.flatMap(child=>[child,...child.querySelectorAll(query)]);return query==='[data-media-play]'?rows.filter(row=>row.dataset.mediaPlay):[];}
 setAttribute(name,value){this[name]=value;}
 removeAttribute(name){delete this[name];}
 contains(element){return this===element||this.children.some(child=>child.contains(element));}
 focus(){this.ownerDocument.activeElement=this;}
 scrollIntoView(){this.scrolled=true;}
 pause(){this.paused=true;}
 async play(){this.paused=false;}
 load(){this.loads++;}
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(request=async()=>({items:[]})){
 const document=new EventTarget();document.createElement=tag=>new Element(tag,document);document.hidden=false;
 const root=new EventTarget(),timers=new Set(),busy=[],events=[];root.addEventListener('homesense-tv-preview',e=>events.push(e.detail));
 vm.runInNewContext(source,{window:root,document,AbortController,CustomEvent:class extends Event{constructor(type,options){super(type,{cancelable:options?.cancelable});this.detail=options.detail;}},setTimeout,clearTimeout,setInterval:fn=>{timers.add(fn);return {unref(){}};},clearInterval:timer=>{timers.clear();}});
 let device={entity_id:'media_player.synthetic_tv',state:'playing',observationAt:Date.now(),attributes:{device_class:'tv',supported_features:512,media_title:'Synthetic film',media_position:10,media_duration:100}};
 const media=root.TelevisionMedia.create({request,getDevice:()=>device,refresh:async()=>{},onBusy:(...args)=>busy.push(args)});
 const sheet=new Element('section',document);sheet.body=new Element('div',document);media.mount(sheet,device);
 const node=()=>sheet.body.children.at(-1),find=key=>node().querySelector('[data-tv-'+key+']');
 return {root,document,media,sheet,node,find,busy,events,timers,get device(){return device;},set device(value){device=value;},playback:root.TelevisionMedia.playback};
}
test('playback chooses fresh HA observations, estimates only playing progress and expires without pretending a live screen',()=>{
 const f=fixture();f.media.close();const now=Date.now(),d={entity_id:'media_player.synthetic_tv',state:'playing',observationAt:now,attributes:{media_title:'Synthetic https://invalid.example/private',media_position:10,media_duration:12,media_position_updated_at:new Date(now-5000).toISOString()}};
 assert.equal(f.playback(d,null,now).position,12);assert.doesNotMatch(f.playback(d,null,now).title,/invalid.example/);
 assert.equal(f.playback({...d,state:'paused'},null,now).position,10);
 assert.equal(f.playback(d,null,now+60001).state,'unknown');
 assert.equal(f.playback(d,{state:'paused',title:'Newer',position:2,observedAt:new Date(now+1).toISOString()},now+2).title,'Newer');
 assert.equal(f.playback({...d,stateObservation:{status:'stale'}},null,now).state,'unknown');
 assert.equal(f.playback({...d,available:false},{state:'playing',observedAt:new Date(now-1).toISOString()},now).state,'unknown','newer unavailable state overrides an old successful media read');
});
test('closing or switching a drawer aborts pending requests and rejects a delayed prior result',async()=>{
 const waiting=deferred(),calls=[];const f=fixture((path,options)=>{calls.push({path,options});return waiting.promise;});
 assert.equal(calls.length,1);f.media.close();assert.equal(calls[0].options.signal.aborted,true);assert.equal(f.timers.size,0);
 waiting.resolve({state:'playing',title:'OLD',observedAt:new Date().toISOString()});await flush();assert.equal(f.events.length,0);
});
test('library browse paginates without exposing raw content ids and an explicit play cannot be repeated',async()=>{
 let plays=0;const f=fixture(async path=>path.startsWith('/api/ha-media/state')?{state:'playing',observedAt:new Date().toISOString()}:path.endsWith('/play')?(plays++,{accepted:true,verified:false}):{items:[{title:'Synthetic film',selectionToken:'a'.repeat(32),canPlay:true}],nextPageToken:null});
 await flush();f.find('library').open=true;f.find('library').dispatchEvent(new Event('toggle'));await flush();
 const row=f.find('list').children[0],play=row.children.find(child=>child.dataset.mediaPlay);assert.ok(play);await play.onclick();await play.onclick();assert.equal(plays,1);assert.equal(f.busy[0][1],true);assert.equal(f.busy.at(-1)[1],false);f.media.close();
});
test('preview rejects foreign or malformed URLs and late selections cannot override newer selections',async()=>{
 const first=deferred(),second=deferred();let resolves=0;
 const f=fixture(async path=>path.startsWith('/api/ha-media/state')?{state:'playing',observedAt:new Date().toISOString()}:path.endsWith('/resolve')?(++resolves===1?first.promise:second.promise):{items:[{title:'Synthetic film',selectionToken:'a'.repeat(32),canPlay:true}]});
 await flush();f.find('library').open=true;f.find('library').dispatchEvent(new Event('toggle'));await flush();
 const preview=f.find('list').children[0].children.find(child=>child.textContent==='预览');const one=preview.onclick(),two=preview.onclick();second.resolve({canPreview:true,previewUrl:'https://invalid.example/private.mp4'});await two;first.resolve({canPreview:true,previewUrl:'/api/ha-media/preview/'+'b'.repeat(32)});await one;assert.equal(f.events.length,0);assert.equal(f.find('video').src,undefined);f.media.close();
});
test('preview resources and pending play ownership are cleared on source reset, with no device retry',async()=>{
 let plays=0;const pending=deferred();const f=fixture(async path=>path.startsWith('/api/ha-media/state')?{state:'playing',observedAt:new Date().toISOString()}:path.endsWith('/resolve')?{canPreview:true,previewUrl:'/api/ha-media/preview/'+'b'.repeat(32)}:path.endsWith('/play')?(plays++,pending.promise):{items:[{title:'Synthetic film',selectionToken:'a'.repeat(32),canPlay:true}]});
 await flush();f.find('library').open=true;f.find('library').dispatchEvent(new Event('toggle'));await flush();const row=f.find('list').children[0];await row.children.find(child=>child.textContent==='预览').onclick();const video=f.find('video');assert.equal(f.events.at(-1).video,video);assert.equal(video.scrolled,true);
 const play=row.children.find(child=>child.dataset.mediaPlay).onclick();f.root.dispatchEvent(new Event('homesense-media-context-reset'));assert.equal(video.paused,true);assert.equal(video.src,undefined);assert.equal(f.events.at(-1).video,null);assert.equal(f.busy.at(-1)[2].cancelled,true);pending.resolve({accepted:true});await play;assert.equal(plays,1);assert.equal(f.timers.size,0);
});
test('metadata-only players cannot acquire a play action',async()=>{
 let writes=0;const f=fixture(async path=>path.startsWith('/api/ha-media/state')?{state:'playing',observedAt:new Date().toISOString()}:path.endsWith('/play')?(writes++,{}):{items:[{title:'Synthetic film',selectionToken:'a'.repeat(32),canPlay:true}]});f.device.attributes.supported_features=128;await flush();f.find('library').open=true;f.find('library').dispatchEvent(new Event('toggle'));await flush();const button=f.find('list').children[0].children.find(child=>child.dataset.mediaPlay);assert.equal(button.disabled,true);await button.onclick();assert.equal(writes,0);f.media.close();
});


test('existing successful device readbacks refresh media state even when raw HA rows lack observation timestamps',async()=>{
 const f=fixture(async()=>({state:'playing',title:'Old',observedAt:new Date(Date.now()-1000).toISOString()}));await flush();
 f.device={entity_id:'media_player.synthetic_tv',state:'off',attributes:{supported_features:512,media_title:'Old',media_position:10,media_duration:100}};f.media.observe(f.device);assert.equal(f.find('heading').textContent,'电视已关机');assert.equal(f.find('progress').hidden,true);
 f.device={...f.device,state:'unavailable'};f.media.observe(f.device);assert.match(f.find('heading').textContent,/不可用/);assert.equal(f.find('progress').hidden,true);
 f.device={...f.device,state:'paused'};f.media.observe(f.device);assert.match(f.find('heading').textContent,/暂停/);f.media.close();
});


test('3D selection hands an opaque choice to the workspace before closing the drawer, without device writes',async()=>{
 const calls=[];const f=fixture(async path=>{calls.push(path);return path.includes('state?')?{state:'off',observedAt:new Date().toISOString()}:{items:[{title:'Synthetic film',selectionToken:'a'.repeat(32),canPlay:true}]};});
 f.document.documentElement={dataset:{view:'home3d'}};let closed=0,choice;f.document.querySelector=()=>({});f.root.HomeUI={close:()=>closed++};f.root.addEventListener('homesense-tv-play',event=>{choice=event.detail;event.preventDefault();});await flush();f.find('library').open=true;f.find('library').dispatchEvent(new Event('toggle'));await flush();
 const button=f.find('list').children[0].children.find(child=>child.textContent==='在3D屏幕播放');assert.ok(button);button.onclick();assert.equal(choice.entityId,f.device.entity_id);assert.equal(closed,1);assert.equal(calls.some(path=>path.endsWith('/play')||path.endsWith('/resolve')),false);f.media.close();
});
