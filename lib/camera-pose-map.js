/* Rectilinear fixed-camera ray geometry. No IO, image inference, identity or authority. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('../home-layout-model'),require('./camera-floor-map'));
  else root.CameraPoseMap=factory(root.HomeLayout,root.CameraFloorMap);
})(typeof globalThis==='object'?globalThis:this,function(Layout,Floor){
  'use strict';
  const finite=Number.isFinite,EPS=1e-7,RAD=Math.PI/180;
  const fail=message=>{throw Object.assign(Error(message),{status:400,code:'invalid_camera_pose'});};
  const num=(value,min,max,label)=>{if(!finite(value)||value<min||value>max)fail(label+'无效');return value;};
  function scalarPose(input){
    if(!input||input.version!==1||typeof input.roomId!=='string'||!input.roomId)fail('摄像头安装姿态无效');
    if(input.imageModel&&input.imageModel!=='rectilinear')fail('鱼眼或非线性画面请使用地面对应点校准');
    const yaw=num(input.yaw,-360,360,'朝向');
    return {version:1,roomId:input.roomId,x:num(input.x,-500,500,'镜头X'),y:num(input.y,.5,6,'安装高度'),z:num(input.z,-500,500,'镜头Z'),yaw:((yaw+180)%360+360)%360-180,pitch:num(input.pitch,5,85,'向下俯角'),hfov:num(input.hfov,20,140,'水平视场角'),imageModel:'rectilinear'};
  }
  function allowedRooms(layout,camera){
    const refs=new Set([camera?.spaceId,...(camera?.spaceReferences||[]),...(camera?.coverageSpaceIds||[])].filter(value=>typeof value==='string'&&value));
    return (layout?.rooms||[]).filter(room=>refs.has(room.id)||refs.has(room.spaceId));
  }
  function fingerprint(layout,camera,pose,rooms){
    const openingStamp=rooms.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(room=>[room.id,(room.openings||[]).map(o=>[o.wall,o.type,o.offset,o.width,o.finish||null])]);
    // Source metadata itself stays inside the existing stable floor fingerprint.
    return JSON.stringify([Floor.geometrySignature(layout,camera,rooms.map(r=>r.id)),pose,openingStamp]);
  }
  function poseSignature(layout,camera,input){
    const pose=scalarPose(input),rooms=allowedRooms(layout,camera);
    if(!rooms.some(room=>room.id===pose.roomId))fail('摄像头安装空间不在已关联覆盖范围内');
    return fingerprint(layout,camera,pose,rooms);
  }
  function mountingInside(room,pose){
    const p=Layout.worldToLocal(room,pose);if(Layout.inside(p,room.points))return true;
    return room.points.some((a,i)=>{const b=room.points[(i+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,length=dx*dx+dz*dz;if(length<EPS)return false;const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/length));return Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz)<=.03;});
  }
  function validatePose(input,{layout,camera,sourceRevision}={}){
    if(!Layout||!Floor)fail('空间几何尚未加载');
    const pose=scalarPose(input);
    if(!camera?.id||input.cameraId!==undefined&&input.cameraId!==camera.id)fail('摄像头来源已变化');
    if(sourceRevision!==undefined&&input.sourceRevision!==undefined&&sourceRevision!==input.sourceRevision)fail('摄像头来源已变化');
    if(camera.fisheye===true||camera.imageModel==='fisheye'||camera.projection==='fisheye')fail('鱼眼画面请使用地面对应点校准');
    const rooms=allowedRooms(layout,camera),room=rooms.find(room=>room.id===pose.roomId);
    if(!room||!Array.isArray(room.points)||!mountingInside(room,pose))fail('镜头位置需在已关联的安装空间内');
    if(finite(room.height)&&pose.y>room.height)fail('镜头高度超过当前空间层高');
    return {...pose,cameraId:camera.id,roomIds:rooms.map(room=>room.id),sourceRevision:sourceRevision??input.sourceRevision??null,geometrySignature:fingerprint(layout,camera,pose,rooms)};
  }
  function viewRay(input,point,imageSize){
    try{
      const pose=scalarPose(input);
      if(!point||![point.x,point.y].every(finite)||point.x<0||point.x>1||point.y<0||point.y>1||!imageSize||!Number.isInteger(imageSize.width)||!Number.isInteger(imageSize.height)||imageSize.width<16||imageSize.height<16||imageSize.width>16384||imageSize.height>16384)return null;
      const yaw=pose.yaw*RAD,pitch=pose.pitch*RAD,s=Math.sin(yaw),c=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch),tan=Math.tan(pose.hfov*RAD/2);
      const horizontal=(2*point.x-1)*tan,vertical=(1-2*point.y)*tan/(imageSize.width/imageSize.height);
      // yaw0 points to world -Z; positive yaw turns toward +X; positive pitch looks down.
      const direction={x:s*cp+c*horizontal+s*sp*vertical,y:-sp+cp*vertical,z:-c*cp+s*horizontal-c*sp*vertical};
      const length=Math.hypot(direction.x,direction.y,direction.z);if(!finite(length)||length<EPS)return null;
      return {origin:{x:pose.x,y:pose.y,z:pose.z},direction:{x:direction.x/length,y:direction.y/length,z:direction.z/length}};
    }catch{return null;}
  }
  function crossing(start,end,a,b){
    const dx=end.x-start.x,dz=end.z-start.z,ex=b.x-a.x,ez=b.z-a.z,den=dx*ez-dz*ex,ax=a.x-start.x,az=a.z-start.z;
    if(Math.abs(den)<EPS){
      if(Math.abs(ax*dz-az*dx)>EPS)return null;
      const length=dx*dx+dz*dz;if(length<EPS)return null;
      const u=((a.x-start.x)*dx+(a.z-start.z)*dz)/length,v=((b.x-start.x)*dx+(b.z-start.z)*dz)/length;
      const low=Math.max(.00001,Math.min(u,v)),high=Math.min(.99999,Math.max(u,v));
      return high-low>.0001?{t:(low+high)/2,along:null}:null;
    }
    const t=(ax*ez-az*ex)/den,along=(ax*dz-az*dx)/den;
    return t>EPS&&t<1-EPS&&along>=-EPS&&along<=1+EPS?{t,along}:null;
  }
  function transparentOpening(room,wall,along,height,length){
    if(along===null)return false;
    return (room.openings||[]).some(opening=>{
      if(opening.wall!==wall||opening.finish==='concealed'||!['passage','window','glazing','sliding'].includes(opening.type)||!finite(opening.offset)||!finite(opening.width))return false;
      if(Math.abs(along-opening.offset)*length>Math.max(0,opening.width/2-.02))return false;
      const roomHeight=finite(room.height)?room.height:2.7,bottom=opening.type==='window'?.8:0,top=opening.type==='window'?Math.min(roomHeight,2.05):opening.type==='passage'?roomHeight:Math.max(0,roomHeight-.1);
      return height>=bottom+.01&&height<=top-.01;
    });
  }
  function visibleFloor(pose,target,layout){
    for(const room of layout.rooms||[]){
      if(!Array.isArray(room.points)||room.points.length<3)return false;
      const points=room.points.map(p=>Layout.localToWorld(room,p));
      for(let i=0;i<points.length;i++){
        const a=points[i],b=points[(i+1)%points.length],hit=crossing(pose,target,a,b);if(!hit)continue;
        // A wall-mounted lens may be represented a few millimetres outside the
        // floor boundary. Ignore only that initial mounting surface when the
        // ray immediately enters its explicitly selected installation room.
        const distance=Math.hypot(target.x-pose.x,target.z-pose.z),mountRoom=(layout.rooms||[]).find(r=>r.id===pose.roomId);
        if(mountRoom&&hit.t*distance<=.035){const after=Math.min(1,hit.t+.04/Math.max(distance,.04)),p={x:pose.x+(target.x-pose.x)*after,z:pose.z+(target.z-pose.z)*after};if(Layout.inside(Layout.worldToLocal(mountRoom,p),mountRoom.points))continue;}

        if(!transparentOpening(room,i,hit.along,pose.y*(1-hit.t),Math.hypot(b.x-a.x,b.z-a.z)))return false;
      }
    }
    return true;
  }
  function projectImagePoint(input,point,{layout,camera,imageSize}={}){
    try{
      const pose=validatePose(input,{layout,camera});
      if(input.geometrySignature!==undefined&&input.geometrySignature!==pose.geometrySignature)return null;
      const ray=viewRay(pose,point,imageSize);if(!ray||ray.direction.y>=-.05)return null;
      const distance=-pose.y/ray.direction.y;
      if(!finite(distance)||distance<=0||distance>30)return null;
      const floor={x:pose.x+ray.direction.x*distance,z:pose.z+ray.direction.z*distance};
      if(Math.hypot(floor.x-pose.x,floor.z-pose.z)>25)return null;
      const rooms=allowedRooms(layout,camera).filter(room=>Layout.inside(Layout.worldToLocal(room,floor),room.points));
      if(rooms.length!==1||!visibleFloor(pose,floor,layout))return null;
      return {...floor,roomId:rooms[0].id,accuracy:'estimated'};
    }catch{return null;}
  }
  // Conservative model-space certificate only. The caller must obtain aspect
  // from a source-bound calibration/view reference; no image or watcher is used.
  // Ignoring distance limits and occlusion makes this a superset of projected ground.
  function frustumCoverage(input,room,{aspect,marginMeters=.01}={}) {
    const unknown={valid:false,groundIntersectionArea:null,strictOutsideColumn:false,separatingPlane:null,marginMeters:null};
    try {
      const pose=scalarPose(input);
      if(!Layout||!finite(aspect)||aspect<=0||aspect>1024||!finite(marginMeters)||marginMeters<0||marginMeters>1||!finite(room?.height)||room.height<=0||room.height>10||!Array.isArray(room.points)||room.points.length<3||room.points.length>256||room.points.some(p=>!finite(p?.x)||!finite(p?.z)))return unknown;
      const points=room.points.map(p=>Layout.localToWorld(room,p));if(points.some(p=>!finite(p.x)||!finite(p.z)))return unknown;
      const yaw=pose.yaw*RAD,pitch=pose.pitch*RAD,s=Math.sin(yaw),c=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch),horizontal=Math.tan(pose.hfov*RAD/2),vertical=horizontal/aspect;
      const forward=(p,y=0)=>s*cp*(p.x-pose.x)-sp*(y-pose.y)-c*cp*(p.z-pose.z),right=p=>c*(p.x-pose.x)+s*(p.z-pose.z),up=(p,y=0)=>s*sp*(p.x-pose.x)+cp*(y-pose.y)-c*sp*(p.z-pose.z);
      const planes=[{name:'front',norm:1,value:forward},{name:'left',norm:Math.hypot(horizontal,1),value:(p,y)=>horizontal*forward(p,y)+right(p)},{name:'right',norm:Math.hypot(horizontal,1),value:(p,y)=>horizontal*forward(p,y)-right(p)},{name:'bottom',norm:Math.hypot(vertical,1),value:(p,y)=>vertical*forward(p,y)+up(p,y)},{name:'top',norm:Math.hypot(vertical,1),value:(p,y)=>vertical*forward(p,y)-up(p,y)}];
      let clipped=points;
      for(const plane of planes){const input=clipped;clipped=[];for(let i=0;i<input.length;i++){const a=input[i],b=input[(i+1)%input.length],fa=plane.value(a,0),fb=plane.value(b,0);if(fa>=0)clipped.push(a);if(fa*fb<0){const t=fa/(fa-fb);clipped.push({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t});}}}
      const area=Math.abs(clipped.reduce((sum,p,i)=>{const q=clipped[(i+1)%clipped.length];return sum+p.x*q.z-q.x*p.z;},0))/2;
      // Zero floor area alone is insufficient: a person's head may still enter
      // the image. Require one strict separating plane for the entire room prism.
      const separator=planes.map(p=>({name:p.name,margin:-Math.max(...points.flatMap(point=>[p.value(point,0),p.value(point,room.height)]))/p.norm})).find(p=>p.margin>marginMeters+1e-7);
      return {valid:true,groundIntersectionArea:area,strictOutsideColumn:Boolean(separator),separatingPlane:separator?.name||null,marginMeters:separator?.margin??null};
    }catch{return unknown;}
  }
  function projectDetection(pose,bbox,options={}){
    if(!Array.isArray(bbox)||bbox.length!==4||!bbox.every(finite))return null;
    const [x,y,w,h]=bbox;if(x<0||y<0||w<=0||h<=0||x+w>1.000001||y+h>=.995)return null;
    return projectImagePoint(pose,{x:x+w/2,y:y+h},options);
  }
  return {validatePose,poseSignature,viewRay,visibleFloor,projectImagePoint,projectDetection,frustumCoverage};
});
