// Portable private layout backups. No filesystem, network, or device actions.
export const LAYOUT_TRANSFER_FORMAT='homesense-home3d-v1';
export const LAYOUT_TRANSFER_MAX_BYTES=12*1024*1024;
const IMAGE_MAX_BYTES=8*1024*1024;
const unsafeKeys=new Set(['__proto__','prototype','constructor']);
const warnings=hasFloorplan=>[
  '此文件包含户型、家具与设备位置及关联标识，请按家庭私有备份保管。',
  (hasFloorplan?'包含户型底图；':'此备份不含户型底图；')+'不包含实景照片、摄像头定位校准、HA连接凭据、设备实时状态、自动化或家庭记忆。',
  '迁移到不同HA时，原设备与空间关联可能失效，需要重新关联。',
];
function jsonText(value){
  if(typeof value!=='string')throw Error('请读取 JSON 布局文件');
  if(value.length>LAYOUT_TRANSFER_MAX_BYTES || new TextEncoder().encode(value).length>LAYOUT_TRANSFER_MAX_BYTES)throw Error('布局文件需小于 12 MB');
  return value;
}
function safeParse(text){
  let value;
  try{value=JSON.parse(jsonText(text),(key,item)=>{if(unsafeKeys.has(key))throw Error('UNSAFE_LAYOUT_KEY');return item;});}
  catch(error){if(error.message==='UNSAFE_LAYOUT_KEY')throw Error('布局文件含有不支持的字段');if(error instanceof SyntaxError)throw Error('布局文件格式无效');throw error;}
  const stack=[[value,0]];let visited=0;
  while(stack.length){const [item,depth]=stack.pop();if(++visited>300000 || depth>100)throw Error('布局文件层级或内容过多');if(typeof item==='number'&&!Number.isFinite(item))throw Error('布局文件含有无效数值');if(item&&typeof item==='object')for(const child of Object.values(item))stack.push([child,depth+1]);}
  return value;
}
function validateImage(image){
  if(typeof image!=='string'||!/^data:image\/png;base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image))throw Error('布局缺少有效 PNG 底图');
  const encoded=image.slice('data:image/png;base64,'.length),size=encoded.length/4*3-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0);
  if(size<24||size>IMAGE_MAX_BYTES)throw Error('户型底图需为有效 PNG 且不超过 8 MB');
  const header=atob(encoded.slice(0,32)),signature=[137,80,78,71,13,10,26,10];
  if(signature.some((byte,i)=>header.charCodeAt(i)!==byte)||header.slice(12,16)!=='IHDR')throw Error('布局底图不是有效 PNG');
  const uint32=i=>((header.charCodeAt(i)*16777216)+(header.charCodeAt(i+1)<<16)+(header.charCodeAt(i+2)<<8)+header.charCodeAt(i+3));
  const width=uint32(16),height=uint32(20);
  if(width<1||height<1||width>4096||height>4096||width*height>12000000)throw Error('户型图尺寸超出限制');
  return image;
}
export function layoutTransferSummary(layout){
  const rooms=layout?.rooms||[];
  return {rooms:rooms.length,devices:(layout?.devices||[]).length,furniture:rooms.reduce((count,room)=>count+(room.decor?.items||[]).length,0),hasFloorplan:Boolean(layout?.plan)};
}
function validateEnvelope(data,validate){
  if(!data||Array.isArray(data)||data.format!==LAYOUT_TRANSFER_FORMAT)throw Error('不是受支持的 HomeSense 布局文件');
  if(typeof validate!=='function')throw Error('布局校验器不可用，请刷新后重试');
  const layout=validate(data.layout);
  // Validate the entire envelope before the caller uploads or changes anything.
  const image=layout.plan?validateImage(data.image):null;
  if(!layout.plan&&data.image!==undefined&&data.image!==null)throw Error('布局不含底图配置，但文件包含多余底图');
  return {layout,image,summary:layoutTransferSummary(layout),warnings:warnings(Boolean(layout.plan))};
}
export function parseLayoutTransfer(text,{validate}={}){
  return validateEnvelope(safeParse(text),validate);
}
export function createLayoutTransfer(layout,{validate,image=null}={}){
  // JSON round-trip isolates a validator which normalizes/mutates its input.
  const prepared=parseLayoutTransfer(JSON.stringify({format:LAYOUT_TRANSFER_FORMAT,layout,...(image!==null?{image}:{})}),{validate});
  const envelope={format:LAYOUT_TRANSFER_FORMAT,layout:prepared.layout,...(prepared.image?{image:prepared.image}:{}),metadata:{scope:'private-layout-backup',summary:prepared.summary,included:['layout','binding-references',...(prepared.image?['floorplan-image']:[])],excluded:['camera-position-calibration','room-photos','ha-credentials','live-device-state','automations','household-memory']}};
  // Metadata must not push a nearly full backup above its own import limit.
  jsonText(JSON.stringify(envelope,null,2));
  return envelope;
}
