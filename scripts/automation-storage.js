#!/usr/bin/env node
// Offline definition migration/rollback. Prints counts and revision only, never data.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {createAutomationDefinitionStore}=require('../lib/automation-definition-store');
function flags(args){
 const result={};
 for(let i=0;i<args.length;i++){
   const key=args[i];
   if(key==='--service-stopped'){result.stopped=true;continue;}
   if(!['--config','--data-dir','--expected-revision'].includes(key)||!args[i+1]||args[i+1].startsWith('--'))throw Error('INVALID_ARGUMENTS');
   if(result[key]!==undefined)throw Error('INVALID_ARGUMENTS');result[key]=args[++i];
 }
 return result;
}
function listening(host,port){return new Promise((resolve,reject)=>{
 const socket=net.connect({host,port}),finish=value=>{socket.destroy();resolve(value)};
 socket.setTimeout(500,()=>{socket.destroy();reject(Error('SERVICE_STATUS_UNKNOWN'))});
 socket.once('connect',()=>finish(true));socket.once('error',e=>{if(['ECONNREFUSED','EAFNOSUPPORT','ENETUNREACH','EADDRNOTAVAIL'].includes(e.code))finish(false);else{socket.destroy();reject(Error('SERVICE_STATUS_UNKNOWN'))}});
})}
async function main(args){
 const command=args[0],options=flags(args.slice(1));
 if(!['status','migrate','rollback','remigrate'].includes(command)||!options['--config']||!options['--data-dir'])throw Error('INVALID_ARGUMENTS');
 const configPath=path.resolve(options['--config']),dataDir=path.resolve(options['--data-dir']);
 if(command!=='status'){
   if(!options.stopped)throw Error('SERVICE_STOP_REQUIRED');
   const config=JSON.parse(fs.readFileSync(configPath,'utf8')),port=config.server?.port||8090;
   if(!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_SERVICE_PORT');
   const states=await Promise.all(['127.0.0.1','::1'].map(host=>listening(host,port)));
   if(states.some(Boolean))throw Error('SERVICE_STILL_RUNNING');
 }
 if(command==='status'&&!fs.existsSync(path.join(dataDir,'automation-store.sqlite'))){console.log(JSON.stringify({phase:'legacy',revision:0}));return;}
 const store=createAutomationDefinitionStore({dataDir,configPath});
 try{
   store.open({migrate:command==='migrate'});
   const revision=Number(options['--expected-revision']);
   const result=command==='rollback'?(store.summary().schemaVersion===2?store.rollbackAggregate(revision):store.rollback(revision)):command==='remigrate'?store.remigrate(revision):store.summary();
   console.log(JSON.stringify(result));
 }finally{store.close();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
 const code=error.code?.startsWith('AUTOMATION_')?error.code:/^[A-Z_]+$/.test(error.message)?error.message:'AUTOMATION_OPERATION_FAILED';
 console.error(code);process.exitCode=1;
});
module.exports={main};
