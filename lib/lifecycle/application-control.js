// Explicit lifecycle owner. Draining background work precedes closing stores.
function createApplicationControl({server,stopResources,closeStores,getIngest,spawn,execPath,entry,cwd,env,
  events=process,exit=code=>process.exit(code),setTimer=setTimeout}) {
 let stopping=false,finished=false;
 const finish=()=>{if(finished)return;finished=true;try{closeStores();}finally{exit(0);}};
 async function stop(restart=false) {
  if(stopping)return;
  stopping=true;
  const ingest=getIngest();
  // stopResources first aborts and awaits model work. No new model callback may
  // persist evidence, usage or budget state after the connections are closed.
  await stopResources();
  if(restart){
   const replacement=spawn('/bin/sh',['-c','sleep 3; exec "$1" "$2"','nova-restart',execPath,entry],{cwd,detached:true,stdio:'ignore',env});
   replacement.unref();
   try{server.close(finish);}catch{finish();}
   setTimer(finish,2300).unref?.();
  }else{
   server.close();
   if(!ingest||ingest.exitCode!==null)finish();
   else{ingest.once('exit',finish);setTimer(finish,2200).unref?.();}
  }
 }
 function start(){for(const signal of ['SIGTERM','SIGINT'])events.once(signal,()=>{void stop().catch(()=>{finish();});});}
 return {start,restart:()=>stop(true).catch(()=>{finish();})};
}
module.exports={createApplicationControl};
