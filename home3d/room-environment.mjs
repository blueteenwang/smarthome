import {isInDecorativeLightFixture} from './decorative-light-fixtures.mjs';
// An abstract studio reflection source, never reconstructed household windows.
// A fixed 128px PMREM is baked once per renderer, outside layout/frame updates.
export const ROOM_ENVIRONMENT=Object.freeze({size:128,intensity:.22,panels:3});
const environments=new WeakMap();

export function createRoomEnvironment(THREE,renderer,scene) {
  if(environments.has(renderer))return environments.get(renderer);
  const studio=new THREE.Scene(),geometry=new THREE.BoxGeometry(1,1,1),materials=[];
  let generator,target;
  const previous={environment:scene.environment,intensity:scene.environmentIntensity};
  const state={target:renderer.getRenderTarget(),face:renderer.getActiveCubeFace(),level:renderer.getActiveMipmapLevel(),xr:renderer.xr.enabled};
  const box=(width,height,depth,x,y,z,color,side=THREE.FrontSide)=>{
    const material=new THREE.MeshBasicMaterial({color,side,toneMapped:false});materials.push(material);
    const mesh=new THREE.Mesh(geometry,material);mesh.scale.set(width,height,depth);mesh.position.set(x,y,z);studio.add(mesh);
  };
  box(20,14,20,0,0,0,'#858789',THREE.BackSide);
  box(9,.02,6,-1,6,0,new THREE.Color().setRGB(3,2.94,2.82));
  box(.02,4,7,-8,1,2,new THREE.Color().setRGB(2.1,2.13,2.16));
  box(.02,3,4,8,2,-3,new THREE.Color().setRGB(1.5,1.47,1.43));
  try {
    generator=new THREE.PMREMGenerator(renderer);
    target=generator.fromScene(studio,.03,.1,40,{size:ROOM_ENVIRONMENT.size});
    if(!target?.texture)throw Error('Environment unavailable');
    scene.environment=target.texture;scene.environmentIntensity=ROOM_ENVIRONMENT.intensity;
    let disposed=false;
    const environment={dispose(){
      if(disposed)return;disposed=true;
      if(scene.environment===target.texture){scene.environment=previous.environment;scene.environmentIntensity=previous.intensity;}
      target.dispose();environments.delete(renderer);
    }};
    environments.set(renderer,environment);return environment;
  } catch {
    target?.dispose();
    // Reflection support is optional. Existing architectural and HA lights stay usable.
    scene.environment=previous.environment;scene.environmentIntensity=previous.intensity;
    return null;
  } finally {
    generator?.dispose();geometry.dispose();for(const material of materials)material.dispose();studio.clear();
    renderer.setRenderTarget(state.target,state.face,state.level);renderer.xr.enabled=state.xr;
  }
}

