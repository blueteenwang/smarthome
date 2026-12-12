import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {HouseholdContextView} from '../home3d/household-context.mjs';
const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
// Reuse the generic DOM fixture without running another test module's tests.
const fixtureSource=fs.readFileSync(new URL('./unified-toolbar-independent-review.test.mjs',import.meta.url),'utf8');
const start=fixtureSource.indexOf('function fixture('),end=fixtureSource.indexOf('\n\ntest(',start);
assert.ok(start>=0&&end>start,'shared DOM fixture remains available');
const toolbarFixture=Function('vm','source',fixtureSource.slice(start,end)+'\nreturn fixture;')(vm,appSource);
function node(text=''){return {textContent:text,hidden:false,dataset:{},attributes:{},setAttribute(k,v){this.attributes[k]=v;}};}
function contextFixture(raw,people='',activity=''){
 const nodes=new Map([['[data-hc-occupancy]',node(raw)],['[data-hc-people]',node(people)],['[data-hc-activity]',node(activity)]]),summary=node('空间动态');let created=0;
 const body={prepend(n){created++;nodes.set('[data-hc-full-status]',n);}};nodes.set('.hc-insights-body',body);
 const host={dataset:{compactChrome:'true'},ownerDocument:{createElement:()=>node()}};
 const view=Object.assign(Object.create(HouseholdContextView.prototype),{host,details:{querySelector:()=>summary},q:s=>nodes.get(s)});
 return {view,nodes,summary,created:()=>created};
}
test('compact status keeps attention visible and the complete original facts readable in dynamics',()=>{
 const raw='3处有活动 · 1盏灯亮 · 8项离线 · 1项状态未知 · 占用待确认 3处',f=contextFixture(raw,'演示成员 · 在家','正在阅读');
 f.view.renderChromeSummary();const occupancy=f.nodes.get('[data-hc-occupancy]'),full=f.nodes.get('[data-hc-full-status]');
 assert.match(occupancy.textContent,/8项离线/);assert.ok(occupancy.textContent.split(' · ').length<=2);
 assert.equal(full.textContent,raw+' · 演示成员 · 在家 · 正在阅读');assert.equal(full.hidden,false);
 assert.equal(occupancy.attributes['aria-label'],full.textContent);assert.equal(occupancy.title,full.textContent);assert.equal(f.summary.attributes['aria-label'],'空间动态');assert.equal(f.summary.textContent,'动态');
});
test('unknown, failed, and loading states cannot become a healthy or empty compact status',()=>{
 for(const raw of ['1盏灯亮 · 1项状态未知','连接中断 · 状态待确认','正在读取空间状态…','占用待确认 3处']){
  const f=contextFixture(raw);f.view.renderChromeSummary();assert.equal(f.nodes.get('[data-hc-full-status]').textContent,raw);assert.ok(f.nodes.get('[data-hc-occupancy]').textContent);if(raw.includes('未知'))assert.match(f.nodes.get('[data-hc-occupancy]').textContent,/未知/);
 }
});
test('switching from compact back to normal preserves one full-status element and restored source text',()=>{
 const raw='有人 · 2项离线 · 1项状态未知',f=contextFixture(raw);f.view.renderChromeSummary();const line=f.nodes.get('[data-hc-full-status]');
 f.view.render=()=>{f.nodes.get('[data-hc-occupancy]').textContent=raw;f.view.renderChromeSummary();};
 for(let i=0;i<20;i++){f.view.setCompactChrome(false);assert.equal(f.nodes.get('[data-hc-occupancy]').textContent,raw);assert.equal(line.hidden,true);assert.equal(f.summary.textContent,'空间动态');f.view.setCompactChrome(true);}
 assert.equal(f.created(),1);assert.equal(f.nodes.get('[data-hc-full-status]'),line);
});
test('desktop tablet and mobile move one exact set of original controls without adding resize listeners or changing handlers',()=>{
 const f=toolbarFixture(),queries=new Map();
 f.doc.defaultView={matchMedia(query){if(!queries.has(query))queries.set(query,{matches:false,listeners:[],addEventListener(k,fn){this.listeners.push(fn);}});return queries.get(query);}};
 f.app.syncSpaceToolbar();const {node}=f.app.spaceToolbar,quick=node.querySelector('[data-space-quick]'),more=node.querySelector('.h3-space-more-menu');
 const device=node.querySelector('[data-space-devices]'),lighting=f.controls.get('lightingAppearance'),edit=f.controls.get('edit'),handlers=[device.onclick,lighting.onclick,edit.onclick];
 const size=(medium,wide)=>{queries.get('(min-width:900px)').matches=medium;queries.get('(min-width:1200px)').matches=wide;for(const q of queries.values())q.listeners.forEach(fn=>fn());};
 size(true,true);for(const n of [device,lighting,edit])assert.equal(n.parentNode,quick);
 size(true,false);for(const n of [device,lighting])assert.equal(n.parentNode,quick);assert.equal(edit.parentNode,more);
 size(false,false);assert.equal(device.parentNode,quick);for(const n of [lighting,edit])assert.equal(n.parentNode,more);
 for(let i=0;i<30;i++)f.app.syncSpaceToolbar();assert.equal(node.querySelectorAll('[data-space-devices]').length,1);assert.deepEqual([device.onclick,lighting.onclick,edit.onclick],handlers);for(const q of queries.values())assert.equal(q.listeners.length,1);
 size(true,true);f.app.edit=true;f.app.syncSpaceToolbar();assert.equal(lighting.parentNode,f.original);assert.equal(edit.parentNode,f.original);assert.equal(node.hidden,true);
});
test('one original live-context host shares the header and returns to its original owner when edit takes over',()=>{
 const f=toolbarFixture(1600),Node=f.original.constructor,host=new Node('section'),details=new Node('details'),summary=new Node('summary');host.className='hc-room-context';details.append(summary);host.append(details);f.original.append(host);
 const modes=[];f.experience.context={host,details,setCompactChrome(v){modes.push(v);},closeDetails(){details.open=false;}};
 f.app.syncSpaceToolbar();const state=f.app.spaceToolbar;
 assert.equal(host.parentNode,state.node.querySelector('[data-space-context]'));assert.equal(modes.at(-1),true);
 for(let i=0;i<20;i++)f.app.syncSpaceToolbar();assert.equal(host.parentNode,state.node.querySelector('[data-space-context]'));assert.equal(details.listeners.toggle.length,1);
 f.app.edit=true;f.app.syncSpaceToolbar();assert.equal(host.parentNode,f.original);assert.equal(modes.at(-1),false);
});
test('dynamics view and more popovers are mutually exclusive and escape returns to the actual dynamics trigger',()=>{
 const f=toolbarFixture(1600),Node=f.original.constructor,host=new Node('section'),details=new Node('details'),summary=new Node('summary');details.append(summary);host.append(details);f.original.append(host);
 f.experience.context={host,details,setCompactChrome(){},closeDetails(){details.open=false;}};f.app.syncSpaceToolbar();const state=f.app.spaceToolbar;
 details.open=true;state.more.open=true;state.more.emit('toggle');assert.equal(details.open,false);
 details.open=true;details.emit('toggle');assert.equal(state.more.open,false);
 state.views.open=true;state.views.emit('toggle');assert.equal(details.open,false);
 state.views.open=false;details.open=true;let prevented=false;state.node.emit('keydown',{key:'Escape',preventDefault(){prevented=true;},stopPropagation(){}});
 assert.equal(details.open,false);assert.equal(f.doc.activeElement,summary);assert.equal(prevented,true);
 details.open=true;for(const fn of f.doc.listeners.pointerdown||[])fn({target:f.original});assert.equal(details.open,false);
});
test('a lighting task whose trigger moves into overflow restores focus to More, while visible direct triggers and external interaction retain ownership',()=>{
 for(const mode of ['relocated','direct','external']){
  const f=toolbarFixture(1600);f.app.syncSpaceToolbar();const state=f.app.spaceToolbar,trigger=f.controls.get('lightingAppearance');
  state.node.emit('click',{target:trigger});assert.equal(state.directLightingTrigger,trigger);
  if(mode!=='direct'){state.medium.matches=false;state.wide.matches=false;f.media.forEach(q=>q.listeners.forEach(fn=>fn()));assert.equal(trigger.parentNode,state.node.querySelector('.h3-space-more-menu'));}
  if(mode==='external'){f.original.focus();for(const fn of f.doc.listeners.focusin||[])fn({target:f.original});assert.equal(state.directLightingTrigger,null);}
  else trigger.focus();
  for(const fn of f.doc.listeners['task-closed']||[])fn({});
  assert.equal(f.doc.activeElement,mode==='relocated'?state.more.querySelector('summary'):mode==='direct'?trigger:f.original);
 }
});
