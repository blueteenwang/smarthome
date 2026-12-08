import test from 'node:test';
import assert from 'node:assert/strict';
import Navigation from '../family-navigation.js';

function fixture(t,{view='plan',scope=true,denyRoute=false}={}) {
 const previous={window:globalThis.window,document:globalThis.document},bus=new EventTarget();
 class Element {
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attrs={};this.hidden=false;this.disabled=false;this.value='';this.classList={toggle(){}};}
  setAttribute(k,v){this.attrs[k]=String(v);if(k==='hidden')this.hidden=true;if(k==='disabled')this.disabled=true;if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(v);}
  getAttribute(k){return this.attrs[k]??null;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=[...nodes];}
  querySelectorAll(selector){const match=selector.match(/^\[([^=\]]+)(?:="([^"]+)")?\]$/),results=[];const visit=n=>{for(const child of n.children){if(match&&child.getAttribute(match[1])!==null&&(match[2]===undefined||child.getAttribute(match[1])===match[2]))results.push(child);visit(child);}};visit(this);return results;}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  set innerHTML(html){this.children=[];const stack=[this];for(const m of html.matchAll(/<\/?([\w-]+)([^>]*)>/g)){if(m[0].startsWith('</')){stack.pop();continue;}const node=new Element(m[1]);for(const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g))node.setAttribute(a[1],a[2]??'');stack.at(-1).append(node);if(!['input','br','hr'].includes(m[1]))stack.push(node);}}
 }
 const doc={createElement:tag=>new Element(tag),documentElement:{dataset:{view:'home3d'}}};globalThis.window=bus;globalThis.document=doc;t.after(()=>Object.assign(globalThis,previous));
 let state={spaceId:scope?'fiction-area':null,roomId:null,view},nav;const routes=[],requests=[];
 nav=Navigation.create({document:doc,read:()=>state,write:next=>{state=next},spaces:()=>[{id:'fiction-area',name:'演示空间'}],activate:page=>{routes.push(page);if(!denyRoute){doc.documentElement.dataset.view=page;nav.sync(page)}},renderDevices(){},spaceOf:()=>null});
 nav.sync('home3d');bus.addEventListener('homesense-family-request',event=>requests.push(event.detail));
 return {nav,bus,doc,routes,requests,state:()=>state,select:nav.element.querySelector('[data-family-view-select]'),notice:nav.element.querySelector('[data-family-notice]'),change(value){this.select.value=value;return this.select.onchange();}};
}

test('native view selector dispatches the existing preflight and committed request while preserving exact room scope',t=>{
 const f=fixture(t);assert.ok(f.select,'the compact view entry must exist');assert.equal(f.select.getAttribute('aria-label'),'空间视图');f.change('photo');
 assert.equal(f.state().view,'photo');assert.equal(f.select.value,'photo');assert.equal(f.state().spaceId,'fiction-area');assert.deepEqual(f.routes,['home3d']);
 assert.equal(f.requests.length,2);assert.equal(f.requests[0].preflight,true);assert.equal(f.requests[1].preflight,false);assert.equal(f.requests[1].view,'photo');
});

test('native view change rejected by an active owner restores previous choice and does not route or mutate selection',t=>{
 const f=fixture(t),before={...f.state()};f.bus.addEventListener('homesense-family-request',event=>{event.detail.reason='演示编辑尚未完成';event.preventDefault()});
 f.change('devices');assert.deepEqual(f.state(),before);assert.equal(f.select.value,'plan');assert.deepEqual(f.routes,[]);assert.equal(f.notice.hidden,false);assert.equal(f.notice.textContent,'演示编辑尚未完成');
});

test('router refusal and whole-home media requests both restore the visible native value',t=>{
 const denied=fixture(t,{denyRoute:true});denied.change('devices');assert.equal(denied.select.value,'plan');assert.equal(denied.state().view,'plan');assert.equal(denied.doc.documentElement.dataset.view,'home3d');
 const all=fixture(t,{scope:false});all.change('live');assert.equal(all.select.value,'plan');assert.equal(all.state().view,'plan');assert.deepEqual(all.routes,[]);assert.match(all.notice.textContent,/先选择/);
});

test('scan stays an honest secondary view and rejects selecting its disabled placeholder as a primary source',t=>{
 const f=fixture(t);f.bus.dispatchEvent(new CustomEvent('homesense-family-selection',{detail:{spaceId:'fiction-area',roomId:'fiction-room',view:'scan'}}));
 assert.equal(f.select.value,'scan');assert.equal(f.state().view,'plan');
 const scan=f.select.children.find(node=>node.attrs.value==='scan');assert.equal(scan.disabled,true);assert.equal(scan.hidden,true);
 f.change('scan');assert.equal(f.select.value,'scan');assert.deepEqual(f.routes,[]);f.change('plan');assert.equal(f.select.value,'plan');assert.equal(f.state().roomId,'fiction-room');
});

test('legacy visual view buttons are removed from keyboard and touch navigation without deleting guarded handlers',t=>{
 const f=fixture(t),legacy=f.nav.element.querySelectorAll('[data-family-view]');assert.equal(legacy.length,4);
 for(const button of legacy){assert.equal(button.hidden,true);assert.equal(button.getAttribute('tabindex'),'-1');assert.equal(typeof button.onclick,'function');}
 const tasks=f.nav.element.querySelectorAll('[data-home-section]');assert.equal(tasks.find(node=>node.dataset.homeSection==='space').hidden,true);assert.match(tasks.find(node=>node.dataset.homeSection==='overview').getAttribute('aria-label'),/总览/);
 f.nav.sync('home');assert.equal(f.nav.element.dataset.compactSpace,'false');assert.equal(tasks.find(node=>node.dataset.homeSection==='space').hidden,false);assert.equal(f.nav.element.querySelector('[data-family-space-tools]').hidden,true);
});
