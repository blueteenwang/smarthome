// Synthetic events only; no household or device identifiers from a deployment.
const test=require('node:test');
const assert=require('node:assert/strict');
const {HomeStateEngine}=require('../lib/home-state');
test('new events stamp current layout revision without rewriting older observations',()=>{
 let revision=4;
 const engine=new HomeStateEngine({persist:false,modelRevisionResolver:()=>revision});
 const first=engine.emit({type:'synthetic.observed',payload:{}});
 assert.equal(first.modelRevision,4);
 revision=5;
 assert.equal(engine.emit({type:'synthetic.observed',payload:{}}).modelRevision,5);
 assert.equal(first.modelRevision,4);
});
test('event revision accepts only nonnegative safe integers and needs no resolver',()=>{
 const engine=new HomeStateEngine({persist:false});
 for(const value of [-1,1.5,'4',Number.MAX_SAFE_INTEGER+1])assert.equal(engine.emit({type:'synthetic.observed',modelRevision:value}).modelRevision,undefined);
 assert.equal(engine.emit({type:'synthetic.observed',modelRevision:0}).modelRevision,0);
 assert.equal(engine.emit({type:'synthetic.observed'}).modelRevision,undefined);
 const unavailable=new HomeStateEngine({persist:false,modelRevisionResolver:()=>{throw Error('synthetic unavailable');}});
 assert.equal(unavailable.emit({type:'synthetic.observed'}).modelRevision,undefined);
});
