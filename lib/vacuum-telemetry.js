/** Bounded structured location only. Never forwards maps, URLs, credentials or arbitrary attributes. */
function vacuumTelemetry(entity){
 if(!entity?.entity_id?.startsWith('vacuum.'))return {};
 const source=entity.attributes||{},out={},number=n=>Number.isFinite(n)&&Math.abs(n)<=1e9;
 const stamp=v=>{const at=typeof v==='number'?v:typeof v==='string'&&v.length<=64?Date.parse(v):NaN;return Number.isFinite(at)&&at>1e11&&at<=Date.now()+300000?new Date(at).toISOString():null;};
 for(const key of ['position','robot_position','robot_location','current_position']){
  const p=source[key];if(!p||typeof p!=='object'||Array.isArray(p)||!number(p.x)||!number(p.y)&&!number(p.z))continue;
  const clean={x:p.x,...(number(p.y)?{y:p.y}:{}),...(number(p.z)?{z:p.z}:{})};
  for(const k of ['updated_at','timestamp']){const at=stamp(p[k]);if(at)clean[k]=at;}
  out[key]=clean;
 }
 for(const key of ['map_id','current_map_id'])if(typeof source[key]==='string'&&/^[a-zA-Z0-9_.:-]{1,80}$/.test(source[key])||Number.isSafeInteger(source[key])&&Math.abs(source[key])<=1e9)out[key]=source[key];
 for(const key of ['map_bounds']){const b=source[key];if(b&&['minX','minY','maxX','maxY'].every(k=>number(b[k]))&&b.maxX>b.minX&&b.maxY>b.minY)out[key]=Object.fromEntries(['minX','minY','maxX','maxY'].map(k=>[k,b[k]]));}
 const positionAt=stamp(source.position_updated_at);if(positionAt)out.position_updated_at=positionAt;
 return out;
}
module.exports={vacuumTelemetry};
