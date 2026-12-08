/** Generic compact cylindrical speaker visual. No branding, state, sound or controls. */
export const CYLINDER_SPEAKER=Object.freeze({width:.16,depth:.16,bottom:-.15,top:.15,front:'+z'});
export function createCylinderSpeaker(T,{color='#181c1f'}={}){
  if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw new TypeError('Speaker colour requires a hex value');
  const root=new T.Group(),body=new T.MeshStandardMaterial({color,roughness:.82,metalness:.08}),top=new T.MeshStandardMaterial({color:'#242b2f',roughness:.48,metalness:.16});
  body.name='cylinder_speaker_adjustable_body';body.userData.furnitureFinish=true;top.name='cylinder_speaker_fixed_top_ring';top.userData.furnitureFinish=false;
  const shell=new T.Mesh(new T.CylinderGeometry(.079,.079,.292,32),body);shell.name='cylinder_speaker_dark_body';shell.position.y=-.004;shell.castShadow=true;shell.receiveShadow=true;root.add(shell);
  const points=[[0,.142],[.078,.142],[.08,.145],[.08,.148],[.077,.15],[0,.15]].map(([x,y])=>new T.Vector2(x,y));
  const cap=new T.Mesh(new T.LatheGeometry(points,40),top);cap.name='cylinder_speaker_slim_top_ring';cap.castShadow=true;cap.receiveShadow=true;root.add(cap);
  // One low-contrast line batch gives a woven grille impression without an image
  // texture, hundreds of separate meshes, shader animation or a runtime update.
  const vertices=[],radius=.0793,columns=48,rows=24,at=(angle,y)=>[Math.sin(angle)*radius,y,Math.cos(angle)*radius];
  for(let j=0;j<rows;j++){const y=-.126+j*.252/(rows-1);for(let i=0;i<columns;i++)vertices.push(...at(i*2*Math.PI/columns,y),...at((i+1)*2*Math.PI/columns,y));}
  for(let i=0;i<columns;i++){const angle=i*2*Math.PI/columns;vertices.push(...at(angle,-.126),...at(angle,.126));}
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  const grille=new T.LineSegments(geometry,new T.LineBasicMaterial({color:'#535d63',transparent:true,opacity:.22,depthWrite:false}));grille.name='cylinder_speaker_single_batch_fine_grille';root.add(grille);
  root.userData.cylinderSpeaker={...CYLINDER_SPEAKER,procedural:true};return root;
}
