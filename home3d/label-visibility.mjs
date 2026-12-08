import {isRenderedHit} from './render-hit.mjs';

// Overlay visibility only. Physical scene objects and search/control targets
// remain untouched. Static wall candidates and camera-stable results are reused.
export class SceneLabelVisibility {
  constructor(THREE,{maxQueries=32}={}){
    this.ray=new THREE.Raycaster();this.frustum=new THREE.Frustum();this.matrix=new THREE.Matrix4();this.origin=new THREE.Vector3();this.target=new THREE.Vector3();this.direction=new THREE.Vector3();
    this.maxQueries=maxQueries;this.occluders=[];this.hits=[];this.materials=new Set();this.results=new Map();this.planes=new Set();this.signature='';this.architecture='';
  }
  begin({camera,world,deviceNodes,focusedRoomId=null,viewFraming='overview',layout=null}={}){
    this.camera=camera;this.deviceNodes=deviceNodes;this.focusedRoomId=['room','device','interior'].includes(viewFraming)?focusedRoomId:null;this.remaining=this.maxQueries;
    if(!camera?.isCamera||!world){this.ready=false;return this;}
    camera.updateMatrixWorld(true);
    const architecture=(world.children||[]).map(n=>[n.uuid,n.position.x,n.position.y,n.position.z,n.quaternion.x,n.quaternion.y,n.quaternion.z,n.quaternion.w,n.scale.x,n.scale.y,n.scale.z].join(',')).join('/');
    if(this.world!==world||this.layout!==layout||this.architecture!==architecture){
      world.updateMatrixWorld(true);
      this.world=world;this.layout=layout;this.architecture=architecture;this.occluders.length=0;this.materials.clear();this.planes.clear();this.results.clear();
      world.traverse(node=>{
        if(!node.isMesh||!node.userData?.roomSurface||!Number.isInteger(node.userData.wall))return;
        this.occluders.push(node);
        for(const material of Array.isArray(node.material)?node.material:[node.material])if(material){this.materials.add(material);for(const plane of material.clippingPlanes||[])this.planes.add(plane);}
      });
    }
    const signature=[camera.matrixWorld.elements.join(','),camera.projectionMatrix.elements.join(','),this.focusedRoomId,
      [...this.planes].map(p=>p.constant+':'+p.normal.x+','+p.normal.y+','+p.normal.z).join('/'),
      [...this.materials].map(m=>[m.visible,m.opacity,m.transparent,m.transmission].join(',')).join('/'),
      (world.children||[]).map(n=>n.visible).join(',')+':'+this.occluders.map(n=>n.visible).join(',')].join('|');
    if(signature!==this.signature){this.signature=signature;this.results.clear();}
    this.matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);this.frustum.setFromProjectionMatrix(this.matrix);camera.getWorldPosition(this.origin);this.ready=true;
    if(this.results.size>1024)this.results.clear();
    return this;
  }
  deviceVisible(id,roomId,point){
    if(this.focusedRoomId&&roomId!==this.focusedRoomId)return false;
    const node=this.deviceNodes?.get(id);if(!node)return false;
    for(let parent=node;parent;parent=parent.parent)if(parent.visible===false)return false;
    return this.visible('device:'+id+':'+node.uuid,point);
  }
  roomVisible(roomId,point){
    if(this.focusedRoomId&&roomId!==this.focusedRoomId)return false;
    return this.visible('room:'+roomId,point);
  }
  visible(id,point){
    if(!this.ready||!point||![point.x,point.y,point.z].every(Number.isFinite))return false;
    this.target.set(point.x,point.y,point.z);if(!this.frustum.containsPoint(this.target))return false;
    const key=id+':'+point.x+','+point.y+','+point.z;
    if(this.results.has(key))return this.results.get(key);
    // A busy first frame conservatively withholds uncached labels. Following
    // frames fill the cache without an unbounded mobile raycast burst.
    if(this.remaining<=0)return false;this.remaining--;
    const distance=this.direction.subVectors(this.target,this.origin).length();
    if(distance<.02){this.results.set(key,true);return true;}
    this.direction.multiplyScalar(1/distance);this.ray.set(this.origin,this.direction);this.ray.near=.01;this.ray.far=Math.max(.01,distance-.04);this.hits.length=0;
    this.ray.intersectObjects(this.occluders,false,this.hits);
    const blocked=this.hits.some(hit=>{
      if(!isRenderedHit(hit))return false;
      const material=Array.isArray(hit.object.material)?hit.object.material[hit.face?.materialIndex||0]:hit.object.material;
      return material&&material.visible!==false&&!(material.transparent&&material.opacity<.6)&&!(material.transmission>.3);
    });
    this.results.set(key,!blocked);return !blocked;
  }
}
