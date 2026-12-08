import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalPlanReview} from '../home3d/local-plan-review.mjs';
const square=(x,z,size)=>[{x,z},{x:x+size,z},{x:x+size,z:z+size},{x,z:z+size}];
const candidates=()=>[
 {id:'region-1',points:square(2,2,80),area:64,recommended:true,reason:null,parentId:null,conflictsWith:['region-2'],room:{id:'detected-0',name:'识别空间 1',spaceId:null,points:square(-4,-4,8)}},
 {id:'region-2',points:square(20,20,20),area:4,recommended:false,reason:'nested-outline',parentId:'region-1',conflictsWith:['region-1'],room:{id:'detected-1',name:'识别空间 2',spaceId:null,points:square(-1,-1,2)}},
 {id:'region-3',points:square(90,2,40),area:16,recommended:true,reason:null,parentId:null,conflictsWith:[],room:{id:'detected-2',name:'识别空间 3',spaceId:null,points:square(-2,-2,4)}}
];
function fixture(t){
 const previous=globalThis.document;const created=[];
 const element=(tag)=>({tag,children:[],listeners:new Map(),attributes:{},dataset:{},open:false,textContent:'',disabled:false,checked:false,
  append(...items){for(const item of items)item.parentNode=this;this.children.push(...items);},replaceChildren(...items){this.children=[];this.append(...items);},setAttribute(name,value){this.attributes[name]=String(value);},getAttribute(name){return this.attributes[name];},contains(node){return node===this||this.children.some(child=>child.contains(node));},getBoundingClientRect(){return {left:0,top:0,width:320,height:360};},addEventListener(name,fn){this.listeners.set(name,fn);},removeEventListener(name,fn){if(this.listeners.get(name)===fn)this.listeners.delete(name);},dispatch(name,event={}){this.listeners.get(name)?.(event);},focus(){this.focused=true;},querySelector(selector){this.nodes ||= new Map();if(!this.nodes.has(selector))this.nodes.set(selector,element(selector));return this.nodes.get(selector);}});
 globalThis.document={createElement:tag=>{const e=element(tag);created.push(e);return e;},createElementNS:(_ns,tag)=>{const e=element(tag);created.push(e);return e;}};t.after(()=>{globalThis.document=previous;});
 const errors=[],events=[];let token='base-1';
 const ui={open(dialog,trigger){dialog.open=true;events.push(['open',trigger]);},close(dialog,options){dialog.open=false;events.push(['close',options]);dialog.dispatch('task-closed');},error(_dialog,message){errors.push(message);},busy(_dialog,value){events.push(['busy',value]);},clean(){events.push(['clean']);}};
 const root=element('root'),view=new LocalPlanReview({root,HomeUI:ui});
 const open=(extra={})=>view.open({candidates:candidates(),preview:{width:140,height:90},baseToken:token,getBaseToken:()=>token,...extra});
 return {view,open,errors,events,created,root,setToken(value){token=value;},cancel(){view.dialog.open=false;view.dialog.dispatch('task-closed');}};
}
const text=node=>node.textContent+node.children.map(text).join('');

test('recommended contours start selected, nested remains visible and unselected without a furniture claim',async t=>{
 const {view,open}=fixture(t);const answer=open();assert.deepEqual([...view.task.selected],['region-1','region-3']);
 const list=view.q('[data-candidates]');assert.equal(list.children.length,3);assert.match(text(list),/轮廓 2 · 4.0 ㎡ · 内嵌闭合轮廓/);assert.doesNotMatch(text(list),/家具/);
 const svg=view.q('[data-preview]').children[0];const box=svg.attributes.viewBox.split(' ').map(Number);assert.ok(box.length===4&&box.every(Number.isFinite));assert.ok(box[0]<2&&box[1]<2&&box[0]+box[2]>130&&box[1]+box[3]>82,'initial view contains all candidates with context rather than fitting page advertising');assert.equal(svg.children.filter(n=>n.tag==='polygon').length,3);
 view.accept();const result=await answer;assert.deepEqual(result.candidateIds,['region-1','region-3']);assert.deepEqual(result.rooms.map(r=>r.id),['detected-0','detected-2']);assert.ok(result.rooms.every(r=>r.spaceId===null));
});

