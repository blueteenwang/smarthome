import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../index-world.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('function startBackgroundReaders(){'),html.indexOf('\ninitThemePicker();restoreNavigation();initPerceptionControl();startBackgroundReaders();'));
assert.ok(source.startsWith('function startBackgroundReaders(){'));
function harness(view='home3d',hidden=false){
 const calls=[],listeners=new Map(),visibility=new Set(),frames=[],timers=new Map(),intervals=new Map();let observer;
 const context={document:{hidden,documentElement:{dataset:{view}},addEventListener:(key,fn)=>{if(key==='visibilitychange')visibility.add(fn);},removeEventListener:(key,fn)=>{if(key==='visibilitychange')visibility.delete(fn);}},window:{addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:(key,fn)=>{if(listeners.get(key)===fn)listeners.delete(key);}},MutationObserver:class{constructor(fn){this.fn=fn;observer=this;}observe(){}disconnect(){this.disconnected=true;}},requestAnimationFrame:fn=>frames.push(fn),setTimeout:fn=>{timers.set(1,fn);return 1;},clearTimeout:key=>timers.delete(key),Promise,loadCore:()=>calls.push('core'),startVoiceCaptions:()=>calls.push('captions'),loadDevices:options=>calls.push(options.background?'devices-background':'devices'),loadHistory:()=>calls.push('history'),loadUsage:()=>calls.push('usage'),loadPerception:()=>calls.push('perception'),loadAnalysis:()=>calls.push('analysis'),setInterval:(fn,ms)=>intervals.set(ms,fn)};
 vm.runInNewContext(source+';startBackgroundReaders();',context);
 return {context,calls,listeners,frames,timers,visibility,intervals,startPolling(){vm.runInNewContext('startBackgroundPolling();',context);},show(value=true){context.document.hidden=!value;for(const fn of [...visibility])fn();},get observer(){return observer;},paint(){const tasks=frames.splice(0);for(const fn of tasks)fn();},ready(){listeners.get('homesense-family-ready')?.();}};
}
test('overview keeps immediate reader startup',()=>{const h=harness('home');assert.deepEqual(h.calls,['core','captions']);assert.equal(h.listeners.size,0);assert.equal(h.frames.length,0);});
test('direct 3D paints twice before hidden readers hydrate',()=>{const h=harness();assert.deepEqual(h.calls,[]);h.ready();assert.deepEqual(h.calls,[]);h.paint();assert.deepEqual(h.calls,[]);h.paint();assert.deepEqual(h.calls,['core','captions']);assert.equal(h.timers.size,0);assert.equal(h.listeners.size,0);assert.equal(h.observer.disconnected,true);h.ready();h.paint();assert.equal(h.calls.length,2);});
test('leaving a loading 3D workspace resumes readers without waiting for ready',()=>{const h=harness();h.context.document.documentElement.dataset.view='settings';h.observer.fn();h.paint();h.paint();assert.deepEqual(h.calls,['core','captions']);assert.equal(h.timers.size,0);});
test('a failed 3D module cannot starve other readers and late ready cannot double start',()=>{const h=harness();assert.equal(h.timers.size,1);h.timers.get(1)();h.ready();h.paint();h.paint();assert.deepEqual(h.calls,['core','captions']);assert.equal(h.listeners.size,0);});

test('initial hidden overview waits for visibility and two paints before starting readers once',()=>{
 const h=harness('home',true);assert.deepEqual(h.calls,[]);assert.equal(h.visibility.size,1);h.show();h.paint();assert.deepEqual(h.calls,[]);h.paint();assert.deepEqual(h.calls,['core','captions']);assert.equal(h.visibility.size,0);h.show();assert.equal(h.calls.length,2);
});
test('3D ready arriving while hidden cannot start background reads until visible',()=>{
 const h=harness();h.ready();h.paint();h.show(false);h.paint();assert.deepEqual(h.calls,[]);assert.equal(h.visibility.size,1);h.show();h.paint();h.paint();assert.deepEqual(h.calls,['core','captions']);
});
test('hidden periodic usage perception and analysis readers stop and visible restoration re-reads',()=>{
 const h=harness('home');h.startPolling();h.calls.length=0;h.show(false);h.intervals.get(15000)();h.intervals.get(60000)();assert.deepEqual(h.calls,[]);
 h.show();assert.deepEqual(h.calls,['devices-background','history','usage','perception','analysis']);h.calls.length=0;h.intervals.get(15000)();h.intervals.get(60000)();assert.deepEqual(h.calls,['devices-background','history','usage','perception','analysis']);
});
test('visibility restoration does not duplicate a still-pending initial 3D hydration',()=>{
 const h=harness('home3d',true);h.startPolling();h.show();assert.deepEqual(h.calls,[]);h.intervals.get(15000)();h.intervals.get(60000)();assert.deepEqual(h.calls,[]);h.ready();h.paint();h.paint();assert.deepEqual(h.calls,['core','captions']);
});
