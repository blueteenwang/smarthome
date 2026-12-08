import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
function fixture({height=700,offset=0,top=148,navTop=620,width=390,immersive=false}={}){
 const values={},events={},frames=[],observed=[];
 const viewport={height,offsetTop:offset,addEventListener:(type,fn)=>events['vv-'+type]=fn};
 const win={innerHeight:height,innerWidth:width,visualViewport:viewport,addEventListener:(type,fn)=>events[type]=fn,requestAnimationFrame:fn=>(frames.push(fn),frames.length),ResizeObserver:class{constructor(fn){this.callback=fn;}observe(node){observed.push(node);}}};
 const nav={getBoundingClientRect:()=>({top:navTop,bottom:height-10,height:66,width:width-20})},header={};
 const workspace={getBoundingClientRect:()=>({top})};
 const doc={defaultView:win,querySelector:s=>s==='.side'?nav:header};
 const root={ownerDocument:doc,dataset:{immersive:String(immersive)},style:{setProperty:(key,value)=>values[key]=value},querySelector:()=>workspace};
 const realm=vm.createContext({});vm.runInContext(source+'\nthis.App=Home3DApp;',realm);
 const app=Object.assign(Object.create(realm.App.prototype),{root});
 return {app,values,events,frames,observed,viewport};
}
test('normal mobile budget stops before actual bottom navigation including its safe-area height',()=>{
 const f=fixture();f.app.syncViewportLayout();assert.equal(f.values['--h3-workspace-height'],'456px');assert.equal(f.observed.length,2);
});
test('immersive consumes visible viewport instead of ordinary header/nav deductions',()=>{
 const f=fixture({height:624,offset:12,immersive:true});f.app.syncViewportLayout();assert.equal(f.values['--h3-workspace-height'],'604px');assert.equal(f.values['--h3-visible-top'],'12px');
});
test('short landscape has no phone-model or minimum-stage assumption',()=>{
 const f=fixture({height:260,top:105,navTop:205});f.app.syncViewportLayout();assert.equal(f.values['--h3-workspace-height'],'84px');
});
test('desktop sidebar does not subtract its top from canvas height',()=>{
 const f=fixture({width:1200,top:80,navTop:0});f.app.syncViewportLayout();assert.equal(f.values['--h3-workspace-height'],'612px');
});
test('visual viewport moves and resizes share one pending frame and never reinstall observers',()=>{
 const f=fixture();f.app.syncViewportLayout();f.viewport.height=600;f.viewport.offsetTop=20;f.events['vv-scroll']();f.events['vv-resize']();f.events.resize();assert.equal(f.frames.length,1);f.frames[0]();assert.equal(f.values['--h3-visible-height'],'600px');assert.equal(f.values['--h3-visible-top'],'20px');assert.equal(f.observed.length,2);
});
test('browse CSS uses a measured flex budget for ordinary and immersive media with 44px label hit areas',()=>{
 const css=fs.readFileSync(new URL('../home3d/workspace.css',import.meta.url),'utf8');assert.match(css,/height:var\(--h3-workspace-height/);assert.match(css,/\.rx-panel\{flex:1 1 auto;min-height:0;overflow:auto/);assert.match(css,/min-height:44px;min-width:44px;padding:3px 8px;border:7px solid transparent;background-clip:padding-box/);
});

test('identical viewport notifications do not rewrite CSS geometry',()=>{
 const f=fixture();let writes=0;const original=f.app.root.style.setProperty;f.app.root.style.setProperty=(...args)=>{writes++;original(...args);};f.app.syncViewportLayout();assert.equal(writes,3);for(let i=0;i<50;i++)f.app.syncViewportLayout();assert.equal(writes,3);f.viewport.height=600;f.app.syncViewportLayout();assert.ok(writes>3);assert.equal(f.values['--h3-visible-height'],'600px');
});
