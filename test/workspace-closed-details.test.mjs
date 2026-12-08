import test from 'node:test';
import assert from 'node:assert/strict';
import {visibleWorkspaceRects} from '../home3d/workspace-panels.mjs';
import {arrangeDevicePins} from '../home3d/display-policy.mjs';
function fixture(){
 const rect={left:3,top:176,right:349,bottom:408,width:346,height:232};
 const doc={defaultView:{getComputedStyle:()=>({display:'block',visibility:'visible'})}};
 function node(tagName='DIV',bounds=rect){return {tagName,ownerDocument:doc,parentElement:null,children:[],open:false,hidden:false,append(...children){for(const child of children){child.parentElement=this;this.children.push(child)}},contains(target){return target===this||this.children.some(child=>child.contains(target))},getBoundingClientRect:()=>bounds};}
 const host=node('DIV',{left:0,top:0,right:390,bottom:600,width:390,height:600});let selected=[];host.querySelectorAll=()=>selected;
 return {node,host,select:value=>selected=value};
}
test('closed native details bodies never become blockers merely because their stale rectangle and CSS remain measurable',()=>{
 const f=fixture(),details=f.node('DETAILS'),summary=f.node('SUMMARY',{left:3,top:140,right:349,bottom:172,width:346,height:32}),body=f.node();f.host.append(details);details.append(summary,body);f.select([summary,body]);
 assert.deepEqual(visibleWorkspaceRects(f.host),[{left:3,top:140,right:349,bottom:172,width:346,height:32}]);
 details.open=true;assert.equal(visibleWorkspaceRects(f.host).length,2);details.open=false;assert.equal(visibleWorkspaceRects(f.host).length,1);
});
test('only the first summary subtree remains painted when a details is closed',()=>{
 const f=fixture(),details=f.node('DETAILS'),first=f.node('SUMMARY'),nested=f.node(),second=f.node('SUMMARY');f.host.append(details);details.append(first,second);first.append(nested);f.select([nested,second]);
 assert.equal(visibleWorkspaceRects(f.host).length,1);
});
test('nested open details still cannot expose content inside a closed ancestor',()=>{
 const f=fixture(),outer=f.node('DETAILS'),first=f.node('SUMMARY'),body=f.node(),inner=f.node('DETAILS'),innerSummary=f.node('SUMMARY'),innerBody=f.node();inner.open=true;
 f.host.append(outer);outer.append(first,body);body.append(inner);inner.append(innerSummary,innerBody);f.select([innerSummary,innerBody]);
 assert.deepEqual(visibleWorkspaceRects(f.host),[]);outer.open=true;assert.equal(visibleWorkspaceRects(f.host).length,2);inner.open=false;assert.equal(visibleWorkspaceRects(f.host).length,1);
});
test('browser painting evidence can exclude an unpainted measurable tool',()=>{
 const f=fixture(),tool=f.node();f.host.append(tool);tool.checkVisibility=options=>{assert.equal(options.contentVisibilityAuto,true);return false};f.select([tool]);assert.deepEqual(visibleWorkspaceRects(f.host),[]);
});
test('the real blocker projection no longer hides a mobile room behind a closed insights body',()=>{
 const f=fixture(),details=f.node('DETAILS'),summary=f.node('SUMMARY'),body=f.node();f.host.append(details);details.append(summary,body);f.select([body]);
 const positions=[[80,220],[185,220],[290,220],[80,330],[185,330],[290,330]],pins=positions.map(([x,y],i)=>({id:'synthetic-'+i,x,y,width:44,height:44,visible:true}));
 const arranged=arrangeDevicePins(pins,390,600,{blockedRects:visibleWorkspaceRects(f.host)});
 assert.equal(arranged.filter(p=>p.visible).length,6);assert.ok(arranged.every((p,i)=>p.x===pins[i].x&&p.y===pins[i].y));
});
