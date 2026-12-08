/** A shallow side-facing storage bay, separate from stone-backed study shelving. */
export const SIDE_OPEN_BOOKCASE=Object.freeze({width:.6,height:2.4,depth:.34,front:'+z',drawerCount:3,openBays:3,closedTopHeight:.446});
export function createSideOpenBookcase(T,{color='#eae6dd'}={}){
 if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw new TypeError('Bookcase colour requires a hex value');
 const root=new T.Group(),body=new T.MeshStandardMaterial({color,roughness:.65,metalness:0}),reveal=new T.MeshStandardMaterial({color:'#77766d',roughness:.9}),books=new T.MeshStandardMaterial({color:'#ffffff',roughness:.92}),pages=new T.MeshStandardMaterial({color:'#dcd8cc',roughness:.92});
 body.name='side_open_adjustable_cabinet';body.userData.furnitureFinish=true;reveal.name='side_open_fixed_fine_reveals';reveal.userData.furnitureFinish=false;books.name='side_open_fixed_books';books.userData.furnitureFinish=false;pages.name='side_open_fixed_page_edges';pages.userData.furnitureFinish=false;
 const batch=(name,parts,material,geometry=new T.BoxGeometry(1,1,1))=>{const mesh=new T.InstancedMesh(geometry,material,parts.length),m=new T.Matrix4(),q=new T.Quaternion(),axis=new T.Vector3(0,0,1);parts.forEach((p,i)=>{q.setFromAxisAngle(axis,p.lean||0);m.compose(new T.Vector3(...p.p),q,new T.Vector3(...p.s));mesh.setMatrixAt(i,m);if(p.color)mesh.setColorAt(i,new T.Color(p.color));});mesh.name=name;mesh.instanceMatrix.needsUpdate=true;mesh.castShadow=true;mesh.receiveShadow=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();root.add(mesh);return mesh;};
 const levels=[.755,1.151,1.547,1.943],parts=[
  ...[-.289,.289].map(x=>({s:[.022,2.4,.34],p:[x,1.2,0]})),
  {s:[.556,2.356,.018],p:[0,1.2,-.161]},
  ...[.011,2.389].map(y=>({s:[.556,.022,.34],p:[0,y,0]})),
  // A full-depth closed upper cupboard, three shallow handleless drawers,
  // and three open shelves. All visible cabinet faces share the chosen finish.
  {s:[.55,.434,.018],p:[0,2.171,.161]},
  {s:[.55,.218,.018],p:[0,.135,.161]},
  ...[.375,.625].map(y=>({s:[.55,.238,.018],p:[0,y,.161]})),
  ...levels.map(y=>({s:[.556,.022,.322],p:[0,y,.009]}))
 ];
 batch('side_open_coloured_shell_shelves_and_fronts',parts,body);
 batch('side_open_recessed_drawer_reveals',[.25,.50,.75].map(y=>({s:[.554,.006,.008],p:[0,y,.154]})),reveal);
 const volumes=[],marks=[],palette=['#b9b7aa','#6b777d','#d9d1bb','#8b9693','#bca99a','#6e7974'];
 for(let level=0;level<3;level++){
  const base=levels[level]+.011;let x=-.232;
  for(let i=0;i<(level===0?8:11);i++){
   const w=.021+(i%4)*.003,h=.235+((i+level*2)%5)*.017,lean=i===6?.045:i===7?-.035:0,y=base+h/2,cx=x+w/2;
   volumes.push({s:[w,h,.17],p:[cx,y,-.025],color:palette[(i+level)%palette.length],lean});
   const offset=h/2-.01;marks.push({s:[w*.75,.005,1],p:[cx-Math.sin(lean)*offset,y+Math.cos(lean)*offset,.061],lean});
   if(i%3===0)marks.push({s:[w*.7,.004,1],p:[cx,y-.03,.061],lean});
   x+=w+.003;
  }
  if(level===0)for(let i=0;i<4;i++){const y=base+.012+i*.024,w=.15-(i%2)*.012;volumes.push({s:[w,.022,.17],p:[.16,y,-.025],color:palette[(i+2)%palette.length]});marks.push({s:[w*.9,.012,1],p:[.16,y,.061]});}
 }
 batch('side_open_independent_neutral_books',volumes,books);
 const pageEdges=batch('side_open_book_page_edges',marks,pages,new T.PlaneGeometry(1,1));pageEdges.castShadow=false;
 root.userData.sideOpenBookcase={...SIDE_OPEN_BOOKCASE,procedural:true,illustration:true};return root;
}
