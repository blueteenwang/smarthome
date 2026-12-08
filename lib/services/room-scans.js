const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {writeJsonAtomic}=require('../atomic-json');
const {validateRoomScan,MAX_SCAN_BYTES}=require('../room-scan-model');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DIGEST=/^[a-f0-9]{64}$/;
const hash=value=>createHash('sha256').update(value).digest('hex');
const problem=(message,status=503)=>Object.assign(Error(message),{status});
/** Private immutable scan files; only the index switches on a successful import. */
function createRoomScans({dataDir,store,write=writeJsonAtomic}) {
  const dir=path.join(dataDir,'home3d-data','room-scans'),index=path.join(dir,'index.json');
  let writing=false;
  function scope(id){
    const layout=store.get(),room=layout.rooms.find(r=>r.id===id);
    if(!room)throw problem('空间已变化，请重新选择房间',404);
    return hash(JSON.stringify([id,room.spaceId??null,layout.plan?.imageId??null]));
  }
  function stat(item){try{return fs.lstatSync(item);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
  function safe(){
    for(const item of [dataDir,path.dirname(dir),dir]){
      const value=stat(item);if(value&&(value.isSymbolicLink()||!value.isDirectory()))throw problem('扫描模型存储位置异常，请保留文件并检查');
    }
    const value=stat(index);if(value&&(value.isSymbolicLink()||!value.isFile()||value.size>8*1024*1024))throw problem('扫描模型记录异常，请保留文件并检查');
  }
  function rows(){
    safe();if(!stat(index))return [];
    let value;try{value=JSON.parse(fs.readFileSync(index,'utf8'));}catch{throw problem('扫描模型记录暂时无法读取，请保留文件并重试');}
    if(!Array.isArray(value)||value.length>10000||value.some(row=>!row||typeof row.roomId!=='string'||!row.roomId||!UUID.test(row.id)||!Number.isFinite(row.createdAt)||!Number.isSafeInteger(row.bytes)||row.bytes<28||row.bytes>MAX_SCAN_BYTES||!UUID.test(row.requestId)||!DIGEST.test(row.digest)||row.scope!==undefined&&!DIGEST.test(row.scope)||row.retired!==undefined&&typeof row.retired!=='boolean'))throw problem('扫描模型记录损坏，未覆盖原内容');
    const active=value.filter(row=>!row.retired);
    if(new Set(active.map(row=>row.roomId)).size!==active.length||new Set(value.map(row=>row.id)).size!==value.length||new Set(value.map(row=>row.requestId)).size!==value.length)throw problem('扫描模型记录存在冲突，未覆盖原内容');
    return value;
  }
  function get(roomId){
    const currentScope=scope(roomId),asset=rows().find(row=>row.roomId===roomId&&!row.retired);
    if(!asset)return {asset:null};
    if(asset.scope!==currentScope)return {asset:null,stale:true};
    return {asset:{id:asset.id,url:'/api/home3d/scans/'+asset.id+'.glb',createdAt:asset.createdAt,requestId:asset.requestId,format:'glb',bytes:asset.bytes,vertices:asset.vertices,triangles:asset.triangles,meshes:asset.meshes,images:asset.images}};
  }
  async function upload(roomId,bytes,{assertAuthorized=()=>{},expectedAssetId,requestId}={}){
    assertAuthorized();const startScope=scope(roomId);
    if(writing)throw problem('模型正在保存，请稍后重试',409);writing=true;
    let file,committed=false;
    try{
      if(!UUID.test(requestId||'')||!(expectedAssetId==='none'||UUID.test(expectedAssetId||'')))throw problem('请重新读取模型后确认导入',400);
      const summary=validateRoomScan(bytes),previous=rows(),digest=hash(bytes);
      assertAuthorized();if(scope(roomId)!==startScope)throw problem('空间来源已变化，请重新读取后导入',409);
      const receipt=previous.find(item=>item.requestId===requestId),current=previous.find(item=>item.roomId===roomId&&!item.retired&&item.scope===startScope);
      if(receipt){
        if(receipt.roomId!==roomId||receipt.digest!==digest||receipt.retired||receipt.scope!==startScope)throw problem('此导入请求已用于其他内容或模型已更新，请重新核对',409);
        return get(roomId);
      }
      if((current?.id||'none')!==expectedAssetId)throw problem('模型已被其他操作更新，请重新读取后确认',409);
      if(previous.length>=10000)throw problem('扫描模型历史已达上限，请备份后整理',409);
      const id=randomUUID(),row={roomId,id,requestId,digest,scope:startScope,createdAt:Date.now(),...summary};
      fs.mkdirSync(dir,{recursive:true,mode:0o700});safe();file=path.join(dir,id+'.glb');fs.writeFileSync(file,bytes,{mode:0o600,flag:'wx'});
      assertAuthorized();if(scope(roomId)!==startScope)throw problem('空间来源已变化，请重新读取后导入',409);
      safe();write(index,[...previous.map(item=>item.roomId===roomId?{...item,retired:true}:item),row]);committed=true;return get(roomId);
    }finally{writing=false;if(file&&!committed)try{fs.unlinkSync(file);}catch{}}
  }
  function getImage(id){
    if(!UUID.test(id))throw problem('扫描模型不存在',404);
    const row=rows().find(row=>row.id===id&&!row.retired);
    if(!row||row.scope!==scope(row.roomId))throw problem('扫描模型来源已变化，请重新载入',404);
    const file=path.join(dir,id+'.glb'),info=stat(file);
    if(!info||info.isSymbolicLink()||!info.isFile()||info.size!==row.bytes)throw problem('扫描模型暂时不可用，请保留文件并检查');
    const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{const bytes=fs.readFileSync(fd);if(bytes.length!==row.bytes||hash(bytes)!==row.digest)throw problem('扫描模型内容已变化，请保留文件并检查');return bytes;}
    finally{fs.closeSync(fd);}
  }
  return {get,upload,getImage};
}
module.exports={createRoomScans};
