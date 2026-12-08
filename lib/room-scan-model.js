const {validateScanCaptureProfile}=require('./scan-capture-profile');
const MAX_SCAN_BYTES = 25 * 1024 * 1024;
const fail = message => { throw Object.assign(Error(message), {status:400}); };
const integer = (value, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const components = {5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const dimensions = {SCALAR:1,VEC2:2,VEC3:3,VEC4:4};

/** Conservative self-contained, static triangle GLB profile. No network or IO. */
function validateRoomScan(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_SCAN_BYTES) throw Object.assign(Error('扫描模型不能超过 25MB'), {status:413});
  if (bytes.length < 28 || bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length) fail('请选择有效的 GLB 2.0 扫描模型');
  const chunks = []; let offset = 12;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) fail('模型文件不完整');
    const length = bytes.readUInt32LE(offset), type = bytes.readUInt32LE(offset + 4); offset += 8;
    if (length % 4 || offset + length > bytes.length) fail('模型数据范围无效');
    chunks.push({type, data:bytes.subarray(offset, offset + length)}); offset += length;
  }
  if (chunks.length !== 2 || chunks[0].type !== 0x4e4f534a || chunks[1].type !== 0x004e4942 || chunks[0].data.length > 2 * 1024 * 1024) fail('请导入包含内嵌几何与材质的单文件 GLB');
  let gltf;
  try { gltf = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(chunks[0].data)); } catch { fail('模型描述无法读取'); }
  if (!gltf || typeof gltf !== 'object' || Array.isArray(gltf) || gltf.asset?.version !== '2.0' || gltf.asset.minVersion && gltf.asset.minVersion !== '2.0') fail('模型版本不支持');
  let properties = 0;
  function inspect(value, depth = 0, where = []) {
    if (depth > 40 || ++properties > 100000) fail('模型描述过于复杂');
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'uri') fail('模型必须自带材质和几何，不能引用外部文件');
      if (key === 'extensions') {
        if (!child || typeof child !== 'object' || Array.isArray(child)) fail('模型扩展格式无效');
        for (const [name, payload] of Object.entries(child)) {
          if (name !== 'KHR_materials_unlit' || where.length !== 2 || where[0] !== 'materials' ||
              !payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length)
            fail('暂不支持压缩或扩展模型，请导出标准 GLB');
        }
      }
      inspect(child, depth + 1, [...where, key]);
    }
  }
  inspect(gltf);
  for (const name of ['extensionsRequired','extensionsUsed']) if (gltf[name] !== undefined &&
    (!Array.isArray(gltf[name]) || gltf[name].length > 1 || gltf[name].some(extension=>extension !== 'KHR_materials_unlit')))
    fail('请导出标准静态 GLB，仅支持无光照材质扩展');
  for (const name of ['animations','skins']) if (gltf[name] !== undefined && (!Array.isArray(gltf[name]) || gltf[name].length)) fail('请导出不含动画、骨骼的静态 GLB');
  const list = (name, limit) => {
    const value = gltf[name] ?? [];
    if (!Array.isArray(value) || value.length > limit || value.some(item=>!item||typeof item!=='object'||Array.isArray(item))) fail('模型资源数量过多或格式无效');
    return value;
  };
  const buffers = list('buffers',1), views = list('bufferViews',4096), accessors = list('accessors',4096), images = list('images',32), textures = list('textures',64), materials = list('materials',256), meshes = list('meshes',512), nodes = list('nodes',2000), scenes = list('scenes',1), samplers = list('samplers',64);
  const binary = chunks[1].data;
  if (buffers.length !== 1 || !integer(buffers[0]?.byteLength, binary.length) || binary.length - buffers[0].byteLength > 3) fail('模型内嵌数据无效');
  const reference = (array, index) => { if (!integer(index, array.length - 1) || !array[index]) fail('模型引用的数据不存在'); return array[index]; };
  for (const view of views) {
    if (view?.buffer !== 0 || !integer(view.byteOffset ?? 0) || !integer(view.byteLength) || (view.byteOffset ?? 0) + view.byteLength > buffers[0].byteLength) fail('模型数据视图越界');
    if (view.byteStride !== undefined && (!integer(view.byteStride,252) || view.byteStride < 4 || view.byteStride % 4)) fail('模型步长无效');
  }
  const actualBounds = new Map();
  let totalComponents = 0;
  for (const a of accessors) {
    const size = components[a?.componentType], width = dimensions[a?.type], view = reference(views,a?.bufferView);
    if (!Object.hasOwn(components,a.componentType) || !Object.hasOwn(dimensions,a.type) || !size || !width || !integer(a.count,1000000) || a.count === 0 || a.sparse || !integer(a.byteOffset ?? 0)) fail('模型顶点格式不支持');
    const stride = view.byteStride ?? size * width, start = a.byteOffset ?? 0;
    if (start % size || (view.byteOffset ?? 0) % size || stride < size * width || start + (a.count - 1) * stride + size * width > view.byteLength) fail('模型顶点数据越界');
    totalComponents += a.count * width;
    if (totalComponents > 8000000) fail('模型顶点数据过多，请简化后导入');
    for (const bound of ['min','max']) if (a[bound] !== undefined && (!Array.isArray(a[bound]) || a[bound].length !== width || !a[bound].every(v=>typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000000))) fail('模型坐标范围无效');
    if (a.componentType === 5126) {
      const min=Array(width).fill(Infinity),max=Array(width).fill(-Infinity);
      for (let i=0;i<a.count;i++) for(let j=0;j<width;j++) {
        const value = binary.readFloatLE((view.byteOffset ?? 0) + start + i * stride + j * size);
        if (!Number.isFinite(value) || Math.abs(value) > 1000000) fail('模型含无效或过大的坐标');
        min[j]=Math.min(min[j],value);max[j]=Math.max(max[j],value);
      }
      actualBounds.set(a,{min,max});
    }
  }
  let pixels = 0;
  for (const image of images) {
    const view = reference(views,image?.bufferView), data = binary.subarray(view.byteOffset ?? 0,(view.byteOffset ?? 0) + view.byteLength);
    let width, height;
    if (image.mimeType === 'image/png' && data.length >= 33 && data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && data.toString('ascii',12,16) === 'IHDR') {
      width = data.readUInt32BE(16); height = data.readUInt32BE(20);
    } else if (image.mimeType === 'image/jpeg' && data[0] === 255 && data[1] === 216) {
      let p = 2;
      while (p + 4 <= data.length) {
        if (data[p++] !== 255) break;
        while (data[p] === 255) p++;
        const marker = data[p++];
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
        if (p + 2 > data.length) break;
        const length = data.readUInt16BE(p);
        if (length < 2 || p + length > data.length) break;
        if ([0xc0,0xc1,0xc2].includes(marker) && length >= 8) { height=data.readUInt16BE(p+3);width=data.readUInt16BE(p+5);break; }
        p += length;
      }
    }
    if (!integer(width,4096) || !integer(height,4096) || !width || !height) fail('贴图需为有效的 PNG/JPEG，边长不超过 4096');
    pixels += width * height;
    if (pixels > 32000000) fail('模型贴图过大，请降低分辨率后导入');
  }
  for (const sampler of samplers) for(const [key,allowed] of [['magFilter',[9728,9729]],['minFilter',[9728,9729,9984,9985,9986,9987]],['wrapS',[33071,33648,10497]],['wrapT',[33071,33648,10497]]])if(sampler[key]!==undefined&&!allowed.includes(sampler[key]))fail('模型纹理采样设置无效');
  for (const texture of textures) { reference(images,texture?.source); if (texture.sampler !== undefined) reference(samplers,texture.sampler); }
  for (const material of materials) {
    const pbr=material.pbrMetallicRoughness;
    if(pbr!==undefined&&(!pbr||typeof pbr!=='object'||Array.isArray(pbr)))fail('模型材质无效');
    for(const [value,length] of [[pbr?.baseColorFactor,4],[material.emissiveFactor,3]])if(value!==undefined&&(!Array.isArray(value)||value.length!==length||!value.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1)))fail('模型材质颜色无效');
    for(const value of [pbr?.metallicFactor,pbr?.roughnessFactor,material.alphaCutoff])if(value!==undefined&&(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1))fail('模型材质参数无效');
    if(material.alphaMode!==undefined&&!['OPAQUE','MASK','BLEND'].includes(material.alphaMode)||material.doubleSided!==undefined&&typeof material.doubleSided!=='boolean')fail('模型材质模式无效');
    for (const slot of [material?.pbrMetallicRoughness?.baseColorTexture,material?.pbrMetallicRoughness?.metallicRoughnessTexture,material?.normalTexture,material?.occlusionTexture,material?.emissiveTexture]) if (slot) {
      if(typeof slot!=='object'||Array.isArray(slot))fail('模型材质纹理无效');
      reference(textures,slot.index);if(slot.texCoord!==undefined&&![0,1].includes(slot.texCoord))fail('模型纹理坐标无效');
      for(const key of ['scale','strength'])if(slot[key]!==undefined&&(typeof slot[key]!=='number'||!Number.isFinite(slot[key])||Math.abs(slot[key])>1000))fail('模型纹理参数无效');
    }
  }
  let vertices = 0, triangles = 0, primitives = 0;
  const meshCosts = meshes.map(mesh => {
    if (!Array.isArray(mesh?.primitives) || !mesh.primitives.length || mesh.primitives.length > 128) fail('模型缺少可显示的网格');
    let verts=0, tris=0, draws=0;const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? 4) !== 4 || primitive.targets?.length) fail('请导出静态三角形网格');
      const position = reference(accessors,primitive.attributes?.POSITION);
      if (position.type !== 'VEC3' || position.componentType !== 5126) fail('模型位置必须为三维浮点坐标');
      const actual=actualBounds.get(position);
      for(const key of ['min','max'])for(let j=0;j<3;j++){
        if(position[key]&&Math.abs(position[key][j]-actual[key][j])>1e-5*Math.max(1,Math.abs(actual[key][j])))fail('模型边界与真实顶点不符');
        bounds[key][j]=key==='min'?Math.min(bounds[key][j],actual[key][j]):Math.max(bounds[key][j],actual[key][j]);
      }
      for (const [key, id] of Object.entries(primitive.attributes)) {
        if (!['POSITION','NORMAL','TANGENT','TEXCOORD_0','TEXCOORD_1','COLOR_0'].includes(key)) fail('模型包含暂不支持的顶点属性');
        const a = reference(accessors,id);
        if (a.count !== position.count) fail('模型顶点属性数量不一致');
        if ((key === 'NORMAL' && (a.type !== 'VEC3' || a.componentType !== 5126)) || (key === 'TANGENT' && (a.type !== 'VEC4' || a.componentType !== 5126)) || (key.startsWith('TEXCOORD_') && a.type !== 'VEC2') || (key === 'COLOR_0' && !['VEC3','VEC4'].includes(a.type))) fail('模型顶点属性格式不匹配');
      }
      let count = position.count;
      if (primitive.indices !== undefined) {
        const indices=reference(accessors,primitive.indices), view=reference(views,indices.bufferView);
        if (indices.type !== 'SCALAR' || ![5121,5123,5125].includes(indices.componentType) || indices.normalized || view.byteStride) fail('模型索引无效');
        const size=components[indices.componentType], start=(view.byteOffset ?? 0)+(indices.byteOffset ?? 0);
        for(let i=0;i<indices.count;i++) if (binary.readUIntLE(start+i*size,size)>=position.count) fail('模型索引越界');
        count=indices.count;
      }
      if (count % 3) fail('模型三角形数据不完整');
      if (primitive.material !== undefined) reference(materials,primitive.material);
      verts += position.count; tris += count / 3; draws++;
    }
    return {verts,tris,draws,bounds};
  });
  if (!meshes.length || !nodes.length || !scenes.length) fail('模型没有可显示的房间场景');
  const capture=validateScanCaptureProfile(gltf);
  if (gltf.cameras!==undefined && (!Array.isArray(gltf.cameras) || gltf.cameras.length && !capture)) fail('仅支持带有效拍摄视角的照片重建相机');
  if (gltf.extras?.homesenseCapture && !capture) fail('照片重建的拍摄资料无效');
  const parents = new Map();
  for (const [index,node] of nodes.entries()) {
    if (!node || typeof node !== 'object' || node.skin !== undefined || (node.camera !== undefined && (!capture || node.camera !== 0))) fail('模型节点无效或包含不支持的相机');
    for(const [key,length] of [['matrix',16],['translation',3],['rotation',4],['scale',3]]) if (node[key] !== undefined && (!Array.isArray(node[key]) || node[key].length!==length || !node[key].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1000000))) fail('模型变换无效');
    if (node.matrix && (node.translation || node.rotation || node.scale)) fail('模型变换不能同时使用矩阵与分量');
    if(node.matrix&&[3,7,11,15].some((index,j)=>Math.abs(node.matrix[index]-(j===3?1:0))>1e-8))fail('模型矩阵不是有效的仿射变换');
    if(node.rotation&&Math.abs(Math.hypot(...node.rotation)-1)>1e-4)fail('模型旋转无效');
    if (node.mesh !== undefined) {
      const cost=reference(meshCosts,node.mesh);vertices+=cost.verts;triangles+=cost.tris;primitives+=cost.draws;
    }
    if (node.children !== undefined && (!Array.isArray(node.children) || node.children.length > 2000)) fail('模型节点关系无效');
    for(const child of node.children || []) { reference(nodes,child);if(parents.has(child)||child===index)fail('模型节点重复或循环');parents.set(child,index); }
  }
  for(let i=0;i<nodes.length;i++) { let current=i,depth=0; while(parents.has(current)) { current=parents.get(current);if(++depth>64)fail('模型层级循环或过深'); } }
  if (vertices > 1000000 || triangles > 1000000 || primitives > 1024 || !triangles) fail('模型过于复杂，请简化至百万顶点以内');
  for(const scene of scenes) {
    if(!Array.isArray(scene?.nodes) || scene.nodes.length>2000 || new Set(scene.nodes).size!==scene.nodes.length)fail('模型场景节点无效');
    for(const id of scene.nodes) {reference(nodes,id);if(parents.has(id))fail('模型场景根节点无效');}
  }
  const scene=reference(scenes,gltf.scene ?? 0);
  if(!scene.nodes.length)fail('模型当前场景为空');
  const visible=[...scene.nodes];let visibleMeshes=0;
  while(visible.length){const node=nodes[visible.pop()];if(node.mesh!==undefined)visibleMeshes++;visible.push(...(node.children||[]));}
  if(!visibleMeshes)fail('模型当前场景没有可显示的网格');
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  const multiply=(a,b)=>Array.from({length:16},(_,i)=>{const row=i%4,column=Math.floor(i/4);return a[row]*b[column*4]+a[4+row]*b[column*4+1]+a[8+row]*b[column*4+2]+a[12+row]*b[column*4+3];});
  const local=node=>{
    if(node.matrix)return node.matrix;
    const [x,y,z,w]=node.rotation||[0,0,0,1],[sx,sy,sz]=node.scale||[1,1,1],[tx,ty,tz]=node.translation||[0,0,0];
    return [(1-2*(y*y+z*z))*sx,2*(x*y+z*w)*sx,2*(x*z-y*w)*sx,0,
      2*(x*y-z*w)*sy,(1-2*(x*x+z*z))*sy,2*(y*z+x*w)*sy,0,
      2*(x*z+y*w)*sz,2*(y*z-x*w)*sz,(1-2*(x*x+y*y))*sz,0,tx,ty,tz,1];
  };
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],pending=scene.nodes.map(id=>[id,identity]);
  while(pending.length){
    const [id,parent]=pending.pop(),node=nodes[id],world=multiply(parent,local(node));
    if(world.some(value=>!Number.isFinite(value)||Math.abs(value)>1e12))fail('模型层级变换过大');
    if(node.mesh!==undefined){
      const box=meshCosts[node.mesh].bounds;
      for(let corner=0;corner<8;corner++){
        const point=[0,1,2].map(j=>(corner&(1<<j)?box.max:box.min)[j]);
        for(let j=0;j<3;j++){const value=world[j]*point[0]+world[j+4]*point[1]+world[j+8]*point[2]+world[j+12];if(!Number.isFinite(value))fail('模型世界坐标无效');min[j]=Math.min(min[j],value);max[j]=Math.max(max[j],value);}
      }
    }
    for(const child of node.children||[])pending.push([child,world]);
  }
  const spans=max.map((value,j)=>value-min[j]);
  if(Math.max(...spans)>10000||Math.hypot(...spans)<0.000001)fail('模型尺寸无效，请检查导出单位或简化模型');
  return {format:'glb',bytes:bytes.length,vertices,triangles,meshes:meshes.length,images:images.length};
}
module.exports = {validateRoomScan,MAX_SCAN_BYTES};
