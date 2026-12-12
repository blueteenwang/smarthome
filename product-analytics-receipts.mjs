import {safeId,sanitizeProductEvent,safeRuntimeContext} from './product-analytics-schema.mjs';
export function createAnalyticsReceipts({request,send,context,onInvalidSession=()=>{},now=Date.now}){
 let busy=false,last=-Infinity,generation=0;
 const invalidate=()=>{generation++;};
 async function flush(){
  const state=context();if(busy||!safeId(state.installId)||now()-last<60000)return false;
  busy=true;last=now();const current=generation;
  try{
   const response=await request('/api/product-analytics/receipts/claim',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)});
   if(!response.ok){if(response.status===401||response.status===403)onInvalidSession();return false;}const data=await response.json();if(current!==generation||context().installId!==state.installId)return false;
   for(const row of Array.isArray(data?.receipts)?data.receipts.slice(0,20):[]){
    if(current!==generation||!safeId(row?.leaseId))break;
    const event=row.event,p=event?.params;if(!['install_seen','activation'].includes(event?.name)||!p||p.install_id!==state.installId||!safeId(p.event_id))continue;
    const clean=sanitizeProductEvent(event.name,p);if(!clean)continue;
    const occurred=Number.isSafeInteger(p.occurred_ms)&&p.occurred_ms>0&&p.occurred_ms<=now()+300000?p.occurred_ms:0;
    const sent=send(event.name,{...clean,...safeRuntimeContext(state),install_id:p.install_id,event_id:p.event_id,occurred_ms:occurred,origin:event.name==='activation'?'user':'system'});
    if(!sent)break;
    // This acknowledges delivery to gtag, never claims Google accepted the event.
    const ack=await request('/api/product-analytics/receipts/ack',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({leaseId:row.leaseId,eventId:p.event_id}),signal:AbortSignal.timeout(5000)}).catch(()=>null);
    if(ack?.status===401||ack?.status===403){onInvalidSession();return false;}
   }
   return true;
  }catch{return false;}finally{busy=false;}
 }
 return {flush,invalidate};
}
