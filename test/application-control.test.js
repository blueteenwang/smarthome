const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createApplicationControl}=require('../lib/lifecycle/application-control');
test('shutdown awaits pending background cancellation before closing any database or exiting',async()=>{
 const events=new EventEmitter(),order=[];let release;
 const drain=new Promise(resolve=>release=resolve);
 const control=createApplicationControl({events,server:{close:()=>order.push('server-close')},getIngest:()=>null,
  stopResources:async()=>{order.push('abort');await drain;order.push('drained');},closeStores:()=>order.push('stores-close'),exit:()=>order.push('exit')});
 control.start();events.emit('SIGTERM');assert.deepEqual(order,['abort']);events.emit('SIGINT');assert.deepEqual(order,['abort']);
 release();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(order,['abort','drained','server-close','stores-close','exit']);
});
test('restart spawns one replacement only after background work has drained',async()=>{
 const order=[];const control=createApplicationControl({server:{close:done=>{order.push('server-close');done();}},getIngest:()=>null,
  stopResources:async()=>order.push('drained'),closeStores:()=>order.push('stores-close'),exit:()=>order.push('exit'),
  spawn:()=>{order.push('spawn');return {unref(){}};},setTimer:()=>({unref(){}}),execPath:'synthetic-node',entry:'synthetic-server.js',cwd:'synthetic-cwd',env:{}});
 await control.restart();await control.restart();assert.deepEqual(order,['drained','spawn','server-close','stores-close','exit']);
});
