const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {writeJsonAtomic} = require('../atomic-json');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TTL = 24 * 3600000, LEASE = 60000;
// No IO or background work on import/construction. The composition root owns load().
function createProductAnalyticsService({dataDir, enabled=()=>true, metadata={},firstRunKind='unknown',now=Date.now,write=writeJsonAtomic}={}) {
  const file=path.join(dataDir,'product-analytics-state.json');
  const safeMetadata={
    appVersion:/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]{1,48})?$/.test(metadata.appVersion||'')?metadata.appVersion:'0.0.0',
    environment:['production','development','test','demo'].includes(metadata.environment)?metadata.environment:'development',
    releaseChannel:['stable','beta','dev','test'].includes(metadata.releaseChannel)?metadata.releaseChannel:'dev',
  };
  let state=null,failed=false,proof=null;
  const leases=new Map();
  const active=()=>{try{if(!enabled()){leases.clear();proof=null;if(state?.records.length){state.records=[];persist();}return false;}return Boolean(!failed&&state);}catch{return false;}};
  const fresh=()=>({format:1,installId:randomUUID(),firstRunKind:['fresh','upgrade','unknown'].includes(firstRunKind)?firstRunKind:'unknown',lastSeenDay:null,activationAt:null,records:[]});
  const day=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
  function persist(){try{write(file,state);return true;}catch{failed=true;leases.clear();proof=null;return false;}}
  function prune(){const time=now();state.records=state.records.filter(r=>time-r.occurredAt<TTL&&r.occurredAt<=time+60000);for(const [id,l] of leases)if(l.until<=time||!state.records.some(r=>r.id===id))leases.delete(id);}
  function load(){
    if(!enabled())return false;
    try{
      let stat;try{stat=fs.lstatSync(file);}catch(error){if(error.code!=='ENOENT')throw error;}
      if(stat){
        if(!stat.isFile()||stat.isSymbolicLink()||stat.size>2*1024*1024)throw Error('state');
        const value=JSON.parse(fs.readFileSync(file,'utf8'));
        if(value.format!==1||!UUID.test(value.installId)||!['fresh','upgrade','unknown'].includes(value.firstRunKind)||!Array.isArray(value.records)||value.records.length>1000)throw Error('state');
        state={format:1,installId:value.installId,firstRunKind:value.firstRunKind,lastSeenDay:typeof value.lastSeenDay==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value.lastSeenDay)?value.lastSeenDay:null,activationAt:Number.isSafeInteger(value.activationAt)?value.activationAt:null,records:[]};
        for(const r of value.records){if(UUID.test(r.id)&&['install_seen','activation'].includes(r.name)&&Number.isSafeInteger(r.occurredAt)&&['pending','handed_off'].includes(r.status))state.records.push({id:r.id,name:r.name,occurredAt:r.occurredAt,status:r.status});}
        prune();return true;
      }
      state=fresh();return persist();
    }catch{failed=true;state=null;return false;}
  }
  function context(){return active()?{enabled:true,installId:state.installId,...safeMetadata,serverTime:now(),firstRunKind:state.firstRunKind}:{enabled:false,...safeMetadata,serverTime:now()};}
  function enqueue(name,time){
    prune();if(state.records.length>=1000)state.records.shift();
    state.records.push({id:randomUUID(),name,occurredAt:time,status:'pending'});
  }
  function claim(sessionKey){
    if(!active()||typeof sessionKey!=='string'||!sessionKey)return [];
    prune();const date=day(now());if(state.lastSeenDay!==date){state.lastSeenDay=date;enqueue('install_seen',now());if(!persist())return [];}
    return state.records.filter(r=>r.status==='pending'&&!leases.has(r.id)).slice(0,20).map(r=>{
      const leaseId=randomUUID();leases.set(r.id,{leaseId,sessionKey,until:now()+LEASE});
      return{leaseId,event:{name:r.name,params:{schema_version:2,event_id:r.id,install_id:state.installId,occurred_ms:r.occurredAt,origin:r.name==='activation'?'user':'system',...(r.name==='install_seen'?{first_run_kind:state.firstRunKind}:{activation_kind:'verified_device'})}}};
    });
  }
  function ack({sessionKey,leaseId,eventId}={}){
    if(!active())return false;const lease=leases.get(eventId),record=state.records.find(r=>r.id===eventId);
    if(!lease||lease.until<=now()||lease.sessionKey!==sessionKey||lease.leaseId!==leaseId||!record)return false;
    record.status='handed_off';leases.delete(eventId);return persist();
  }
  function observeHaConnection({source,ok}={}){if(!active())return false;proof=ok===true&&typeof source==='string'&&source?{source,at:now()}:null;return Boolean(proof);}
  function observeConfirmedManual({source,confirmed,origin}={}){
    if(!active()||origin!=='user'||confirmed!==true||!proof||source!==proof.source||now()-proof.at>600000||now()<proof.at||state.activationAt!==null)return false;
    state.activationAt=now();enqueue('activation',state.activationAt);return persist();
  }
  function reset(){if(!active())return false;state=fresh();state.firstRunKind='unknown';proof=null;leases.clear();return persist();}
  function clearPending(){leases.clear();proof=null;if(state){state.records=[];persist();}}
  return{load,context,claim,ack,observeHaConnection,observeConfirmedManual,reset,clearPending};
}
module.exports={createProductAnalyticsService};