// Geometric ambient contact cues, independent of HA state and sunlight.
const LIMIT=24,FLOOR=.114;
export class ContactShadows {
  constructor(THREE,{baked=false}={}){this.baked=baked===true;this.T=THREE;this.rooms=[];this.box=new THREE.Box3();this.inverse=new THREE.Matrix4();this.boundsPart=new THREE.Box3();this.boundsMatrix=new THREE.Matrix4();this.nodeInverse=new THREE.Matrix4();this.localBounds=new THREE.Box3();this.localPart=new THREE.Box3();this.nodeFrame=new THREE.Matrix4();this.center=new THREE.Vector3();}
  rebuild(layout,roomNodes,furnitureNodes){
    this.dispose();const T=this.T;
    for(const room of layout?.rooms||[]){
      const parent=roomNodes.get(room.id);if(!parent||room.points?.length<3)continue;
      const shape=new T.Shape();room.points.forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();
      const footprints=Array.from({length:LIMIT},()=>new T.Vector4()),orientations=Array.from({length:LIMIT},()=>new T.Vector2(1,0));
      const material=new T.ShaderMaterial({transparent:true,depthWrite:false,depthTest:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,uniforms:{footprints:{value:footprints},orientations:{value:orientations},count:{value:0}},vertexShader:'varying vec2 floorPoint; void main(){floorPoint=vec2(position.x,-position.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',fragmentShader:`precision mediump float;
        varying vec2 floorPoint;uniform vec4 footprints[24];uniform vec2 orientations[24];uniform int count;
        void main(){float shade=0.0;for(int i=0;i<24;i++){if(i>=count)break;vec4 f=footprints[i];vec2 delta=floorPoint-f.xy;vec2 rotation=orientations[i];vec2 q=abs(vec2(dot(delta,rotation),dot(delta,vec2(-rotation.y,rotation.x))))/f.zw;float d=length(max(q-vec2(.62),vec2(0.0)));float a=(1.0-smoothstep(0.0,.65,d))*.11+(1.0-smoothstep(.48,1.0,max(q.x,q.y)))*.12;shade=1.0-(1.0-shade)*(1.0-a);}if(shade<.002)discard;gl_FragColor=vec4(.035,.028,.022,min(shade,.28));}`});
      let contactMap=null,bounds=null;
      if(this.baked){
        const xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z);
        bounds=new T.Vector4(Math.min(...xs),Math.min(...zs),Math.max(.01,Math.max(...xs)-Math.min(...xs)),Math.max(.01,Math.max(...zs)-Math.min(...zs)));
        contactMap=new T.DataTexture(new Uint8Array(96*96*4),96,96,T.RGBAFormat);
        contactMap.minFilter=contactMap.magFilter=T.LinearFilter;contactMap.generateMipmaps=false;
        material.uniforms.contactMap={value:contactMap};material.uniforms.roomBounds={value:bounds};
        material.fragmentShader=`precision mediump float;
          varying vec2 floorPoint;uniform sampler2D contactMap;uniform vec4 roomBounds;
          void main(){vec2 uv=vec2((floorPoint.x-roomBounds.x)/roomBounds.z,1.0-(floorPoint.y-roomBounds.y)/roomBounds.w);float shade=texture2D(contactMap,uv).r;if(shade<.002)discard;gl_FragColor=vec4(.035,.028,.022,shade);}`;
      }
      const mesh=new T.Mesh(new T.ShapeGeometry(shape),material);mesh.rotation.x=-Math.PI/2;mesh.position.y=FLOOR;mesh.renderOrder=2;mesh.raycast=()=>{};mesh.userData.contactShadow=true;mesh.visible=false;parent.add(mesh);
      const rows=[];
      for(const node of furnitureNodes.values()){
        const observed=/^observed_(\d+)$/.exec(node.userData?.key||'');
        const kind=observed?room.decor?.reconstruction?.items?.[Number(observed[1])]?.kind:'';
        if(node.userData?.roomId!==room.id||/rug|carpet|curtain|wall|ceiling|picture|mirror|地毯|窗帘|挂画/i.test([node.userData.key,node.userData.model,node.userData.kind,node.userData.label,kind].join(' ')))continue;
        rows.push({node,pose:new Float64Array(16).fill(NaN),visible:null,child:null,childCount:-1,valid:false,footprint:new T.Vector4(),orientation:new T.Vector2(1,0)});
      }
      this.rooms.push({parent,mesh,material,footprints,orientations,rows,contactMap,bounds});
    }
    this.update();
  }
  invalidate(){for(const room of this.rooms)for(const row of room.rows)row.pose.fill(NaN);}
  update(){
    let changed=false;
    for(const room of this.rooms){
      room.parent.updateWorldMatrix(true,false);this.inverse.copy(room.parent.matrixWorld).invert();let dirty=false;
      for(const row of room.rows){
        const node=row.node;node.updateWorldMatrix(true,false);const e=node.matrixWorld.elements;let moved=row.visible!==node.visible||row.child!==node.children[0]||row.childCount!==node.children.length;
        for(let i=0;i<16;i++)if(row.pose[i]!==e[i])moved=true;
        if(!moved)continue;dirty=true;row.visible=node.visible;row.child=node.children[0];row.childCount=node.children.length;row.valid=false;for(let i=0;i<16;i++)row.pose[i]=e[i];
        if(!node.visible||!node.parent)continue;
        // Transform each original geometry bound directly to room space. A world
        // AABB transformed back would inflate rotated rooms a second time.
        node.updateWorldMatrix(false,true);this.box.makeEmpty();this.localBounds.makeEmpty();this.nodeInverse.copy(node.matrixWorld).invert();
        node.traverseVisible(part=>{
          if(!part.isMesh||!part.geometry||isInDecorativeLightFixture(part,node))return;
          if(part.isInstancedMesh)part.computeBoundingBox();
          else if(!part.geometry.boundingBox)part.geometry.computeBoundingBox();
          const bounds=part.isInstancedMesh?part.boundingBox:part.geometry.boundingBox;
          if(!bounds)return;
          this.boundsMatrix.multiplyMatrices(this.inverse,part.matrixWorld);
          this.boundsPart.copy(bounds).applyMatrix4(this.boundsMatrix);
          this.box.union(this.boundsPart);this.boundsMatrix.multiplyMatrices(this.nodeInverse,part.matrixWorld);this.localPart.copy(bounds).applyMatrix4(this.boundsMatrix);this.localBounds.union(this.localPart);
        });const b=this.box;
        if(b.isEmpty()||![b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z].every(Number.isFinite)||b.min.y>.36||b.max.y<.12)continue;
        const width=b.max.x-b.min.x,depth=b.max.z-b.min.z;
        if(width<.08||depth<.08||width>12||depth>12)continue;
        row.footprint.set((b.min.x+b.max.x)/2,(b.min.z+b.max.z)/2,width/2+.08,depth/2+.08);row.orientation.set(1,0);
        // Furniture yaw is independent of the room yaw. Use its own horizontal
        // frame so narrow rotated pieces do not leave room-aligned square halos.
        // A tilted or sheared frame retains the conservative existing AABB cue.
        this.nodeFrame.multiplyMatrices(this.inverse,node.matrixWorld);const m=this.nodeFrame.elements,sx=Math.hypot(m[0],m[2]),sz=Math.hypot(m[8],m[10]);
        if(sx>1e-8&&sz>1e-8&&Math.abs(m[1])+Math.abs(m[9])+Math.abs(m[4])+Math.abs(m[6])<1e-7&&Math.abs(m[0]*m[8]+m[2]*m[10])<1e-7*sx*sz&&!this.localBounds.isEmpty()){
          const local=this.localBounds;local.getCenter(this.center).applyMatrix4(this.nodeFrame);row.footprint.set(this.center.x,this.center.z,(local.max.x-local.min.x)*sx/2+.08,(local.max.z-local.min.z)*sz/2+.08);row.orientation.set(m[0]/sx,m[2]/sx);
        }
        row.valid=true;
      }
      if(dirty){let count=0;for(const row of room.rows)if(row.valid&&count<LIMIT){room.footprints[count].copy(row.footprint);room.orientations[count++].copy(row.orientation);}room.material.uniforms.count.value=count;if(room.contactMap)this.bake(room,count);room.mesh.visible=count>0;changed=true;}
    }
    return changed;
  }
  bake(room,count){
    const {data,width:size}=room.contactMap.image,b=room.bounds;
    if(!count)data.fill(0);
    else for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const px=b.x+(x+.5)/size*b.z,pz=b.y+(1-(y+.5)/size)*b.w;
      let shade=0;
      for(let i=0;i<count;i++){
        const f=room.footprints[i],rotation=room.orientations[i],dx=px-f.x,dz=pz-f.y,qx=Math.abs(dx*rotation.x+dz*rotation.y)/f.z,qz=Math.abs(-dx*rotation.y+dz*rotation.x)/f.w;
        if(qx>=1.27||qz>=1.27)continue;
        const d=Math.hypot(Math.max(qx-.62,0),Math.max(qz-.62,0));
        const t=Math.min(1,d/.65),core=Math.min(1,Math.max(0,(Math.max(qx,qz)-.48)/.52)),a=(1-t*t*(3-2*t))*.11+(1-core*core*(3-2*core))*.12;
        shade=1-(1-shade)*(1-a);
      }
      const i=(y*size+x)*4,value=Math.round(Math.min(.28,shade)*255);
      data[i]=data[i+1]=data[i+2]=value;data[i+3]=255;
    }
    room.contactMap.needsUpdate=true;
  }
  dispose(){for(const room of this.rooms){room.mesh.removeFromParent();room.mesh.geometry.dispose();room.material.dispose();room.contactMap?.dispose();}this.rooms.length=0;}
}

