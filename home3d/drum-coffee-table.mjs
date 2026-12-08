function coffeeStone(T) {
  const finish=m=>{
    m.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vCoffeeStone;').replace('#include <begin_vertex>','#include <begin_vertex>\nvCoffeeStone=position;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
varying vec3 vCoffeeStone;
float coffeeNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);vec4 h=fract(sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1,0),vec2(127.1,311.7)),dot(i+vec2(0,1),vec2(127.1,311.7)),dot(i+vec2(1,1),vec2(127.1,311.7))))*43758.5453);return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);}
`).replace('#include <color_fragment>',`#include <color_fragment>
        vec2 p=vCoffeeStone.xz;
        // A dominant metre-scale direction keeps each seam open. Small noise
        // bends and interrupts the seams without forming closed contour islands.
        float flow=p.x*2.2+p.y*0.7+(coffeeNoise(p*2.8)-0.5)*0.12+(coffeeNoise(p*9.3)-0.5)*0.018;
        float aa=max(fwidth(flow),0.0008);
        float vein=1.0-smoothstep(0.001,0.0025+aa*0.55,abs(fract(flow)-0.5));
        float breaks=smoothstep(0.22,0.46,coffeeNoise(p*7.1+vec2(3.7,9.1)));
        vein*=breaks*(1.0-smoothstep(0.04,0.16,aa));
        float branch=p.x*0.8-p.y*3.7+(coffeeNoise(p*3.4+vec2(4.3,1.7))-0.5)*0.07;
        float fine=1.0-smoothstep(0.0006,0.0015+max(fwidth(branch),0.0006)*0.45,abs(fract(branch)-0.5));
        fine*=smoothstep(0.56,0.75,coffeeNoise(p*4.1+9.2))*breaks;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.38),vein*0.32+fine*0.13);
      `);
    };m.customProgramCacheKey=()=> 'coffee-fine-stone-v3';
  };
  class Stone extends T.MeshPhysicalMaterial {constructor(){super({color:'#191c1c',roughness:.22,clearcoat:.45,clearcoatRoughness:.13});finish(this)}copy(source){super.copy(source);finish(this);return this}}
  return new Stone();
}
// Metre-scale pair or individual table. The spaces between the two tables
// remain empty geometry; the ordinary furniture parent owns picking and sizing.
export function createDrumCoffeePair(T,{topMaterial,variant='pair'}={}) {
  if(!['pair','main','side'].includes(variant))throw new TypeError('Unknown coffee table variant');
  const root=new T.Group(),main=variant!=='side',side=variant!=='main';
  const stone=topMaterial||coffeeStone(T);
  if(!topMaterial)stone.color.set('#191c1c');stone.name=topMaterial?'wood_coffee_pair_top':'stone_coffee_pair_top';
  stone.userData={...stone.userData,furnitureFinish:true,...(topMaterial?{}:{furnitureSurface:'coffee_stone'}),marbleBaseColor:stone.color.getHex()};
  const copper=main?new T.MeshStandardMaterial({name:'metal_coffee_pair_copper',color:'#8d5946',roughness:.28,metalness:.72}):null;
  const dark=side?new T.MeshStandardMaterial({name:'metal_coffee_pair_side',color:'#222426',roughness:.28,metalness:.68}):null;
  if(copper)copper.userData.furnitureFinish=false;if(dark)dark.userData.furnitureFinish=false;
  const cylinder=(name,r,h,material,x,y,z)=>{const n=new T.Mesh(new T.CylinderGeometry(r,r,h,64),material);n.name=name;n.position.set(x,y,z);n.castShadow=true;n.receiveShadow=true;root.add(n);return n;};
  if(main){
  cylinder('coffee_main_stone_top',.55,.028,stone,0,.366,0);
  cylinder('coffee_copper_drum',.325,.338,copper,0,.175,0);
  }
  if(side){
  cylinder('coffee_side_thin_top',.215,.018,stone,-.65,.526,.40);
  cylinder('coffee_side_offset_stem',.018,.501,dark,-.715,.2665,.40);
  cylinder('coffee_side_thin_foot',.19,.016,dark,-.715,.008,.40);
  }
  root.userData.coffeePair={mainDiameter:1.1,mainHeight:.38,sideDiameter:.43,sideHeight:.535,front:'-z'};
  return root;
}
