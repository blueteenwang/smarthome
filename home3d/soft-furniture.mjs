import * as THREE from '/vendor/three/three.module.min.js';
import { createSurfaceMaterial } from './surface-materials.mjs';

// Procedural finish only: preserve the measured footprint and the parent transform.
export function softenFurniture(object, record) {
  object.traverse(mesh=>{
    if (!mesh.isMesh) return;
    const p = mesh.geometry.parameters;
    if (record.kind === 'tvwall' && p?.width < .02 && p?.height > 1) {
      mesh.visible = false; // Remove the old regularly repeated fake marble strokes.
      return;
    }
    let surface;
    if (record.kind === 'chair' && p?.width > .1 && p?.height > .1) surface = 'fabric';
    if (record.kind === 'dining' && p?.width > record.width * .8 && p?.depth > record.depth * .8) surface = 'stone';
    if (record.kind === 'tvwall' && p?.height > record.height * .7 && p?.width > record.width * .8) surface = 'stone';
    if (record.kind === 'coffee' && p?.radiusTop > record.width * .4) surface = 'stone';
    if (!surface) return;
    const previous = mesh.material;
    const widthMeters=p.width||p.radiusTop*2||record.width||1;
    const depthMeters=record.kind==='tvwall'?p.height:p.depth||p.radiusTop*2||record.depth||1;
    mesh.material = createSurfaceMaterial(THREE,{surface,color:record.color,widthMeters,depthMeters});
    previous.map?.dispose(); previous.dispose();
    if (surface !== 'fabric' || !p?.depth) return;
    const radius = Math.min(.045,p.width/6,p.height/6,p.depth/6);
    const shape = new THREE.Shape();
    const w = p.width/2-radius,h = p.height/2-radius,r = radius;
    shape.moveTo(-w+r,-h); shape.lineTo(w-r,-h);
    shape.quadraticCurveTo(w,-h,w,-h+r); shape.lineTo(w,h-r);
    shape.quadraticCurveTo(w,h,w-r,h); shape.lineTo(-w+r,h);
    shape.quadraticCurveTo(-w,h,-w,h-r); shape.lineTo(-w,-h+r);
    shape.quadraticCurveTo(-w,-h,-w+r,-h);
    const geometry = new THREE.ExtrudeGeometry(shape,{depth:p.depth-2*radius,steps:1,bevelEnabled:true,bevelSegments:3,bevelSize:radius,bevelThickness:radius,curveSegments:4});
    geometry.translate(0,0,-p.depth/2+radius);
    mesh.geometry.dispose(); mesh.geometry = geometry;
  });
}