// A bounded architectural daylight cue, not measured sun or device light.
// Fields are baked only for layout changes; day/night only updates opacity.
const WINDOW_LIMIT=4,DAYLIGHT_ROOM_LIMIT=16;
function insidePolygon(p,points){let inside=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[i],b=points[j];if((a.z>p.z)!==(b.z>p.z)&&p.x<(b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x)inside=!inside;}return inside;}
function roomTransform(room,p,inverse=false){const a=(room.rotation||0)*Math.PI/180*(inverse?-1:1),c=Math.cos(a),s=Math.sin(a),x=p.x-(inverse?(room.x||0):0),z=p.z-(inverse?(room.z||0):0);return{x:x*c-z*s+(inverse?0:room.x||0),z:x*s+z*c+(inverse?0:room.z||0)};}
function firstBoundary(origin,n,points){let distance=Infinity;for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length],sx=b.x-a.x,sz=b.z-a.z,det=n.x*sz-n.z*sx;if(Math.abs(det)<1e-8)continue;const dx=a.x-origin.x,dz=a.z-origin.z,t=(dx*sz-dz*sx)/det,u=(dx*n.z-dz*n.x)/det;if(t>.001&&u>=0&&u<=1)distance=Math.min(distance,t);}return distance;}
export function windowDaylightFields(layout,room){
  if(!Array.isArray(room?.points)||room.points.length<3)return [];
  const points=room.points,area=points.reduce((sum,a,i)=>{const b=points[(i+1)%points.length];return sum+a.x*b.z-b.x*a.z;},0),sign=Math.sign(area),fields=[];
  if(!sign||!points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.z)))return fields;
  for(const opening of room.openings||[]){
    if(fields.length>=WINDOW_LIMIT)break;
    if(!['window','glazing','sliding'].includes(opening.type)||!Number.isInteger(opening.wall)||!points[opening.wall]||!Number.isFinite(opening.offset)||!Number.isFinite(opening.width)||opening.width<.3)continue;
    const a=points[opening.wall],b=points[(opening.wall+1)%points.length],length=Math.hypot(b.x-a.x,b.z-a.z),center=opening.offset*length;
    if(length<.3||center-opening.width/2<-.001||center+opening.width/2>length+.001)continue;
    const t={x:(b.x-a.x)/length,z:(b.z-a.z)/length},n={x:-t.z*sign,z:t.x*sign},origin={x:a.x+t.x*center+n.x*.08,z:a.z+t.z*center+n.z*.08};
    if(!insidePolygon(origin,points))continue;
    // A window facing another stored room is internal, so it gets no sky patch.
    const outside=[-.4,0,.4].map(k=>roomTransform(room,{x:origin.x+t.x*opening.width*k-n.x*.3,z:origin.z+t.z*opening.width*k-n.z*.3}));
    if((layout.rooms||[]).some(peer=>peer!==room&&peer.points?.length>=3&&outside.some(p=>insidePolygon(roomTransform(peer,p,true),peer.points))))continue;
    const half=opening.width*.46;let depth=Math.min(3.8,(room.height||2.7)*1.25);
    const samples=Array.from({length:9},(_,i)=>half*(i/4-1));
    for(const vertex of points){const u=(vertex.x-origin.x)*t.x+(vertex.z-origin.z)*t.z;for(const d of [-.001,0,.001])if(Math.abs(u+d)<half)samples.push(u+d);}
    for(const lateral of samples){const p={x:origin.x+t.x*lateral,z:origin.z+t.z*lateral};if(!insidePolygon(p,points)){depth=0;break;}depth=Math.min(depth,firstBoundary(p,n,points)-.1);}
    if(!Number.isFinite(depth)||depth<.25)continue;
    fields.push({origin,tangent:t,normal:n,halfWidth:half,depth});
  }
  return fields;
}
export function windowDaylightValue(point,fields){
  let value=0;
  for(const f of fields){const x=point.x-f.origin.x,z=point.z-f.origin.z,depth=x*f.normal.x+z*f.normal.z,lateral=Math.abs(x*f.tangent.x+z*f.tangent.z)/f.halfWidth;if(depth<0||depth>f.depth||lateral>=1)continue;
    const edge=Math.min(1,(1-lateral)*7),near=Math.min(1,depth/.14),fade=(1-depth/f.depth)**1.5;
    value=1-(1-value)*(1-edge*near*fade*.9);
  }
  return value;
}
export class WindowDaylight {
  constructor(THREE,{lowPower=false}={}){this.T=THREE;this.size=lowPower?96:128;this.rooms=[];this.appearance={amount:0,strength:1,tint:[1,1,1]};}
  rebuild(layout,roomNodes){
    this.dispose();const T=this.T;
    for(const room of layout?.rooms||[]){
      if(this.rooms.length>=DAYLIGHT_ROOM_LIMIT)break;
      const parent=roomNodes.get(room.id),fields=windowDaylightFields(layout,room);if(!parent||!fields.length)continue;
      const xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z),bounds=[Math.min(...xs),Math.min(...zs),Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs)],data=new Uint8Array(this.size*this.size*4),shape=new T.Shape();
      room.points.forEach((p,i)=>i?shape.lineTo(p.x,-p.z):shape.moveTo(p.x,-p.z));shape.closePath();
      for(let y=0;y<this.size;y++)for(let x=0;x<this.size;x++){const p={x:bounds[0]+(x+.5)/this.size*bounds[2],z:bounds[1]+(1-(y+.5)/this.size)*bounds[3]},i=(y*this.size+x)*4;data[i]=Math.round(insidePolygon(p,room.points)?windowDaylightValue(p,fields)*255:0);data[i+3]=255;}
      const map=new T.DataTexture(data,this.size,this.size,T.RGBAFormat);map.minFilter=map.magFilter=T.LinearFilter;map.generateMipmaps=false;map.needsUpdate=true;
      const material=new T.ShaderMaterial({transparent:true,depthWrite:false,depthTest:true,blending:T.AdditiveBlending,polygonOffset:true,polygonOffsetFactor:-1,uniforms:{daylightMap:{value:map},bounds:{value:new T.Vector4(...bounds)},amount:{value:0},tint:{value:new T.Vector3(1,.94,.83)}},vertexShader:'varying vec2 floorPoint; void main(){floorPoint=vec2(position.x,-position.y);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',fragmentShader:'precision mediump float; varying vec2 floorPoint; uniform sampler2D daylightMap; uniform vec4 bounds; uniform float amount; uniform vec3 tint; void main(){vec2 uv=vec2((floorPoint.x-bounds.x)/bounds.z,1.0-(floorPoint.y-bounds.y)/bounds.w);float energy=texture2D(daylightMap,uv).r*amount;if(energy<.001)discard;gl_FragColor=vec4(tint,energy);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' });
      const mesh=new T.Mesh(new T.ShapeGeometry(shape),material);mesh.rotation.x=-Math.PI/2;mesh.position.y=.112;mesh.renderOrder=1;mesh.visible=false;mesh.raycast=()=>{};mesh.userData.windowDaylight=true;parent.add(mesh);this.rooms.push({mesh,material,map,fields,roomId:room.id});
    }
    this.setAppearance(this.appearance,true);
  }
  setAppearance({amount=0,strength=1,tint=[1,1,1]}={},force=false){
    if(!Number.isFinite(amount)||!Number.isFinite(strength)||!Array.isArray(tint)||tint.length!==3||!tint.every(Number.isFinite))return false;
    const next={amount:Math.max(0,Math.min(1,amount)),strength:Math.max(.25,Math.min(2.5,strength)),tint:tint.map(n=>Math.max(.5,Math.min(1,n)))};
    if(!force&&JSON.stringify(next)===JSON.stringify(this.appearance))return false;this.appearance=next;
    const energy=next.amount*next.strength*.2;
    for(const row of this.rooms){row.mesh.visible=energy>.001;row.material.uniforms.amount.value=energy;row.material.uniforms.tint.value.set(next.tint[0],.94*next.tint[1],.83*next.tint[2]);}
    return true;
  }
  dispose(){for(const row of this.rooms){row.mesh.removeFromParent();row.mesh.geometry.dispose();row.material.dispose();row.map.dispose();}this.rooms.length=0;}
}

