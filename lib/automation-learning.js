const {createHash}=require('node:crypto');
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const fail=(message,status=409)=>Object.assign(Error(message),{status,statusCode:status});
// Samples must be joined to original verified manual runs by the injected reader.
function candidates(samples,scope,at){
 const groups=new Map(),conflictedRuns=new Set();
 const ordered=samples.slice(0,2000).filter(s=>s.sourceKey===scope.sourceKey&&s.modelRevision===scope.modelRevision&&s.manual===true&&s.origin==='manual'&&s.verified===true&&Number.isSafeInteger(s.at)).sort((a,b)=>a.at-b.at);
 for(let i=0;i<ordered.length;i++)for(let j=i+1;j<ordered.length&&ordered[j].at-ordered[i].at<30*60000;j++){const a=ordered[i],b=ordered[j];if(a.entityId===b.entityId&&a.spaceId===b.spaceId&&a.service!==b.service){conflictedRuns.add(a.runId);conflictedRuns.add(b.runId);}}
 for(const s of samples.slice(0,2000)){
  if(conflictedRuns.has(s.runId)||s.sourceKey!==scope.sourceKey||s.modelRevision!==scope.modelRevision||s.conflict===true||s.conflicted===true||s.origin!=='manual'||s.manual!==true||s.verified!==true||!s.runId||!scope.spaceIds.includes(s.spaceId)||s.domain!=='light'||!s.params||Object.keys(s.params).length!==0||!['turn_on','turn_off'].includes(s.service)||!/^light\.[a-z0-9_]+$/.test(s.entityId)||!Number.isSafeInteger(s.at)||s.at>at||at-s.at>30*86400000)continue;
  if(s.occupancy!==(s.service==='turn_on'?'occupied':'vacant')||!Number.isFinite(s.contextAt)||s.contextAt>s.at||s.at-s.contextAt>30000||!Number.isFinite(s.confidence)||s.confidence<.7||s.confidence>1)continue;
  if(s.service==='turn_on'&&(!Number.isFinite(s.illuminance)||s.illuminance>=80||s.illuminance<0))continue;
  const key=JSON.stringify([s.spaceId,s.entityId,s.service]);if(!groups.has(key))groups.set(key,new Map());groups.get(key).set(s.runId,s);
 }
 const out=[];
 for(const [key,map]of groups){const sorted=[...map.values()].sort((a,b)=>a.at-b.at),rows=[];for(const sample of sorted)if(!rows.length||sample.at-rows[rows.length-1].at>=30*60000)rows.push(sample);if(rows.length<3||new Set(rows.map(s=>Math.floor((s.at+28800000)/86400000))).size<2)continue;
  const [space,entityId,service]=JSON.parse(key),conditions=[{kind:'occupancy',space,operator:'eq',value:service==='turn_on'?'occupied':'vacant'}];
  if(service==='turn_on')conditions.push({kind:'environment',space,metric:'illuminance',operator:'lt',value:80});
  const draft={name:service==='turn_on'?'学习建议：有人时补光':'学习建议：无人时关灯',scope:{spaceIds:[space],memberIds:[]},policy:{type:'structured',config:{schemaVersion:1,logic:'all',durationSec:service==='turn_off'?120:0,confidenceThreshold:.7,conditions}},actions:[{entityId,domain:'light',service,params:{}}],constraints:{cooldownSec:300,reserved:false}};
  out.push({id:hash([scope.sourceKey,scope.modelRevision,key]).slice(0,32),draft,evidence:rows.map(s=>s.runId).sort(),count:rows.length,firstAt:Math.min(...rows.map(s=>s.at)),lastAt:Math.max(...rows.map(s=>s.at))});
 }return out.slice(0,40);
}
module.exports={candidates,hash,fail};
