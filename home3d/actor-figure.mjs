// A neutral standing location symbol, not an estimate of a person's appearance or pose.
export const ACTOR_FIGURE_CACHE_KEY='person-natural-figure';
function figureGeometry(T){
 const positions=[],normals=[],indices=[];
 const append=geometry=>{const offset=positions.length/3;positions.push(...geometry.attributes.position.array);normals.push(...geometry.attributes.normal.array);if(geometry.index)for(const i of geometry.index.array)indices.push(i+offset);else for(let i=0;i<geometry.attributes.position.count;i++)indices.push(i+offset);geometry.dispose();};
 const ellipsoid=(x,y,z,rx,ry,rz)=>{const geometry=new T.SphereGeometry(1,12,8);geometry.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x,y,z),new T.Quaternion(),new T.Vector3(rx,ry,rz)));append(geometry);};
 // Elliptical rings retain a human chest/waist/hip silhouette without clothing detail.
 const tube=(rings,segments=12)=>{const p=[],idx=[];for(const [x,y,z,rx,rz]of rings)for(let i=0;i<=segments;i++){const a=i/segments*Math.PI*2;p.push(x+Math.cos(a)*rx,y,z+Math.sin(a)*rz);}for(let j=0;j<rings.length-1;j++)for(let i=0;i<segments;i++){const a=j*(segments+1)+i,b=a+segments+1;if(rings[rings.length-1][1]>=rings[0][1])idx.push(a,b,a+1,a+1,b,b+1);else idx.push(a,a+1,b,a+1,b+1,b);}for(const ring of [0,rings.length-1]){const [x,y,z,rx,rz]=rings[ring];if(!rx&&!rz)continue;const center=p.length/3;p.push(x,y,z);const pointsUp=(ring===rings.length-1)===(rings[rings.length-1][1]>=rings[0][1]);for(let i=0;i<segments;i++){const a=ring*(segments+1)+i;if(pointsUp)idx.push(center,a+1,a);else idx.push(center,a,a+1);}}const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(p,3));geometry.setIndex(idx);geometry.computeVertexNormals();
  // Close the duplicated radial UV seam without increasing the vertex/triangle budget.
  const n=geometry.attributes.normal;for(let ring=0;ring<rings.length;ring++){const first=ring*(segments+1),last=first+segments;if(rings[ring][3]===0&&rings[ring][4]===0){const average=new T.Vector3();for(let i=first;i<=last;i++)average.add(new T.Vector3().fromBufferAttribute(n,i));average.normalize();for(let i=first;i<=last;i++)n.setXYZ(i,average.x,average.y,average.z);}const a=new T.Vector3().fromBufferAttribute(n,first),b=new T.Vector3().fromBufferAttribute(n,last);a.add(b).normalize();n.setXYZ(first,a.x,a.y,a.z);n.setXYZ(last,a.x,a.y,a.z);}append(geometry);};
 tube([[0,.85,0,.07,.06],[0,.91,0,.14,.095],[0,.99,0,.15,.10],[0,1.09,0,.125,.085],[0,1.23,.005,.155,.10],[0,1.35,.005,.185,.09],[0,1.41,0,.185,.07],[0,1.455,0,.075,.045]],16);
 tube([[0,1.42,0,.055,.047],[0,1.48,0,.05,.045]],10);
 ellipsoid(0,1.565,.008,.085,.115,.087);
 for(const sign of [-1,1]){
  tube([[sign*.16,1.425,0,0,0],[sign*.185,1.405,0,.043,.042],[sign*.205,1.365,0,.053,.052],[sign*.228,1.25,0,.045,.043],[sign*.24,1.145,.008,.038,.037],[sign*.239,1.04,.02,.031,.03],[sign*.235,.963,.025,.023,.025]],10);
  ellipsoid(sign*.235,.942,.027,.029,.049,.028);
  tube([[sign*.07,.99,0,.055,.06],[sign*.081,.85,0,.073,.078],[sign*.083,.70,.002,.063,.065],[sign*.084,.535,.008,.048,.05],[sign*.085,.40,.003,.049,.051],[sign*.085,.235,0,.041,.042],[sign*.085,.06,0,.029,.033]],10);
  ellipsoid(sign*.085,.037,.035,.046,.037,.095);
 }
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));geometry.setIndex(indices);geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}
/** Caller owns the material and cache lifetime. One cached geometry, one draw per person. */
export function createActorFigure(T,{geometryCache,material}={}){
 if(!(geometryCache instanceof Map)||!material?.isMaterial)throw new TypeError('Actor figure requires a geometry cache and owned material');
 if(!geometryCache.has(ACTOR_FIGURE_CACHE_KEY))geometryCache.set(ACTOR_FIGURE_CACHE_KEY,figureGeometry(T));
 const node=new T.Group(),mesh=new T.Mesh(geometryCache.get(ACTOR_FIGURE_CACHE_KEY),material);node.name='neutral-person-figure';mesh.name='neutral-person-silhouette';mesh.castShadow=false;mesh.receiveShadow=false;node.add(mesh);
 return {node,rig:{legs:[],arms:[],tail:null,tailRest:0}};
}

// Shape interpolation keeps a single draw call and a bounded transition per person.
export function applyActorPosture(figure,state,blend=1){
 const mesh=figure.children[0];if(!mesh.userData.poseOwned){if(!['sitting','lying'].includes(state))return {changed:false,animating:false};mesh.geometry=mesh.geometry.clone();mesh.userData.poseOwned=true;}const g=mesh.geometry,base=g.userData.poseBase||(g.userData.poseBase=Float32Array.from(g.attributes.position.array));
 const target=state==='sitting'?1:state==='lying'?2:0;
 const a=g.attributes.position;let changed=false,max=0;
 for(let i=0;i<a.count;i++){
  const x=base[i*3],y=base[i*3+1],z=base[i*3+2];let ty=y,tz=z;
  if(target===1){if(y>=.85)ty=y-.42;else if(y>.45){ty=.43;tz=z+(.85-y);}else{ty=y;tz=z+.4;}}
  if(target===2){ty=.18+z;tz=1.05-y;}
  const ny=Math.fround(Math.abs(ty-a.getY(i))<=.001?ty:a.getY(i)+(ty-a.getY(i))*blend),nz=Math.fround(Math.abs(tz-a.getZ(i))<=.001?tz:a.getZ(i)+(tz-a.getZ(i))*blend);max=Math.max(max,Math.abs(ty-ny),Math.abs(tz-nz));if(ny!==a.getY(i)||nz!==a.getZ(i))changed=true;a.setXYZ(i,x,ny,nz);
 }
 if(changed){a.needsUpdate=true;g.computeVertexNormals();g.computeBoundingSphere();}
 return {changed,animating:max>.001};
}