// Low architectural relief, not a reconstruction of measured trim. One opaque
// draw call per room, inside the existing wall footprint and clear of passages.
const TRIM_FLOOR=.112,TRIM_HEIGHT=.075,TRIM_DEPTH=.014,TRIM_LIMIT=256;
export function roomTrimSegments(room) {
 const points=room?.points;if(!Array.isArray(points)||points.length<3||points.length>128||!points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.z)))return [];
 const area=points.reduce((sum,a,i)=>{const b=points[(i+1)%points.length];return sum+a.x*b.z-b.x*a.z;},0);
 if(Math.abs(area)<1e-6)return [];
 const inside=(x,z)=>{let hit=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[i],b=points[j];if((a.z>z)!==(b.z>z)&&x<(b.x-a.x)*(z-a.z)/(b.z-a.z)+a.x)hit=!hit;}return hit;};
 const segments=[];
 for(let wall=0;wall<points.length;wall++){
  const a=points[wall],b=points[(wall+1)%points.length],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);if(length<.02)continue;
  const blocked=(room.openings||[]).filter(o=>o.wall===wall&&o.type!=='window'&&Number.isFinite(o.offset)&&Number.isFinite(o.width)&&o.width>0).map(o=>[Math.max(0,o.offset*length-o.width/2-.018),Math.min(length,o.offset*length+o.width/2+.018)]).filter(([a,b])=>b>a).sort((a,b)=>a[0]-b[0]);
  let cursor=.006;
  const clear=t=>[.055,.071].every(offset=>inside(a.x+dx*t/length-Math.sign(area)*dz/length*offset,a.z+dz*t/length+Math.sign(area)*dx/length*offset));
  const push=(start,end)=>{
   // At a reflex corner an inset edge can enter the adjacent opening. Trim only
   // that short end; ordinary convex corners retain the tight six-mm joint.
   for(let i=0;i<16&&!clear(start);i++)start+=.01;
   for(let i=0;i<16&&!clear(end);i++)end-=.01;
   if(end-start<.025||!clear(start)||!clear(end)||segments.length>=TRIM_LIMIT)return;
   segments.push({wall,start,end,length:end-start,x:a.x+dx*(start+end)/(2*length)-Math.sign(area)*dz/length*.063,z:a.z+dz*(start+end)/(2*length)+Math.sign(area)*dx/length*.063,angle:-Math.atan2(dz,dx)});
  };
  for(const [start,end] of blocked){push(cursor,start);cursor=Math.max(cursor,end);}
  push(cursor,length-.006);
 }
 return segments;
}
export function createRoomTrim(THREE,room,{clippingPlanes=[]}={}) {
 const segments=roomTrimSegments(room);if(!segments.length)return null;
 const positions=[],normals=[],colors=[],base=new THREE.Color(room.decor?.wallColor||'#e5e1d6').lerp(new THREE.Color('#f5f2e9'),.24),reveal=base.clone().multiplyScalar(.68);
 const matrix=new THREE.Matrix4(),q=new THREE.Quaternion(),axis=new THREE.Vector3(0,1,0),center=new THREE.Vector3(),scale=new THREE.Vector3(1,1,1);
 const add=(segment,height,y,depth,color)=>{
  const box=new THREE.BoxGeometry(segment.length,height,depth).toNonIndexed();
  q.setFromAxisAngle(axis,segment.angle);center.set(segment.x,y,segment.z);matrix.compose(center,q,scale);box.applyMatrix4(matrix);
  const p=box.getAttribute('position'),n=box.getAttribute('normal');for(let i=0;i<p.count;i++){positions.push(p.getX(i),p.getY(i),p.getZ(i));normals.push(n.getX(i),n.getY(i),n.getZ(i));colors.push(color.r,color.g,color.b);}box.dispose();
 };
 for(const segment of segments){add(segment,TRIM_HEIGHT,TRIM_FLOOR+TRIM_HEIGHT/2,TRIM_DEPTH,base);add(segment,.003,TRIM_FLOOR+TRIM_HEIGHT+.0015,TRIM_DEPTH*.72,reveal);}
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.computeBoundingBox();geometry.computeBoundingSphere();
 const material=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.78,metalness:0,...(clippingPlanes.length?{clippingPlanes,clipShadows:true}:{})});
 const mesh=new THREE.Mesh(geometry,material);mesh.name='room_architectural_trim';mesh.userData={architecturalTrim:true,roomId:room.id,type:'room',id:room.id,roomSurface:true,segments:segments.length};mesh.receiveShadow=true;mesh.castShadow=false;mesh.raycast=()=>{};return mesh;
}
