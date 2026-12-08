const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { writeJsonAtomic } = require('../atomic-json');

function normalizePhoto(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32 || bytes.length > 8 * 1024 * 1024)
    return Promise.reject(Error('每张照片需为有效图片且不超过 8MB'));
  if (!(bytes[0] === 255 && bytes[1] === 216) &&
      !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
      !(bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'))
    return Promise.reject(Error('请选择 JPEG、PNG 或 WebP 照片'));
  return new Promise((resolve,reject)=>{
    const chunks=[];let size=0,done=false;
    const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-max_pixels','40000000','-err_detect','explode','-i','pipe:0','-frames:v','1','-vf','scale=1600:1600:force_original_aspect_ratio=decrease','-q:v','3','-f','image2pipe','-vcodec','mjpeg','pipe:1'],{stdio:['pipe','pipe','ignore']});
    const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);if(error){child.kill('SIGKILL');reject(Error('照片无法读取，请换一张有效图片'))}else resolve(Buffer.concat(chunks))};
    const timer=setTimeout(()=>finish(true),15000);
    child.on('error',()=>finish(true));child.stdin.on('error',()=>{});
    child.stdout.on('data',b=>{size+=b.length;if(size>3*1024*1024)finish(true);else chunks.push(b)});
    child.on('close',code=>finish(code!==0||size<32));child.stdin.end(bytes);
  });
}
function createRoomPhotos({dataDir,store,normalize=normalizePhoto}) {
  const dir=path.join(dataDir,'home3d-data','room-photos'),index=path.join(dir,'index.json');
  let writing=false;
  function rows(){return fs.existsSync(index)?JSON.parse(fs.readFileSync(index,'utf8')):[]}
  function room(id){if(!store.get().rooms.some(r=>r.id===id))throw Error('空间不存在，请重新载入布局')}
  function persist(next){fs.mkdirSync(dir,{recursive:true,mode:0o700});writeJsonAtomic(index,next)}
  function list(roomId){room(roomId);return rows().filter(p=>p.roomId===roomId&&!p.removed).map(({id,createdAt})=>({id,createdAt,url:'/api/home3d/photos/'+id}))}
  async function upload(roomId,bytes,{assertAuthorized=()=>{}}={}){
    assertAuthorized();room(roomId);if(writing)throw Object.assign(Error('照片正在保存，请稍后重试'),{status:409});writing=true;
    try{if(list(roomId).length>=12)throw Error('每个空间最多保留 12 张照片');assertAuthorized();const image=await normalize(bytes);assertAuthorized();room(roomId);
      const id=randomUUID();assertAuthorized();fs.mkdirSync(dir,{recursive:true,mode:0o700});fs.writeFileSync(path.join(dir,id+'.jpg'),image,{mode:0o600,flag:'wx'});
      try{assertAuthorized();persist([...rows(),{id,roomId,createdAt:Date.now()}])}catch(error){fs.unlinkSync(path.join(dir,id+'.jpg'));throw error}return list(roomId);
    }finally{writing=false}
  }
  function image(id){if(!/^[a-f0-9-]{36}$/.test(id)||!rows().some(p=>p.id===id&&!p.removed))throw Object.assign(Error('照片不存在'),{status:404});return fs.readFileSync(path.join(dir,id+'.jpg'))}
  function remove(roomId,id){room(roomId);const next=rows();const item=next.find(p=>p.id===id&&p.roomId===roomId&&!p.removed);if(!item)throw Error('照片不存在');item.removed=true;persist(next);return list(roomId)}
  function restore(roomId,id){room(roomId);if(list(roomId).length>=12)throw Error('每个空间最多保留 12 张照片');const next=rows();const item=next.find(p=>p.id===id&&p.roomId===roomId&&p.removed);if(!item)throw Error('无法撤销移除');delete item.removed;persist(next);return list(roomId)}
  return {list,upload,image,remove,restore};
}
module.exports={createRoomPhotos,normalizePhoto};
