const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('default embedded memory needs no connection, persists approved preferences and isolates members',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'embedded-memory-test-')),previous=process.env.HOMESENSE_DATA_DIR;process.env.HOMESENSE_DATA_DIR=dir;
 const {personalMemory}=require('../lib/personal-memory'),{memoryConnection}=require('../lib/memory-connection');
 t.after(()=>{require('../lib/embedded-memory').embeddedMemory().store.close();if(previous===undefined)delete process.env.HOMESENSE_DATA_DIR;else process.env.HOMESENSE_DATA_DIR=previous;fs.rmSync(dir,{recursive:true,force:true})});
 assert.equal((await memoryConnection({})).mode,'embedded');
 const user={role:'member',memberId:'member-test'},other={role:'member',memberId:'other-test'};
 const proposed=await personalMemory({user,action:'propose',input:{spaceId:'space-test',scene:'evening-lighting',attribute:'brightness',value:40}});assert.equal(proposed.code,200);
 const candidateId=proposed.data.result.id;
 assert.equal((await personalMemory({user:other,action:'approve',input:{candidateId}})).code,404);
 assert.equal((await personalMemory({user,action:'approve',input:{candidateId}})).code,200);
 const list=await personalMemory({user,action:'list'});assert.equal(list.data.memories[0].value,40);assert.equal(list.data.memories[0].kind,'preference');
 assert.equal((await personalMemory({user:other,action:'list'})).data.memories.length,0);
 assert.ok(fs.existsSync(path.join(dir,'personal-memory.sqlite')));
});
