// Metre-scale, static product silhouettes. Appearance does not infer playback,
// listening, microphone state, availability, or add device controls.
export const XIAOAI_SPEAKERS=Object.freeze({
  xiaoai_play:Object.freeze({width:.095,depth:.095,height:.14,bottom:-.07,top:.07,color:'#f1f0eb'}),
  xiaoai_pro:Object.freeze({width:.118,depth:.118,height:.215,bottom:-.1075,top:.1075,color:'#202225'}),
});
function outline(T,width,radius){
  const p=new T.Shape(),a=width/2,r=radius;
  p.moveTo(-a+r,-a);p.lineTo(a-r,-a);p.quadraticCurveTo(a,-a,a,-a+r);p.lineTo(a,a-r);p.quadraticCurveTo(a,a,a-r,a);p.lineTo(-a+r,a);p.quadraticCurveTo(-a,a,-a,a-r);p.lineTo(-a,-a+r);p.quadraticCurveTo(-a,-a,-a+r,-a);return p;
}
export function createXiaoaiSpeaker(T,{style='xiaoai_play',color}={}){
  const spec=XIAOAI_SPEAKERS[style];if(!spec)throw new TypeError('Speaker style is invalid');
  color??=spec.color;if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw new TypeError('Speaker colour requires a hex value');
  const root=new T.Group(),pro=style==='xiaoai_pro',w=spec.width,h=spec.height,r=w*.24,bevel=.0015;
  root.name=style+'_visual';
  const shellMaterial=new T.MeshStandardMaterial({color,roughness:pro?.42:.66,metalness:pro?.12:.02});shellMaterial.name='xiaoai_adjustable_shell';shellMaterial.userData.furnitureFinish=true;
  const recess=new T.MeshStandardMaterial({color:pro?'#090b0d':'#616662',roughness:.9,metalness:0,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});recess.name='xiaoai_fixed_perforations';
  const detail=new T.MeshStandardMaterial({color:pro?'#555c60':'#c9ccc8',roughness:.65,metalness:.08,side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});detail.name='xiaoai_fixed_top_controls';
  const geometry=new T.ExtrudeGeometry(outline(T,w-2*bevel,r-bevel),{depth:h-2*bevel,bevelEnabled:true,bevelSize:bevel,bevelThickness:bevel,bevelSegments:2,steps:1,curveSegments:5});geometry.center();geometry.rotateX(-Math.PI/2);
  const shell=new T.Mesh(geometry,shellMaterial);shell.name='xiaoai_rounded_square_shell';shell.castShadow=true;shell.receiveShadow=true;root.add(shell);
  // Perforations on four flat faces are one instanced draw, with a staggered
  // pattern and a gently irregular upper edge. No textures or per-frame work.
  const matrices=[],matrix=new T.Matrix4(),columns=12,rows=18,halfFlat=w/2-r-.001,holeRadius=pro?.00078:.00067;
  for(let face=0;face<4;face++)for(let row=0;row<rows;row++)for(let col=0;col<columns;col++){
    if(row>14&&(col*7+row*11+face*3)%7<row-14)continue;
    const u=((col+(row%2)*.32)/(columns-.68)*2-1)*halfFlat,y=-h/2+.007+row*(h*.56)/(rows-1),angle=face*Math.PI/2;
    matrix.makeRotationY(angle);matrix.setPosition(Math.cos(angle)*u+Math.sin(angle)*w/2,y,-Math.sin(angle)*u+Math.cos(angle)*w/2);matrices.push(matrix.clone());
  }
  const holes=new T.InstancedMesh(new T.CircleGeometry(holeRadius,6),recess,matrices.length);matrices.forEach((m,i)=>holes.setMatrixAt(i,m));holes.name='xiaoai_single_batch_perforated_grille';holes.instanceMatrix.needsUpdate=true;holes.computeBoundingBox();holes.computeBoundingSphere();root.add(holes);
  const topY=h/2,controlRadius=w*.19;
  const ring=new T.Mesh(new T.RingGeometry(controlRadius,controlRadius+.0003,32),detail);ring.rotation.x=-Math.PI/2;ring.position.y=topY;ring.name='xiaoai_neutral_top_control_circle';root.add(ring);
  const buttons=new T.InstancedMesh(new T.CircleGeometry(.0013,8),detail,4);
  for(let i=0;i<4;i++){const a=i*Math.PI/2;matrix.makeRotationX(-Math.PI/2);matrix.setPosition(Math.sin(a)*controlRadius*.6,topY,Math.cos(a)*controlRadius*.6);buttons.setMatrixAt(i,matrix);}buttons.name='xiaoai_top_four_control_marks';buttons.instanceMatrix.needsUpdate=true;buttons.computeBoundingBox();buttons.computeBoundingSphere();root.add(buttons);
  const micCount=pro?6:4,mics=new T.InstancedMesh(new T.CircleGeometry(.00065,6),recess,micCount);
  for(let i=0;i<micCount;i++){const a=i*Math.PI*2/micCount;matrix.makeRotationX(-Math.PI/2);matrix.setPosition(Math.sin(a)*w*.35,topY,Math.cos(a)*w*.35);mics.setMatrixAt(i,matrix);}mics.name='xiaoai_top_microphone_ports';mics.instanceMatrix.needsUpdate=true;mics.computeBoundingBox();mics.computeBoundingSphere();root.add(mics);
  root.userData.xiaoaiSpeaker={...spec,style,front:'+z',staticAppearance:true};return root;
}
