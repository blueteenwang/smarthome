const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('theme preferences and object appearance schema coexist in the actual browser script order',()=>{
 const dataset={},storage=new Map(),context=vm.createContext({document:{documentElement:{dataset}},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},matchMedia:()=>({matches:false,addEventListener(){}}),addEventListener(){},console});
 vm.runInContext('globalThis.window=globalThis;',context);
 for(const file of ['appearance.js','home-appearance-model.js','home-layout-model.js'])vm.runInContext(fs.readFileSync(file,'utf8'),context,{filename:file});
 assert.equal(vm.runInContext('typeof HomeAppearance.apply',context),'function');assert.equal(vm.runInContext('HomeLayout.Appearance===HomeObjectAppearance',context),true);
 vm.runInContext("HomeAppearance.apply('arctic');",context);assert.equal(dataset.theme,'arctic');assert.equal(vm.runInContext("HomeLayout.Appearance.catalog('furniture').filter(row=>row.id==='table').length",context),1);
});
