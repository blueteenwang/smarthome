import test from 'node:test';import assert from 'node:assert/strict';
import {geometryReviewCopy,SemanticPlanReview} from '../home3d/semantic-review.mjs';
const report=(extra={})=>({referenceCount:12,predictedCount:8,matchedNames:12,meanIoU:.506566,passed:false,geometryMetrics:{tp:7,fp:1,fn:5},...extra});
test('geometric one-to-one counts replace misleading name coverage and are not called recognition accuracy',()=>{
 const text=geometryReviewCopy(report());assert.match(text,/边界匹配 7\/12 · 误框 1 · 漏框 5/);assert.doesNotMatch(text,/名称覆盖|准确率|100%|50\.7%/);assert.match(text,/未通过门槛/);
 assert.match(geometryReviewCopy(report({passed:true})),/通过暂定门槛，仍需核对/);
 assert.match(geometryReviewCopy(report({predictedCount:0,geometryMetrics:{tp:0,fp:0,fn:12}})),/边界匹配 0\/12 · 误框 0 · 漏框 12/);
});
test('legacy reports expose only available overlap and never infer geometric matches from names',()=>{
 const text=geometryReviewCopy(report({geometryMetrics:undefined,matchedNames:12}));assert.match(text,/旧报告平均 IoU 50\.7% · 缺少几何误差统计/);assert.doesNotMatch(text,/边界匹配|名称覆盖|准确率/);
 for(const meanIoU of [null,'1',NaN,Infinity,-1,1.1])assert.match(geometryReviewCopy(report({geometryMetrics:undefined,meanIoU})),/统计暂不可用/);
});
test('invalid counts, nulls, coercible strings and inconsistent geometry fall back without invented zero counts',()=>{
 const invalid=[null,[],{}, {tp:null,fp:1,fn:12},{tp:'7',fp:1,fn:5},{tp:7,fp:-1,fn:5},{tp:7,fp:1,fn:4},{tp:7,fp:2,fn:5},{tp:7.1,fp:1,fn:4.9},{tp:Number.MAX_SAFE_INTEGER+1,fp:0,fn:0}];
 for(const geometryMetrics of invalid){const copy=geometryReviewCopy(report({geometryMetrics}));assert.doesNotMatch(copy,/边界匹配/);assert.match(copy,/缺少几何误差统计/);}
 for(const referenceCount of [null,'12',-1,1.5,Infinity])assert.match(geometryReviewCopy(report({referenceCount,passed:true})),/尚无有效人工参考/);
 for(const predictedCount of [null,'8',-1,1.5])assert.doesNotMatch(geometryReviewCopy(report({predictedCount})),/边界匹配/);
});
test('zero-reference reports cannot claim a passing geometric assessment',()=>{
 const text=geometryReviewCopy(report({referenceCount:0,predictedCount:0,geometryMetrics:{tp:0,fp:0,fn:0},passed:true}));assert.equal(text,'尚无有效人工参考，无法评估边界。');assert.doesNotMatch(text,/0\/0|通过|100/);
});
test('actual evaluation gate preserves manual reference confirmation and report link without auto approving',async()=>{
 const checkbox={checked:false},apply={disabled:false},gate={hidden:true,innerHTML:'',insertAdjacentHTML(_,text){this.innerHTML+=text},querySelector:()=>checkbox},nodes=new Map([['[data-evaluation]',gate],['[data-apply]',apply]]);
 const dialog={querySelector:selector=>{if(!nodes.has(selector))nodes.set(selector,{textContent:'',innerHTML:''});return nodes.get(selector)},querySelectorAll:()=>[]};
 const view=Object.assign(Object.create(SemanticPlanReview.prototype),{proposal:{rooms:[],assessment:[],warnings:[]},evaluation:{accepted:report()},reviewDialog:dialog,compatible:()=>true,getLayout:()=>({rooms:[],devices:[]}),preview(){},consequence(){}});
 const previous=globalThis.HomeUI;globalThis.HomeUI={open(){}};try{await view.openReview();assert.equal(apply.disabled,true);assert.equal(checkbox.checked,false);assert.match(gate.innerHTML,/边界匹配 7\/12/);assert.match(gate.innerHTML,/href="\/api\/home3d\/evaluation-report"/);assert.match(gate.innerHTML,/data-reference-confirmed/);assert.doesNotMatch(gate.innerHTML,/名称覆盖/);checkbox.checked=true;checkbox.onchange();assert.equal(apply.disabled,false);checkbox.checked=false;checkbox.onchange();assert.equal(apply.disabled,true);}finally{globalThis.HomeUI=previous;}
});