test('nested-parent conflict refuses only the attempted check; explicit replacement in either direction keeps unrelated rooms',async t=>{
 const {view,open,errors}=fixture(t);const answer=open();assert.equal(view.choose('region-2',true),false);assert.deepEqual([...view.task.selected],['region-1','region-3']);assert.match(errors.at(-1),/先取消/);
 assert.equal(view.choose('region-1',false),true);assert.equal(view.choose('region-2',true),true);assert.equal(view.choose('region-1',true),false);assert.deepEqual([...view.task.selected],['region-3','region-2']);
 view.accept();assert.deepEqual((await answer).candidateIds,['region-2','region-3']);
});

test('cancel resolves null and reopening preserves all candidates and deliberate selections',async t=>{
 const {view,open,cancel}=fixture(t);const source=candidates(),before=structuredClone(source);const answer=open({candidates:source});view.choose('region-3',false);cancel();assert.equal(await answer,null);assert.deepEqual(source,before);
 const reopened=view.reopen();assert.equal(view.task.candidates.length,3);assert.deepEqual([...view.task.selected],['region-1']);cancel();assert.equal(await reopened,null);
});

test('layout changed during review refuses adoption and retains current choices for inspection',async t=>{
 const {view,open,setToken,errors,cancel}=fixture(t);const answer=open();view.choose('region-3',false);setToken('new-dirty-layout');view.accept();assert.ok(view.task);assert.equal(view.dialog.open,true);assert.deepEqual([...view.task.selected],['region-1']);assert.match(errors.at(-1),/布局已变化/);cancel();assert.equal(await answer,null);
 const reopened=view.reopen();view.accept();assert.ok(view.task);cancel();await reopened;
});

test('a new recognition settles the old task null and late old checkbox handlers cannot change the new selection',async t=>{
 const {view,open,cancel}=fixture(t);const first=open(),old=view.task,oldInput=view.inputs.get('region-3');const second=open({selectedIds:['region-3']});assert.equal(await first,null);assert.notEqual(view.task.generation,old.generation);oldInput.checked=false;oldInput.onchange();assert.deepEqual([...view.task.selected],['region-3']);cancel();await second;
});

test('empty selection and conflicting defaults stay in-task with an actionable explanation',async t=>{
 const {view,open,errors,cancel}=fixture(t);let answer=open({selectedIds:[]});assert.equal(view.q('[data-accept]').disabled,true);view.accept();assert.match(errors.at(-1),/至少选择/);cancel();await answer;
 answer=open({selectedIds:['region-1','region-2']});assert.equal(view.q('[data-accept]').disabled,true);assert.match(view.q('[data-selection]').textContent,/相互包含/);view.accept();assert.match(errors.at(-1),/冲突/);assert.equal(view.task.selected.size,2);cancel();await answer;
});

test('invalid geometry and overlap stay numbered but disabled, including recommended candidates',async t=>{
 const {view,open,cancel,errors}=fixture(t);const rows=candidates();rows[0].disabled=true;rows[0].reason='invalid-geometry';rows[2].disabled=true;rows[2].reason='existing-overlap';const answer=open({candidates:rows});assert.deepEqual([...view.task.selected],[]);assert.equal(view.inputs.get('region-1').disabled,true);assert.equal(view.choose('region-1',true),false);assert.match(errors.at(-1),/不可采用/);assert.match(text(view.q('[data-candidates]')),/已有空间保持不变/);assert.equal(view.task.candidates.length,3);cancel();await answer;
});

test('review returns independent room copies and never calls external APIs or mutates a layout',async t=>{
 const {view,open}=fixture(t);const source=candidates(),before=structuredClone(source);const answer=open({candidates:source});view.accept();const result=await answer;result.rooms[0].name='仅修改结果';assert.deepEqual(source,before);assert.notEqual(view.lastTask.candidates[0].room.name,'仅修改结果');
});

test('SVG ignores external paths and renders names only as text rather than HTML',async t=>{
 const {view,open,cancel}=fixture(t);const rows=candidates();rows[0].room.name='<script>synthetic</script>';const answer=open({candidates:rows,preview:{width:140,height:90,imageUrl:'https://synthetic.invalid/photo'}});assert.equal(view.q('[data-preview]').children[0].children.some(n=>n.tag==='image'),false);cancel();await answer;
});

