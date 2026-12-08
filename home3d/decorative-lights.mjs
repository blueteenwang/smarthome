import {syncLightDiffuser} from './lighting.mjs';

export const DECORATIVE_LIGHTS=Object.freeze({
  globe_pendant:Object.freeze({width:.48,depth:.48,bottom:-.36,top:.36}),
  dome_pendant:Object.freeze({width:.56,depth:.56,bottom:-.36,top:.36}),
  ring_pendant:Object.freeze({width:1,depth:.95,bottom:-.36,top:.36}),
  oval_pendant:Object.freeze({width:1.25,depth:.4,bottom:-.36,top:.36}),
});

// A local visual approximation. No lights, downloaded textures or device actions.
export function createDecorativeLight(THREE,kind,{entity,diffuserMaterial,frameColor,allowMappedSwitch=false}={}) {
  if(!Object.hasOwn(DECORATIVE_LIGHTS,kind))throw Error('Unsupported decorative light');
  const root=new THREE.Group(),metal=new THREE.MeshStandardMaterial({color:frameColor||'#9d9586',metalness:.7,roughness:.4,emissive:0,emissiveIntensity:0});
  metal.name='decorative_light_metal';
  const diffuser=diffuserMaterial||new THREE.MeshStandardMaterial({color:'#f4f3ec',roughness:.52,metalness:0,emissive:0,emissiveIntensity:0});
  diffuser.name='decorative_light_diffuser';diffuser.color.set('#f4f3ec');syncLightDiffuser(diffuser,entity,{allowMappedSwitch});
  const haloMaterial=new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false,toneMapped:false});
  haloMaterial.name='decorative_light_halo';const halos=[];
  const add=(name,geometry,material,x=0,y=0,z=0)=>{const mesh=new THREE.Mesh(geometry,material);mesh.name=name;mesh.position.set(x,y,z);mesh.castShadow=material===metal;mesh.receiveShadow=true;root.add(mesh);return mesh;};
  const halo=(geometry,x,y,z)=>{const mesh=add('light_halo',geometry,haloMaterial,x,y,z);mesh.visible=false;mesh.receiveShadow=false;halos.push(mesh);return mesh;};
  add('ceiling_canopy',new THREE.CylinderGeometry(.085,.085,.03,32),metal,0,.345);
  const cableGeometry=new THREE.CylinderGeometry(.0012,.0012,1,6),up=new THREE.Vector3(0,1,0);
  const cable=(x,y,z)=>{
    const spread=kind==='ring_pendant'?.65:.18,start=new THREE.Vector3(x*spread,.33,z*spread),end=new THREE.Vector3(x,y,z),delta=end.clone().sub(start),length=delta.length();
    if(kind==='ring_pendant')add('suspension_ceiling_anchor',new THREE.CylinderGeometry(.005,.005,.018,8),metal,start.x,.33,start.z);
    const mesh=add('suspension_wire',cableGeometry,metal);mesh.position.copy(start).add(end).multiplyScalar(.5);mesh.scale.y=length;mesh.quaternion.setFromUnitVectors(up,delta.divideScalar(length));
  };
  if(kind==='globe_pendant'){
    cable(0,.12,0);
    add('globe_socket',new THREE.CylinderGeometry(.035,.045,.05,20),metal,0,.145);
    add('opal_globe_diffuser',new THREE.SphereGeometry(.24,32,20),diffuser,0,-.12);
    halo(new THREE.SphereGeometry(.235,24,16),0,-.12,0);
  }else if(kind==='dome_pendant'){
    cable(0,-.065,0);
    const shade=add('metal_dome_shade',new THREE.SphereGeometry(.28,32,12,0,Math.PI*2,0,Math.PI/2),metal,0,-.35);
    add('dome_diffuser',new THREE.CylinderGeometry(.27,.27,.008,32),diffuser,0,-.356);
    halo(new THREE.CylinderGeometry(.274,.274,.004,32),0,-.356,0);
  }else{
    // Faceted annular prisms: one mesh per band, no transparent crystal copies.
    // Geometry supplies the ribbed edge; all luminous faces share one HA material.
    const ribbon=(path,width,height,faceted=false)=>{
      const positions=[],indices=[],count=path.length,section=8;
      for(let i=0;i<count;i++){
        const p=path[i],prev=path[(i+count-1)%count],next=path[(i+1)%count],dx=next.x-prev.x,dz=next.z-prev.z,len=Math.hypot(dx,dz),nx=dz/len,nz=-dx/len;
        const rib=faceted?(i%3===1?1:.72):1;
        for(const [u,v] of [[-1,-.65],[-.7,-1],[.7,-1],[1,-.65],[1,.65],[.7,1],[-.7,1],[-1,.65]])positions.push(p.x+nx*u*width/2*rib,v*height/2,p.z+nz*u*width/2*rib);
      }
      for(let i=0;i<count;i++)for(let j=0;j<section;j++){const a=i*section+j,b=((i+1)%count)*section+j,c=((i+1)%count)*section+(j+1)%section,d=i*section+(j+1)%section;indices.push(a,b,d,b,c,d);}
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();if(!faceted)return g;const expanded=g.toNonIndexed();g.dispose();return expanded;
    };
    const circle=r=>Array.from({length:66},(_,i)=>{const a=i*Math.PI*2/66;return {x:r*Math.cos(a),z:r*Math.sin(a)}});
    const capsule=(halfStraight,r)=>Array.from({length:66},(_,i)=>{const a=i*Math.PI*2/66;return {x:(Math.cos(a)>=0?halfStraight:-halfStraight)+r*Math.cos(a),z:r*Math.sin(a)}});
    diffuser.roughness=.24;diffuser.metalness=.08;
    const ring=(path,x,y,z,tiltX,tiltZ)=>{
      const q=new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX,0,tiltZ));
      for(const [name,width,height,material,offset]of [['frame',.044,.014,metal,0],['diffuser',.009,.036,diffuser,0],['halo',.055,.037,haloMaterial,0]]){
        let geometry;if(name==='diffuser'){const pieces=[-.023,.023].map(offset=>ribbon(path.map((p,i)=>{const prev=path[(i+path.length-1)%path.length],next=path[(i+1)%path.length],dx=next.x-prev.x,dz=next.z-prev.z,len=Math.hypot(dx,dz);return {x:p.x+dz/len*offset,z:p.z-dx/len*offset}}),width,height,true));geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(pieces.flatMap(g=>Array.from(g.attributes.position.array)),3));for(const g of pieces)g.dispose();}else geometry=ribbon(path,width,height);geometry.translate(0,offset,0);geometry.applyQuaternion(q);
        const mesh=name==='halo'?halo(geometry,x,y,z):add((kind==='ring_pendant'?'ring_':'oval_')+name,geometry,material,x,y,z);
        if(name==='diffuser')mesh.geometry.computeVertexNormals();
      }
      return p=>new THREE.Vector3(p.x,.024,p.z).applyQuaternion(q).add(new THREE.Vector3(x,y,z));
    };
    if(kind==='ring_pendant'){
      for(const [radius,x,y,z,tx,tz]of [[.44,.015,-.08,0,.15,-.12],[.32,-.12,-.19,.015,-.22,.17],[.22,-.20,-.245,.03,.30,-.23]]){
        const attachment=ring(circle(radius),x,y,z,tx,tz);
        for(let i=0;i<3;i++){const a=i*Math.PI*2/3,p=attachment({x:radius*Math.cos(a),z:radius*Math.sin(a)});cable(p.x,p.y,p.z);}
      }
    }else{
      const canopy=root.getObjectByName('ceiling_canopy');canopy.geometry.dispose();
      const shape=new THREE.Shape();shape.moveTo(-.09,-.055);shape.lineTo(.09,-.055);shape.absarc(.09,0,.055,-Math.PI/2,Math.PI/2,false);shape.lineTo(-.09,.055);shape.absarc(-.09,0,.055,Math.PI/2,Math.PI*1.5,false);
      canopy.geometry=new THREE.ExtrudeGeometry(shape,{depth:.03,bevelEnabled:false,curveSegments:16});canopy.geometry.rotateX(Math.PI/2);canopy.geometry.translate(0,.015,0);
      const attachment=ring(capsule(.425,.175),0,-.325,0,0,0);
      for(const [x,z]of [[-.425,-.13],[-.425,.13],[.425,-.13],[.425,.13]]){const p=attachment({x,z});cable(p.x,p.y,p.z);}
    }
    // Retain the published placement envelope, so existing edits and room clearance
    // are stable when the reusable styles gain detail.
    root.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(root),d=DECORATIVE_LIGHTS[kind],size=box.getSize(new THREE.Vector3()),sx=d.width/size.x,sy=(d.top-d.bottom)/size.y,sz=d.depth/size.z,center=box.getCenter(new THREE.Vector3());
    const transform=new THREE.Matrix4().makeScale(sx,sy,sz);transform.setPosition(-center.x*sx,d.bottom-box.min.y*sy,-center.z*sz);
    const oldGeometry=new Set();for(const mesh of root.children){mesh.updateMatrix();const g=mesh.geometry.clone();g.applyMatrix4(mesh.matrix);g.applyMatrix4(transform);oldGeometry.add(mesh.geometry);mesh.geometry=g;mesh.position.set(0,0,0);mesh.rotation.set(0,0,0);mesh.scale.set(1,1,1);}for(const g of oldGeometry)g.dispose();
  }
  root.userData.decorativeLight={kind,diffuser,entity,halos,haloMaterial,...(allowMappedSwitch?{allowMappedSwitch:true}:{}),...DECORATIVE_LIGHTS[kind]};
  syncDecorativeLight(root,entity);
  return root;
}

export function syncDecorativeLight(root,entity=root?.userData?.decorativeLight?.entity,{allowMappedSwitch=root?.userData?.decorativeLight?.allowMappedSwitch===true}={}) {
  const display=root?.userData?.decorativeLight;if(!display)return false;
  display.entity=entity;display.allowMappedSwitch=allowMappedSwitch;const changed=syncLightDiffuser(display.diffuser,entity,{allowMappedSwitch}),opacity=.24*display.diffuser.emissiveIntensity/.9,visible=opacity>0;
  const haloChanged=display.haloMaterial.opacity!==opacity||!display.haloMaterial.color.equals(display.diffuser.emissive);
  display.haloMaterial.opacity=opacity;display.haloMaterial.color.copy(display.diffuser.emissive);
  for(const mesh of display.halos)mesh.visible=visible;
  return changed||haloChanged;
}
