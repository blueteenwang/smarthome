// Read-only endpoint semantics from HA's entity/device registry. These facts
// neither add service capabilities nor authorize a target or a physical action.
// Xiaomi's MIoT specs for these exact models define 0=upper / 100=lower.
const AIRER_MODELS=new Set(['hyd.airer.gen2','mrbond.airer.m33a']);
function coverSemanticsFor(entityId,client){
 if(typeof entityId!=='string'||!entityId.startsWith('cover.'))return null;
 const registry=client?.registry;
 if(!Array.isArray(registry?.entities)||!Array.isArray(registry?.devices))return null;
 const entities=registry.entities.filter(e=>e?.entity_id===entityId),entry=entities.length===1?entities[0]:null;
 if(!entry||entry.disabled_by||entry.platform!=='xiaomi_home'||!entry.device_id)return null;
 const devices=registry.devices.filter(d=>d?.id===entry.device_id),device=devices.length===1?devices[0]:null;
 if(!device||!AIRER_MODELS.has(device.model))return null;
 const trusted=client.registryPending!==true&&client.status?.authenticated===true;
 return {kind:'airer',openPosition:trusted?0:null,closePosition:trusted?100:null,openDirection:'up',closeDirection:'down',positionDirection:trusted?'down':null,source:trusted?'ha-registry-miot-spec':'registry-pending'};
}
function projectCoverEntity(entity,client){
 if(!entity||typeof entity.entity_id!=='string'||!entity.entity_id.startsWith('cover.'))return entity;
 return {...entity,coverSemantics:coverSemanticsFor(entity.entity_id,client)};
}
module.exports={coverSemanticsFor,projectCoverEntity};
