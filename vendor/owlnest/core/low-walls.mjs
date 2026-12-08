// Derived from Owlnest, MIT license; pinned sources and transformation in ../UPSTREAM.json and ../rebuild.mjs.
import * as THREE from '../../three/three.module.min.js';
export const WALL_ATTR = 'owlnestWall';
export function tagWall(geo                      , index        , opening = false, corner            = 0) {
  const n = geo.getAttribute('position')?.count ?? 0;
  const v = opening ? -(index + 1) : index + 1 + corner * 0.25;
  geo.setAttribute(WALL_ATTR, new THREE.BufferAttribute(new Float32Array(n).fill(v), 1));
}
