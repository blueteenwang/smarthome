/* Visible-page transport only. Construction is inert; no timers, polling or device actions. */
(function(root,factory){const api=factory();root.HomeLiveFacts=api;if(typeof module==='object'&&module.exports)module.exports=api;})(typeof globalThis==='object'?globalThis:this,function(){
 function createHomeLiveFacts({createSource,readState,applyFacts,reconcile}){
  if([createSource,readState,applyFacts,reconcile].some(fn=>typeof fn!=='function'))throw Error('实时家庭状态参数无效');
  let disposed=false,source=null,binding=null,generation=0,blocked=null,reconciled=null,accepted=null;
  const eligible=s=>s?.visible===true&&['home','spaces'].includes(s.view)&&typeof s.sourceRevision==='string'&&s.sourceRevision.length>0;
  const key=s=>JSON.stringify([s.sourceEpoch,s.sourceRevision]);
  function stop(){generation++;const previous=source;source=null;binding=null;try{previous?.close();}catch{}}
  function current(token,identity,instance){if(disposed||token!==generation||source!==instance)return null;const s=readState();return eligible(s)&&key(s)===identity?s:null;}
  function sync(){
   if(disposed)return;
   const state=readState();if(!eligible(state)){stop();return;}
   const identity=key(state);if(source&&binding===identity)return;stop();if(blocked===identity)return;
   const token=generation;let instance;
   try{instance=createSource('/api/home3d/events');if(!instance)throw Error('stream unavailable');}catch{blocked=identity;return;}
   source=instance;binding=identity;let sequence=0;
   instance.onopen=()=>{if(current(token,identity,instance))sequence=0;};
   instance.onmessage=event=>{
    const s=current(token,identity,instance);if(!s)return;
    if(typeof event.data!=='string'||event.data.length>262144)return;
    let value;try{value=JSON.parse(event.data);}catch{return;}
    if(value?.type!=='facts')return;
    if(typeof value.sourceRevision!=='string'||!value.sourceRevision)return;
    if(value.sourceRevision!==s.sourceRevision){
     if(reconciled!==identity){reconciled=identity;Promise.resolve().then(()=>current(token,identity,instance)&&reconcile()).catch(()=>{}).finally(()=>{if(!disposed&&token===generation)sync();});}
     return;
    }
    if(!Number.isSafeInteger(value.householdRevision)||value.householdRevision<0||typeof value.sourceReady!=='boolean'||!Array.isArray(value.spaces)||value.spaces.length>512)return;
    const sequenced=Object.hasOwn(value,'factsSequence');
    if(sequenced&&(!Number.isSafeInteger(value.factsSequence)||value.factsSequence<=0||value.factsSequence<=sequence)||!sequenced&&sequence>0)return;
    if(sequenced)sequence=value.factsSequence;
    const known=Number.isFinite(s.householdRevision)?s.householdRevision:null,cursor=accepted?.identity===identity?accepted:null;
    const floor=known===null?cursor?.revision??null:Math.max(known,cursor?.revision??known);
    const readiness=known===floor&&typeof s.sourceReady==='boolean'?s.sourceReady:cursor?.readiness;
    if(floor!==null&&(value.householdRevision<floor||!sequenced&&value.householdRevision===floor&&readiness===value.sourceReady))return;
    // Explicit unavailable authority cannot carry positive observations, even if
    // an older server accidentally left them in the envelope.
    const facts=value.sourceReady?value:{...value,spaces:value.spaces.map(space=>({...space,occupancy:'unknown',occupancyEvidence:null,environment:null}))};
    const signature=JSON.stringify(facts.spaces);
    if(cursor?.revision===value.householdRevision&&cursor.readiness===value.sourceReady&&cursor.signature===signature)return;
    try{applyFacts(facts);accepted={identity,revision:value.householdRevision,readiness:value.sourceReady,signature};}catch{}
   };
   instance.onerror=()=>{if(!current(token,identity,instance))return;if(instance.readyState===2){blocked=identity;stop();}};
  }
  return {sync,stop,dispose(){if(disposed)return;disposed=true;stop();}};
 }
 return {createHomeLiveFacts};
});
