// Observe only facts already returned by the authenticated manual route.
// Telemetry must never add state reads or replay commands.
function createProductAnalyticsObserver({service,readSource}) {
  function source() {
    try {
      const value=readSource();
      return typeof value?.url==='string'&&value.url.trim()&&typeof value?.token==='string'&&value.token.trim()
        ?JSON.stringify([value.url,value.token]):null;
    } catch { return null; }
  }
  function quietly(operation) {try {const pending=operation();pending?.catch?.(()=>{});}catch { /* Non-critical observation. */ }}
  function status(value) {
    const current=source();if(!current)return;
    quietly(()=>service.observeHaConnection({source:current,ok:value?.authenticated===true}));
  }
  function capture() {return source();}
  function manual({source:captured,servicePath,input,result,existingVerified=false}) {
    if(!captured||captured!==source())return false;
    // A successful response from the existing HA call proves connectivity.
    quietly(()=>service.observeHaConnection({source:captured,ok:true}));
    const match=/^(light|switch|fan)\/(turn_on|turn_off)$/.exec(servicePath||'');
    if(!match||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>key!=='entity_id'))return false;
    const entity=Array.isArray(input.entity_id)&&input.entity_id.length===1?input.entity_id[0]:input.entity_id;
    if(typeof entity!=='string'||!new RegExp('^'+match[1]+'\\.[a-z0-9_]+$').test(entity))return false;
    const expected=match[2]==='turn_on'?'on':'off';
    if(existingVerified!==true&&(!Array.isArray(result)||!result.some(row=>row?.entity_id===entity&&row.state===expected)))return false;
    quietly(()=>service.observeConfirmedManual({source:captured,confirmed:true,origin:'user'}));return true;
  }
  return {capture,status,manual};
}
module.exports={createProductAnalyticsObserver};
