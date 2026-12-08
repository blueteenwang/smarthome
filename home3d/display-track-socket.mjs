// Generic decorative track socket. The small display is illustrative, not HA data.
export const DISPLAY_TRACK_SOCKET=Object.freeze({width:.90,height:.08,depth:.035,front:'+Z',socketCount:5});
export function createDisplayTrackSocket(T){
 const root=new T.Group();root.name='display_track_socket';root.userData.trackSocket={socketCount:5,display:'illustrative',liveEnergy:false,front:'+Z'};
 const metal=new T.MeshStandardMaterial({color:'#272a2e',roughness:.38,metalness:.65}),rim=new T.MeshStandardMaterial({color:'#44484c',roughness:.3,metalness:.6}),black=new T.MeshStandardMaterial({color:'#101315',roughness:.54}),screen=new T.MeshStandardMaterial({color:'#253740',roughness:.3}),digits=new T.MeshStandardMaterial({color:'#b4c9ce',roughness:.6});
 metal.name='track_socket_metal';metal.userData.furnitureFinish=true;metal.userData.furnitureMetalFinish=true;
 for(const material of[rim,black,screen,digits])material.userData.furnitureFinish=false;
 function box(name,w,h,d,x,y,z,material){const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;}
 box('horizontal_metal_track',.90,.070,.022,0,.04,-.0065,metal);
 box('track_upper_groove',.88,.003,.001,0,.066,.005,black);box('track_lower_groove',.88,.003,.001,0,.014,.005,black);
 box('illustrative_display_frame',.100,.060,.025,-.378,.04,.0015,black);
 box('illustrative_display_glass',.084,.040,.002,-.378,.04,.0155,screen);
 // Static seven-segment marks read as a clock sample; no runtime/network state.
 const segments=[],patterns=[[1,1,1,1,1,1,0],[0,1,1,0,0,0,0],[1,1,0,1,1,0,1],[1,1,1,1,0,0,1]];
 for(let digit=0;digit<4;digit++){const cx=-.410+digit*.021,cy=.040;
  const parts=[[0,.016,.010,.0025],[.006,.008,.0025,.012],[.006,-.008,.0025,.012],[0,-.016,.010,.0025],[-.006,-.008,.0025,.012],[-.006,.008,.0025,.012],[0,0,.010,.0025]];
  parts.forEach(([x,y,w,h],index)=>{if(patterns[digit][index])segments.push({x:cx+x,y:cy+y*2/3,w,h:h*2/3});});
 }
 const matrix=new T.Matrix4(),scale=new T.Vector3(),quaternion=new T.Quaternion(),position=new T.Vector3(),marks=new T.InstancedMesh(new T.BoxGeometry(1,1,.0005),digits,segments.length);marks.name='illustrative_clock_marks';segments.forEach((s,i)=>{position.set(s.x,s.y,.017);scale.set(s.w,s.h,1);matrix.compose(position,quaternion,scale);marks.setMatrixAt(i,matrix)});root.add(marks);
 const sockets=new T.InstancedMesh(new T.CylinderGeometry(.031333333333,.031333333333,.020,40),rim,5),faces=new T.InstancedMesh(new T.CylinderGeometry(.027333333333,.027333333333,.0015,40),metal,5);sockets.name='five_socket_pucks';faces.name='five_socket_faces';
 const centers=Array.from({length:5},(_,i)=>-.244+i*.153),rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),Math.PI/2);
 centers.forEach((x,i)=>{matrix.compose(position.set(x,.04,.006),rotation,scale.set(1,1,1));sockets.setMatrixAt(i,matrix);matrix.compose(position.set(x,.04,.01575),rotation,scale.set(1,1,1));faces.setMatrixAt(i,matrix)});for(const mesh of[sockets,faces]){mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh)}
 const slits=new T.InstancedMesh(new T.BoxGeometry(.002333333333,.009333333333,.001),black,15);slits.name='socket_slits';let n=0;for(const x of centers)for(const [dx,dy,angle]of[[0,.012,0],[-.012,-.007,-.35],[.012,-.007,.35]]){quaternion.setFromAxisAngle(new T.Vector3(0,0,1),angle);matrix.compose(position.set(x+dx*2/3,.04+dy*2/3,.017),quaternion,scale.set(1,1,1));slits.setMatrixAt(n++,matrix)}root.add(slits);
 // Small end caps establish the exact canonical envelope and floor anchor.
 box('left_track_end',.006,.08,.035,-.447,.04,0,metal);box('right_track_end',.006,.08,.035,.447,.04,0,metal);
 return root;
}
