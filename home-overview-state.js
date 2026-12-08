/* View-batch selection only. Evidence is never refreshed, inferred, or mutated here. */
(function(root,factory){const policy=factory();root.HomeOverviewState=policy;if(typeof module==='object'&&module.exports)module.exports=policy;})(typeof globalThis==='object'?globalThis:this,function(){
 function select(current,incoming){
  if(!incoming||!Array.isArray(incoming.spaces))return current;
  if(current&&Number.isFinite(current.epoch)&&Number.isFinite(incoming.epoch)&&incoming.epoch<current.epoch)return current;
  if(!current||current.epoch!==incoming.epoch)return incoming;
  const source=typeof incoming.sourceRevision==='string'&&incoming.sourceRevision?incoming.sourceRevision:null;
  const prior=typeof current.sourceRevision==='string'&&current.sourceRevision?current.sourceRevision:null;
  if(prior&&!source)return current;
  if(source&&source!==prior){
   if(Number.isFinite(current.requestSequence)&&Number.isFinite(incoming.requestSequence)&&incoming.requestSequence<current.requestSequence)return current;
   return incoming;
  }
  if(current.kind==='catalog'&&incoming.kind==='pulse')return current;
  if(Number.isFinite(current.revision)&&Number.isFinite(incoming.revision)){
   if(incoming.revision<current.revision)return current;
   if(incoming.revision===current.revision&&Number.isFinite(current.requestSequence)&&Number.isFinite(incoming.requestSequence)&&incoming.requestSequence<current.requestSequence)return current;
  }else if(Number.isFinite(incoming.startedAt)&&Number.isFinite(current.batchAt)&&incoming.startedAt<current.batchAt)return current;
  return incoming;
 }
 function spaceFor(spaces,room){
  const byId=spaces.filter(space=>space.id===room.id);if(byId.length===1)return byId[0];if(byId.length>1)return null;
  const byName=spaces.filter(space=>space.name===room.name);return byName.length===1?byName[0]:null;
 }
 function time(value){
  if(typeof value==='number')return Number.isFinite(value)&&value>0?value:null;
  if(typeof value!=='string'||!value)return null;
  const parsed=Date.parse(value);return Number.isFinite(parsed)&&parsed>0?parsed:null;
 }
 function validMetric(item,now){
  if(!item||typeof item.value!=='number'||!Number.isFinite(item.value))return false;
  const at=time(item.receivedAt)??time(item.observedAt)??time(item.updatedAt),expiry=time(item.expiresAt);
  return Number.isFinite(now)&&at!==null&&at<=now&&now-at<=60000&&
   (expiry===null||expiry>now)&&!item.conflicts?.length&&item.decision?.status!=='conflict';
 }
 function formatted(value,unit){return `${Math.round(value*10)/10}${unit}`;}
 function metricValue(item,now=Date.now()){
  return validMetric(item,now)?formatted(item.value,typeof item.unit==='string'?item.unit:''):null;
 }
 function environmentSummary(spaces,now=Date.now()){
  const result={temperature:null,humidity:null,illuminance:null};
  const units={temperature:{'°C':'°C','℃':'°C',C:'°C','°F':'°F','℉':'°F',F:'°F'},humidity:{'%':'%'},illuminance:{lx:'lx',lux:'lx'}};
  for(const metric of Object.keys(result)){
   const values=(Array.isArray(spaces)?spaces:[]).map(space=>space?.environment?.[metric]).filter(item=>validMetric(item,now));
   if(!values.length)continue;
   // A room contributes its selected fact once. Never average incompatible or
   // missing units, convert measurements, or inspect backup sensor candidates.
   const groups=values.map(item=>Object.hasOwn(units[metric],item.unit)?units[metric][item.unit]:null);
   if(groups.some(unit=>unit===null||unit!==groups[0]))continue;
   const value=metric==='illuminance'?Math.max(...values.map(item=>item.value)):
    values.reduce((sum,item)=>sum+item.value/values.length,0);
   if(Number.isFinite(value))result[metric]=formatted(value,groups[0]);
  }
  return result;
 }
 return {select,spaceFor,metricValue,environmentSummary};
});
