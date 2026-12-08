import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const start=source.indexOf('  move(e) {'),end=source.indexOf('  up(e) {',start);
assert.ok(start>=0&&end>start);
const move=vm.runInNewContext('({'+source.slice(start,end).trim()+'}).move');
function fixture(overrides={}){const calls={pick:0,hover:0,drag:0},scene={edit:false,drawing:false,positionPicking:false,interacting:false,pointer:null,drag:null,pick(){calls.pick++;return null;},point(){return {x:1,z:2};},renderer:{domElement:{style:{}}},cb:{hover(){calls.hover++;},drag(){calls.drag++;}},...overrides};return {scene,calls};}
test('independent: touch orbit does not raycast detailed house meshes for a hover cursor',()=>{const f=fixture({pointer:{id:1,x:0,y:0,moved:false},interacting:true});for(let i=0;i<120;i++)move.call(f.scene,{pointerId:1,pointerType:'touch',isPrimary:true,clientX:10+i,clientY:20});assert.equal(f.scene.pointer.moved,true);assert.equal(f.calls.pick,0);assert.equal(f.calls.hover,0);});
test('independent: editing drag still emits geometric drag updates without hover raycasts',()=>{const f=fixture({edit:true,pointer:{id:1,x:0,y:0,moved:false},drag:{hit:{type:'device',id:'synthetic-light'},start:{x:0,z:0}}});for(let i=0;i<20;i++)move.call(f.scene,{pointerId:1,pointerType:'touch',isPrimary:true,clientX:10+i,clientY:20});assert.equal(f.calls.drag,20);assert.equal(f.calls.pick,0);});
test('independent: a stationary desktop hover keeps real picking available',()=>{const f=fixture();move.call(f.scene,{pointerId:1,pointerType:'mouse',isPrimary:true,clientX:10,clientY:20});assert.equal(f.calls.pick,1);assert.equal(f.calls.hover,1);});
