/* Deterministic camera-image to floor geometry. No IO, inference, identity or authority. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('../home-layout-model'));
  else root.CameraFloorMap=factory(root.HomeLayout);
})(typeof globalThis==='object'?globalThis:this,function(Layout){
  'use strict';
  const fail=message=>{throw Object.assign(Error(message),{status:400,code:'invalid_camera_calibration'});};
  const finite=Number.isFinite;
  function stable(value){
    if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
    if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
    return JSON.stringify(value??null);
  }
  function hash(value){let h=14695981039346656037n;for(const ch of stable(value)){h^=BigInt(ch.charCodeAt(0));h=BigInt.asUintN(64,h*1099511628211n);}return h.toString(16).padStart(16,'0');}
  function selectedRooms(layout,roomIds){
    if(!Array.isArray(roomIds)||!roomIds.length||roomIds.length>12||roomIds.some(id=>typeof id!=='string')||new Set(roomIds).size!==roomIds.length)fail('请选择有效的摄像头覆盖空间');
    return roomIds.map(id=>{const room=layout?.rooms?.find(r=>r.id===id);if(!room||!Array.isArray(room.points)||room.points.length<3)fail('覆盖空间已变化，请重新标定');return room;});
  }
  function sourceIdentity(camera){
    if(!camera||typeof camera.id!=='string'||!camera.id)fail('摄像头来源无效');
    return {id:camera.id,source:camera.source||'rtsp',haEntityId:camera.haEntityId||null,
      calibrationSourceKey:camera.calibrationSourceKey||camera.sourceKey||null,
      spaceId:camera.spaceId||null,spaceReferences:[...(camera.spaceReferences||[])].sort(),
      pose:camera.pose||null,view:camera.view||null,crop:camera.crop||null,
      rotation:camera.rotation??null,mirrored:camera.mirrored??null};
  }
  function geometrySignature(layout,camera,roomIds){
    const rooms=selectedRooms(layout,roomIds).map(r=>({id:r.id,spaceId:r.spaceId??null,x:r.x||0,z:r.z||0,rotation:r.rotation||0,height:r.height??null,points:r.points.map(p=>({x:p.x,z:p.z}))})).sort((a,b)=>a.id.localeCompare(b.id));
    return hash({camera:sourceIdentity(camera),rooms});
  }
  function imageSize(value){
    if(!value||!Number.isInteger(value.width)||!Number.isInteger(value.height)||value.width<16||value.height<16||value.width>16384||value.height>16384)fail('画面尺寸无效，请获取新画面后重试');
    return {width:value.width,height:value.height};
  }
  function cross(a,b,c){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);}
  function hull(points){
    const p=points.map(v=>({x:v.x,y:v.y})).sort((a,b)=>a.x-b.x||a.y-b.y),low=[],high=[];
    for(const v of p){while(low.length>1&&cross(low[low.length-2],low[low.length-1],v)<=1e-10)low.pop();low.push(v);}
    for(const v of p.slice().reverse()){while(high.length>1&&cross(high[high.length-2],high[high.length-1],v)<=1e-10)high.pop();high.push(v);}
    return low.slice(0,-1).concat(high.slice(0,-1));
  }
  function area(points){return Math.abs(points.reduce((s,p,i)=>{const q=points[(i+1)%points.length];return s+p.x*q.y-p.y*q.x;},0)/2);}
  function inHull(point,points){return points.length>=3&&points.every((p,i)=>cross(p,points[(i+1)%points.length],point)>=-1e-8);}
  function solve(a,b){
    const n=b.length,m=a.map((row,i)=>[...row,b[i]]);
    for(let col=0;col<n;col++){
      let pivot=col;for(let r=col+1;r<n;r++)if(Math.abs(m[r][col])>Math.abs(m[pivot][col]))pivot=r;
      if(Math.abs(m[pivot][col])<1e-10)fail('对应点接近共线，请选择更分散的地面点');
      [m[col],m[pivot]]=[m[pivot],m[col]];const divisor=m[col][col];for(let c=col;c<=n;c++)m[col][c]/=divisor;
      for(let r=0;r<n;r++){if(r===col)continue;const scale=m[r][col];for(let c=col;c<=n;c++)m[r][c]-=scale*m[col][c];}
    }
    return m.map(row=>row[n]);
  }
  function map(h,p){const d=h[6]*p.x+h[7]*p.y+h[8];if(!finite(d)||Math.abs(d)<1e-7)return null;const x=(h[0]*p.x+h[1]*p.y+h[2])/d,z=(h[3]*p.x+h[4]*p.y+h[5])/d;return finite(x)&&finite(z)&&Math.abs(x)<=500&&Math.abs(z)<=500?{x,z}:null;}
  function homography(points){
    const rows=[],values=[];
    // Normalize floor coordinates to avoid losing precision in translated layouts.
    const cx=points.reduce((n,p)=>n+p.floor.x,0)/points.length,cz=points.reduce((n,p)=>n+p.floor.z,0)/points.length;
    const scale=Math.max(.1,...points.map(p=>Math.hypot(p.floor.x-cx,p.floor.z-cz)));
    for(const p of points){const {x:u,y:v}=p.image,x=(p.floor.x-cx)/scale,z=(p.floor.z-cz)/scale;rows.push([u,v,1,0,0,0,-x*u,-x*v],[0,0,0,u,v,1,-z*u,-z*v]);values.push(x,z);}
    const a=Array.from({length:8},()=>Array(8).fill(0)),b=Array(8).fill(0);
    for(let k=0;k<rows.length;k++)for(let i=0;i<8;i++){b[i]+=rows[k][i]*values[k];for(let j=0;j<8;j++)a[i][j]+=rows[k][i]*rows[k][j];}
    const h=solve(a,b);h.push(1);
    return [scale*h[0]+cx*h[6],scale*h[1]+cx*h[7],scale*h[2]+cx,scale*h[3]+cz*h[6],scale*h[4]+cz*h[7],scale*h[5]+cz,h[6],h[7],1];
  }
  function validateCalibration(input,{layout,camera,sourceRevision}={}){
    if(!Layout)fail('空间几何尚未加载');
    if(!input||typeof input!=='object')fail('标定数据无效');
    if(sourceRevision!==undefined&&input.sourceRevision!==sourceRevision)fail('摄像头来源已变化，请重新读取画面');
    if(input.cameraId!==undefined&&input.cameraId!==camera?.id)fail('摄像头已变化，请重新标定');
    const size=imageSize(input.imageSize),rooms=selectedRooms(layout,input.roomIds);
    if(!Array.isArray(input.points)||input.points.length<4||input.points.length>16)fail('请选择4至16组地面对应点');
    const points=input.points.map(p=>{
      if(!p?.image||!p?.floor||![p.image.x,p.image.y,p.floor.x,p.floor.z].every(finite)||p.image.x<0||p.image.x>1||p.image.y<0||p.image.y>1||Math.abs(p.floor.x)>500||Math.abs(p.floor.z)>500)fail('对应点坐标无效');
      const floor={x:p.floor.x,z:p.floor.z};
      if(!rooms.some(r=>contains(r,floor)))fail('地面对应点不在所选空间内');
      return {image:{x:p.image.x,y:p.image.y},floor};
    });
    for(let i=0;i<points.length;i++)for(let j=0;j<i;j++)if(Math.hypot(points[i].image.x-points[j].image.x,points[i].image.y-points[j].image.y)<1e-4||Math.hypot(points[i].floor.x-points[j].floor.x,points[i].floor.z-points[j].floor.z)<.005)fail('对应点重复，请选择分散的不同点');
    const imageHull=hull(points.map(p=>p.image)),floorHull=hull(points.map(p=>({x:p.floor.x,y:p.floor.z})));
    if(area(imageHull)<.025||area(floorHull)<.1)fail('对应点覆盖范围太小，请选择分散的地面点');
    const h=homography(points),errors=points.map(p=>{const mapped=map(h,p.image);return mapped?Math.hypot(mapped.x-p.floor.x,mapped.z-p.floor.z):Infinity;});
    const rms=Math.sqrt(errors.reduce((sum,x)=>sum+x*x,0)/errors.length);
    if(!finite(rms)||rms>.12||Math.max(...errors)>.3)fail('对应点误差过大，请核对地面位置');
    // A horizon crossing the calibrated polygon makes interpolation unsafe.
    const denominators=imageHull.map(p=>h[6]*p.x+h[7]*p.y+1);
    if(denominators.some(d=>Math.abs(d)<1e-5)||Math.min(...denominators)<0&&Math.max(...denominators)>0)fail('视角无法可靠映射，请调整对应点');
    return {version:1,cameraId:camera.id,sourceRevision:sourceRevision??input.sourceRevision??null,geometrySignature:geometrySignature(layout,camera,input.roomIds),imageSize:size,roomIds:rooms.map(r=>r.id),points,homography:h,imageHull,errorEstimate:rms};
  }
  function contains(room,point){
    const p=Layout.worldToLocal(room,point);
    if(Layout.inside(p,room.points))return true;
    // Edges are valid calibration anchors; overlap remains ambiguous in projection.
    return room.points.some((a,i)=>{const b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,len=dx*dx+dz*dz;if(!len)return false;const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/len));return Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz)<1e-6;});
  }
  function projectDetection(calibration,bbox,{layout,camera,imageSize:currentSize}={}){
    try{
      if(!calibration||calibration.cameraId!==camera?.id||calibration.geometrySignature!==geometrySignature(layout,camera,calibration.roomIds))return null;
      const size=imageSize(calibration.imageSize);if(currentSize){const current=imageSize(currentSize);if(Math.abs((current.width/current.height)/(size.width/size.height)-1)>.01)return null;}
      if(!Array.isArray(bbox)||bbox.length!==4||!bbox.every(finite))return null;
      const [x,y,w,h]=bbox;if(x<0||y<0||w<=0||h<=0||x+w>1.000001||y+h>=.995)return null;
      const foot={x:x+w/2,y:y+h};
      const polygon=Array.isArray(calibration.imageHull)?calibration.imageHull:hull(calibration.points.map(p=>p.image));
      if(!inHull(foot,polygon)||!Array.isArray(calibration.homography)||calibration.homography.length!==9||!calibration.homography.every(finite))return null;
      const point=map(calibration.homography,foot);if(!point)return null;
      const rooms=selectedRooms(layout,calibration.roomIds).filter(room=>contains(room,point));if(rooms.length!==1)return null;
      return {x:point.x,z:point.z,roomId:rooms[0].id,accuracy:'estimated'};
    }catch{return null;}
  }
  return {validateCalibration,projectDetection,geometrySignature};
});