test('selection rerender restores keyboard focus and uses shared busy/clean/close ordering',async t=>{
 const {view,open,events}=fixture(t);const answer=open();view.choose('region-3',false);assert.equal(view.inputs.get('region-3').focused,true);view.accept();await answer;const changes=events.filter(e=>e[0]==='busy');assert.deepEqual(changes,[['busy',true],['busy',false]]);assert.equal(events.at(-1)[0],'close');
});

test('a queued close from an accepted task cannot cancel a newly opened review',async t=>{
 const {view,open,cancel}=fixture(t);const original=view.ui.close;view.ui.close=(dialog)=>{dialog.open=false;};const answer=open();view.accept();await answer;const second=open();view.dialog.dispatch('task-closed');assert.ok(view.task);view.ui.close=original;cancel();assert.equal(await second,null);
});

test('malformed IDs, nonfinite points, or foreign conflict IDs fail before opening a task',t=>{
 const {open,root}=fixture(t);for(const edit of [rows=>rows.push(rows[0]),rows=>rows[0].points[0].x=NaN,rows=>rows[0].conflictsWith=['foreign']]){const rows=candidates();edit(rows);assert.throws(()=>open({candidates:rows}),/无效/);}assert.equal(root.children.length,0);
});


test('capacity-limited contours remain visible but never default selected or become adoptable',async t=>{
 const {view,open,cancel}=fixture(t);const rows=candidates();
 for(const row of rows){row.disabled=true;row.reason='capacity-limit';}
 const answer=open({candidates:rows});assert.equal(view.task.candidates.length,3);assert.deepEqual([...view.task.selected],[]);
 assert.ok([...view.inputs.values()].every(input=>input.disabled&&!input.checked));assert.equal(view.q('[data-accept]').disabled,true);
 assert.match(text(view.q('[data-candidates]')),/布局空间已达上限，先移除不需要的空间/);
 assert.equal(view.choose('region-1',true),false);assert.equal(view.task.selected.size,0);cancel();assert.equal(await answer,null);
});


test('selection-only review disables the discard guard and cancels directly while retaining choices',async t=>{
 const {view,open,cancel}=fixture(t);let confirms=0;view.ui.confirm=()=>{confirms++;throw Error('unexpected second confirmation');};
 const answer=open();assert.equal(view.dialog.dataset.guardChanges,'false');view.choose('region-3',false);cancel();
 assert.equal(await answer,null);assert.equal(confirms,0);assert.deepEqual([...view.lastTask.selected],['region-1']);
 const reopened=view.reopen();assert.deepEqual([...view.task.selected],['region-1']);cancel();assert.equal(await reopened,null);assert.equal(confirms,0);
});


test('local preview keeps its DOM and zoom during selection, cancel and reopening',async t=>{
 const {view,open,cancel}=fixture(t),answer=open(),svg=view.q('[data-preview]').children[0];
 view.previewCanvas.zoomIn();const zoomed=svg.attributes.viewBox;view.choose('region-3',false);
 assert.equal(view.q('[data-preview]').children[0],svg);assert.equal(svg.attributes.viewBox,zoomed);
 cancel();assert.equal(await answer,null);const reopened=view.reopen(),next=view.q('[data-preview]').children[0];
 assert.notEqual(next,svg);assert.equal(next.attributes.viewBox,zoomed);assert.deepEqual([...view.task.selected],['region-1']);
 cancel();await reopened;
});

test('map checkbox state follows the same conflict rules as the list without replacing the map',async t=>{
 const {view,open,cancel,errors}=fixture(t),answer=open(),svg=view.q('[data-preview]').children[0];
 const parent=view.previewPolygons.get('region-1'),nested=view.previewPolygons.get('region-2');
 assert.equal(parent.attributes.role,'checkbox');assert.equal(parent.attributes['aria-checked'],'true');
 assert.equal(view.choose('region-2',true),false);assert.match(errors.at(-1),/包含同一片空间/);
 assert.equal(nested.attributes['aria-checked'],'false');view.choose('region-1',false);view.choose('region-2',true);
 assert.equal(parent.attributes['aria-checked'],'false');assert.equal(nested.attributes['aria-checked'],'true');
 assert.equal(view.q('[data-preview]').children[0],svg);cancel();await answer;
});
