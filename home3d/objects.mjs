import {createCeilingPresenceSensor} from './ceiling-presence-sensor.mjs';
import {createXiaoaiSpeaker} from './xiaoai-speaker-visual.mjs';
import {createCylinderSpeaker} from './cylinder-speaker.mjs';
import {createPlumbedVacuumStation} from './plumbed-vacuum-station.mjs';
import {createMetalWrappedPier} from './metal-wrapped-pier.mjs';
import {createRecessedDownlights} from './recessed-downlight.mjs';
import {createDeskLampVisual} from './desk-lamp-visual.mjs';
import {createC6WiCamera} from './camera-c6wi.mjs';
import {createRecessedLightRow} from './recessed-light-row.mjs';
import {createSmartPlugVisual,syncSmartPlugVisual,smartPlugOn,SMART_PLUG_BODIES} from './smart-plug-visual.mjs';
import {attachDecorativeLightFixtures} from './decorative-light-fixtures.mjs';
import {createWallTowelRack} from './bathroom-accessories.mjs';
import {createVacuumVisual,VACUUM_BODY} from './vacuum-visual.mjs';
import {createDryingRackVisual,syncDryingRack} from './drying-rack.mjs';
import * as THREE from "/vendor/three/three.module.min.js";
import { deviceVisualKind,modelAxisScale,resolvedDeviceModel } from './device-presentation.mjs';
import { coverState,isCurtainEntity,coverVisualStyle,coverMotionEvidence } from './cover-state.mjs';
import {createTelevisionScreen,tickTelevisionScreen} from './television-screen.mjs';
import {createApplianceVisual,tickApplianceVisual} from './device-visual-motion.mjs';
import {createChaiseSofa,roundedBox} from './chaise-sofa.mjs';
import {createDrumCoffeePair} from './drum-coffee-table.mjs';
import {createAngledSofa} from './angled-sofa.mjs';
import {createMediaWall} from './media-wall.mjs';
import {createSoftFurniture} from './soft-furnishings.mjs';
import {createBedroomBed} from './bedroom-furnishings.mjs';
import {PHOTO_FURNITURE,createPhotoFurniture} from './photo-furnishings.mjs';
import {syncFurnitureFixedParts} from './furniture-fixed-parts.mjs';
export {syncFurnitureFixedParts};
import {createUtilityCabinet} from './utility-cabinet.mjs';
import {createDisplayCabinet} from './display-cabinet.mjs';
import {createStackedWasher,createLaundryCabinet,createLaundryAppliance,createLaundryTowerCabinet,createTallStorageCabinet} from './laundry-furnishings.mjs';
import {createDecorativeLight,syncDecorativeLight} from './decorative-lights.mjs';
import {syncLightDiffuser} from './lighting.mjs';
import {createCentralAir,syncCentralAir} from './central-air.mjs';
const palette = {
  light: 0xffd482,
  cover: 0x8cb5ff,
  climate: 0x74d9ef,
  fan: 0x75e4c1,
  media_player: 0xb6a1ff,
  switch: 0x78d7c0,
  sensor: 0xf2ba86,
  binary_sensor: 0xf2ba86,
  camera: 0xf1f0eb,
  recessed_light_row:0xffd482,corner_strip_light:0xffd482,paired_pendant_light:0xffd482,paired_flat_pendant_light:0xffd482,twin_recessed_light:0xffd482,flush_disc_light:0xffd482,ceiling_light:0xffd482,downlight:0xffd482,strip_light:0xffd482,floor_lamp:0xffd482,
  wall_light:0xffd482,desk_lamp:0xffd482,linear_pendant:0xffd482,panel_light:0xffd482,chandelier:0xffd482,spotlight:0xffd482,
  roller_blind:0x8cb5ff,sheer_curtain:0xf6f4ef,tower_ac:0x74d9ef,ceiling_fan:0x75e4c1,speaker:0xb6a1ff,
};
// Local procedural stone: stable metre-space veins, no image download or canvas allocation.
function configureMarble(material) {
  material.userData.furnitureSurface='marble';
  material.userData.marbleBaseColor ??= material.color.getHex();
  material.onBeforeCompile=shader=>{
    shader.uniforms ||= {};
    shader.uniforms.h3StoneBase={value:new THREE.Color(material.userData.marbleBaseColor)};
    shader.uniforms.h3MediaWallStone={value:material.userData.mediaWallStone===true?1:0};
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vH3Stone;\nvarying vec3 vH3StoneNormal;').replace('#include <begin_vertex>','#include <begin_vertex>\nvH3Stone=position;\nvH3StoneNormal=normal;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 vH3Stone;
      varying vec3 vH3StoneNormal;
      uniform vec3 h3StoneBase;
      uniform float h3MediaWallStone;
      float h3StoneNoise(vec2 p){
        vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
        vec4 n=sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1.0,0.0),vec2(127.1,311.7)),dot(i+vec2(0.0,1.0),vec2(127.1,311.7)),dot(i+vec2(1.0),vec2(127.1,311.7))))*43758.5453;
        n=fract(n);return mix(mix(n.x,n.y,f.x),mix(n.z,n.w,f.x),f.y);
      }`).replace('#include <color_fragment>',`#include <color_fragment>
      vec3 plane=abs(normalize(vH3StoneNormal));
      vec2 stone=plane.y>=plane.x&&plane.y>=plane.z?vH3Stone.xz:plane.z>=plane.x?vH3Stone.xy:vH3Stone.zy;
      if(h3MediaWallStone>.5){
        // Nested half-metre, 15-cm and 3-cm mineral distortions break up
        // the strata into jagged layers rather than smooth repeating waves.
        vec2 coarseWarp=vec2(h3StoneNoise(stone*2.0),h3StoneNoise(stone*2.0+vec2(7.3,2.1)))-.5;
        vec2 mineral=stone+coarseWarp*.44;
        float grain15=h3StoneNoise(mineral*6.6667);
        vec2 fractured=mineral+vec2(grain15-.5,h3StoneNoise(mineral*6.6667+vec2(3.1,8.7))-.5)*.17;
        float grain3=h3StoneNoise(fractured*33.3333);
        float fold=h3StoneNoise(mineral*1.15)*.64+grain15*.28+grain3*.12;
        float flow=fractured.y*1.5+fractured.x*.43+sin(fractured.x*1.45+fold*2.0)*.37+fold;
        float ribbon=.5+.5*sin(flow*6.2831853);
        float broad=smoothstep(.28,.67,ribbon);
        float chalk=smoothstep(.68,.91,ribbon+grain3*.18)*.56;
        float seam=1.0-smoothstep(.009,.043,abs(fract(flow+grain3*.13)-.48));
        float darkVein=1.0-smoothstep(.012,.055,abs(fract(flow*2.17+grain15*.31+grain3*.12)-.52));
        float broken=step(.39,h3StoneNoise(fractured*vec2(19.0,7.0)));
        float striation=(1.0-smoothstep(.015,.085,abs(fract(flow*8.0+grain3*.55)-.5)))*broken;
        float fine=h3StoneNoise(fractured*91.0);
        float shade=clamp(dot(diffuseColor.rgb,vec3(.2126,.7152,.0722))/max(.001,dot(h3StoneBase,vec3(.2126,.7152,.0722))),0.0,1.0);
        vec3 gray=h3StoneBase*(.55+broad*.49)*( .79+grain3*.36+fine*.12);
        vec3 chalkWhite=mix(h3StoneBase,vec3(.79,.80,.79),.72);
        vec3 folded=mix(gray,chalkWhite,clamp(chalk+seam*.62+striation*.29,0.0,.9));
        folded=mix(folded,h3StoneBase*.38,darkVein*.61);
        diffuseColor.rgb=folded*shade;
      }else{
      float turbulence=h3StoneNoise(stone*3.0)*.42+h3StoneNoise(stone*9.0)*.12+h3StoneNoise(stone*25.0)*.04;
      float path=stone.x*1.8+stone.y*.75+turbulence;
      float vein=1.0-smoothstep(.005,.023,abs(fract(path)-.5));
      float branch=(1.0-smoothstep(.004,.016,abs(fract(stone.x*2.3-stone.y*.9+turbulence*.7)-.5)))*smoothstep(.5,.85,h3StoneNoise(stone*2.1));
      float cloud=h3StoneNoise(stone*6.0);
      float lightStone=smoothstep(.08,.3,dot(h3StoneBase,vec3(.2126,.7152,.0722)));
      diffuseColor.rgb*=.95+cloud*.05;
      float shade=clamp(dot(diffuseColor.rgb,vec3(.2126,.7152,.0722))/max(.001,dot(h3StoneBase,vec3(.2126,.7152,.0722))),0.0,1.0);
      vec3 mineral=mix(vec3(.58,.56,.51)*shade,diffuseColor.rgb*.65,lightStone);
      diffuseColor.rgb=mix(diffuseColor.rgb,mineral,clamp(vein*.52+branch*.18,0.0,.7));
      }
    `);
  };
  material.customProgramCacheKey=()=> 'h3-marble-v4';
  return material;
}
// Lighting and cutaway views clone materials; preserve the finish through every clone.
class MarbleTableMaterial extends THREE.MeshPhysicalMaterial {
  constructor(parameters){super(parameters);configureMarble(this);}
  copy(source){super.copy(source);configureMarble(this);return this;}
}
function marbleMaterial() {
  return new MarbleTableMaterial({color:0xe9e8e4,roughness:.26,metalness:0,clearcoat:.32,clearcoatRoughness:.20});
}
export function appearanceColor(entityId, appearance) {
  if(appearance?.color)return appearance.color;
  let model;try{model=globalThis.HomeObjectAppearance?.deviceModel?.(appearance);}catch{}
  model ??=appearance?.model;
  const domain=model && model!=="auto"?model:entityId.split(".")[0];
  return "#"+(Object.hasOwn(palette,domain)?palette[domain]:0x9daebc).toString(16).padStart(6,"0");
}
/** One merged top-view glyph, so compact devices stay recognizable without extra draw calls. */
function deviceGlyph(kind, radius, color) {
  const segments = [];
  const line = (x1,z1,x2,z2) => segments.push([x1,z1,x2,z2]);
  const path = (points, closed=false) => {
    for(let i=1;i<points.length;i++)line(...points[i-1],...points[i]);
    if(closed)line(...points.at(-1),...points[0]);
  };
  const circle = (x,z,r,start=0,end=Math.PI*2) => {
    const points = Array.from({length:17},(_,i) => [x+Math.cos(start+(end-start)*i/16)*r,z+Math.sin(start+(end-start)*i/16)*r]);
    path(points);
  };
  const rect = (x,z,w,h) => path([[x,z],[x+w,z],[x+w,z+h],[x,z+h]],true);
  if(kind==='light') {
    circle(0,-.18,.48,Math.PI*.9,Math.PI*2.1);path([[-.46,-.03],[-.26,.35],[.26,.35],[.46,-.03]]);
    line(-.25,.55,.25,.55);line(-.18,.75,.18,.75);
    for(const [x,z] of [[-.75,-.55],[0,-.95],[.75,-.55]])line(x*.77,z*.77,x,z);
  } else if(kind==='climate') {
    for(let i=0;i<3;i++) {
      const a=i*Math.PI/3,x=Math.cos(a)*.82,z=Math.sin(a)*.82;line(-x,-z,x,z);
      for(const sign of [-1,1])for(const side of [-1,1]) {
        const bx=x*sign,bz=z*sign;
        line(bx,bz,bx*.62-Math.sin(a)*.2*side,bz*.62+Math.cos(a)*.2*side);
      }
    }
  } else if(kind==='airer') {
    rect(-.8,-.7,1.6,.2);line(-.6,-.5,-.6,.3);line(.6,-.5,.6,.3);line(-.8,.35,.8,.35);path([[-.4,.35],[-.55,.7],[-.05,.7],[-.2,.35]]);
  } else if(kind==='cover') {
    rect(-.8,-.7,1.6,1.4);line(-.75,-.43,.75,-.43);
    path([[-.35,-.42],[-.6,.5],[-.08,.5],[0,-.42],[.08,.5],[.6,.5],[.35,-.42]]);
  } else if(kind==='opening') {
    rect(-.65,-.85,1.3,1.7);line(-.45,-.65,-.45,.65);line(.3,.05,.45,.05);
  } else if(kind==='fan') {
    circle(0,0,.14);
    for(let i=0;i<3;i++) {
      const a=i*Math.PI*2/3,c=Math.cos(a),s=Math.sin(a);
      path([[.16,-.08],[.75,-.3],[.8,.1],[.2,.2]].map(([x,z])=>[x*c-z*s,x*s+z*c]),true);
    }
  } else if(kind==='camera') {
    rect(-.72,-.47,1.12,.94);path([[.4,-.25],[.85,-.53],[.85,.53],[.4,.25]]);circle(-.2,0,.22);
  } else if(kind==='switch') {
    circle(0,0,.7,-Math.PI*.3,Math.PI*1.3);line(0,-.85,0,0);
  } else if(kind==='media') {
    rect(-.8,-.62,1.6,1.05);line(0,.43,0,.72);line(-.4,.75,.4,.75);path([[-.17,-.35],[.3,-.1],[-.17,.16]],true);
  } else if(['presence','motion'].includes(kind)) {
    circle(0,-.48,.18);path([[0,-.28],[0,.22],[-.35,.7]]);line(0,.22,.4,.7);
    if(kind==='motion'){line(-.7,-.3,-.4,-.3);line(-.85,0,-.4,0);line(-.7,.3,-.4,.3);}
    else {circle(0,0,.88,-.65,.65);circle(0,0,.88,Math.PI-.65,Math.PI+.65);}
  } else if(kind==='temperature') {
    circle(0,.46,.28);path([[-.15,.22],[-.15,-.7],[.15,-.7],[.15,.22]]);line(0,-.4,0,.45);
  } else if(kind==='humidity') {
    path([[0,-.85],[-.55,.05],[-.5,.55],[0,.82],[.5,.55],[.55,.05],[0,-.85]]);line(-.15,.4,.15,.1);
  } else if(kind==='fridge') {
    rect(-.56,-.85,1.12,1.7);line(-.56,-.2,.56,-.2);line(-.3,-.6,-.3,-.35);line(-.3,.05,-.3,.45);
  } else if(kind==='washer') {
    rect(-.72,-.78,1.44,1.56);circle(0,.16,.44);line(-.65,-.43,.65,-.43);line(.25,-.6,.45,-.6);
  } else if(kind==='vacuum') {
    circle(0,0,.76);circle(0,-.2,.23);line(-.35,.45,.35,.45);
  } else if(kind==='sensor') {
    rect(-.62,-.62,1.24,1.24);circle(0,0,.3);line(-.85,0,-.62,0);line(.62,0,.85,0);
  } else path([[0,-.8],[.7,0],[0,.8],[-.7,0]],true);
  const vertices = [],scale=radius*.74,half=radius*.065,y=radius*.15;
  for(const [ax,az,bx,bz] of segments) {
    const x1=ax*scale,z1=az*scale,x2=bx*scale,z2=bz*scale,len=Math.hypot(x2-x1,z2-z1);
    if(!len)continue;
    const dx=-(z2-z1)/len*half,dz=(x2-x1)/len*half;
    for(const [x,z] of [[x1-dx,z1-dz],[x1+dx,z1+dz],[x2+dx,z2+dz],[x1-dx,z1-dz],[x2+dx,z2+dz],[x2-dx,z2-dz]])vertices.push(x,y,z);
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide}));
  mesh.userData.deviceGlyph=kind;
  return mesh;
}
function compactDevice(entity, placement, options, on, color) {
  const group=new THREE.Group(),visual=deviceVisualKind(entity,placement);
  const radius=options.markerOnly ? Math.max(.018,Math.min(.09,options.markerRadius||.06)) : .12;
  const base=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,radius*.2,16),
    new THREE.MeshStandardMaterial({color:0x1c2b35,emissive:color,emissiveIntensity:on ? .14 : 0,roughness:.7}));
  const glyph=deviceGlyph(visual.kind,radius,on?color:0xc0c9cf);
  const hit=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.12,radius*1.6),8,6),new THREE.MeshBasicMaterial({visible:false}));
  group.add(base,glyph,hit);group.position.set(placement.x,placement.y,placement.z);
  group.rotation.y=(placement.rotation||0)*Math.PI/180;
  group.userData={type:'device',id:entity.entity_id,on,color,hit,markerOnly:options.markerOnly===true,
    visualKind:visual.kind,visualLabel:visual.label};
  return group;
}
function buildCover(group,entity,kind,color,customColor,previousFraction,options={}) {
  const state=coverState(entity),roller=kind==='roller_blind',sheer=kind==='sheer_curtain';
  // Three centimetres is a physical rail-end allowance, not a scaled fabric gap.
  const axisX=Number.isFinite(options.axisX)&&options.axisX>0?options.axisX:1,sideExtent=roller?.39:.42-.03/axisX;
  const frameMaterial=new THREE.MeshStandardMaterial({color:0xe1e5e3,roughness:.56,metalness:.2});
  const fabricMaterial=new THREE.MeshStandardMaterial({color:customColor?color:sheer?0xf6f4ef:0xb8c7cf,roughness:sheer?1:.95,metalness:0,side:THREE.DoubleSide,
    transparent:sheer,opacity:sheer?.82:1,depthWrite:!sheer,vertexColors:!roller});
  const box=(width,height,depth,x,y,z,material)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,height,depth),material);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);return mesh};
  // The room owns its window. Side-drawn layers add only their own rail and
  // fabric, so a sheer and an opaque device can share an actual window.
  if(roller){
    const glassMaterial=new THREE.MeshStandardMaterial({color:state.available?0x7d9daa:0x727d85,roughness:.5,metalness:.1,transparent:true,opacity:.42});
    box(.8,.78,.012,0,0,-.02,glassMaterial);
    for(const x of [-.398,.398])box(.026,.82,.055,x,0,0,frameMaterial);
    for(const y of [-.405,.405])box(.82,.024,.055,0,y,0,frameMaterial);
    box(.014,.79,.018,0,0,-.012,frameMaterial);
  }
  const railY=roller?.433:.442;box(.84,.034,roller?.08:.10,0,railY,0,frameMaterial);
  const panels=[];
  const makeFabric=()=>{
    const geometry=new THREE.PlaneGeometry(1,.8,roller?24:64,roller?2:8),positions=geometry.attributes.position;
    for(let i=0;i<positions.count;i++){
      const x=positions.getX(i),y=positions.getY(i);
      // Fixed-depth pleats gather more closely as the reported opening grows.
      // A small vertical variation softens the hanging fabric without changing
      // its physical envelope or inventing movement between HA reports.
      const amplitude=roller?.009:(sheer?.012:.018)*(.86+.14*(.4-y)/.8);
      positions.setZ(i,Math.cos((x+.5)*Math.PI*(roller?12:16))*amplitude);
    }
    if(!roller){
      // Subtle woven variation remains local geometry: no image fetch, texture
      // allocation or extra mesh, and compressed pleats retain their shading.
      const colors=new Float32Array(positions.count*3);
      for(let i=0;i<positions.count;i++){const x=positions.getX(i),y=positions.getY(i),tone=.965+.025*Math.cos((x+.5)*Math.PI*32)*Math.cos((y+.4)*Math.PI*10);colors.set([tone,tone,tone],i*3);}
      geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
    }
    geometry.computeVertexNormals();
    const mesh=new THREE.Mesh(geometry,fabricMaterial);mesh.position.z=roller?.016:.025;mesh.castShadow=!sheer;mesh.receiveShadow=true;mesh.userData.coverFabric=true;group.add(mesh);panels.push(mesh);return mesh;
  };
  if(roller){
    const panel=makeFabric();panel.scale.x=.78;
  }else {makeFabric();makeFabric();panels[0].scale.x=panels[1].scale.x=sideExtent;panels[0].position.x=-sideExtent/2;panels[1].position.x=sideExtent/2;}
  // Dashed translucent fabric illustrates direction only. The solid panels keep
  // their reported dimensions, even when HA sends only opening plus a stale 0%.
  const motionMaterial=new THREE.MeshStandardMaterial({color:customColor?color:0x8ec7bd,roughness:1,
    side:THREE.DoubleSide,transparent:true,opacity:0,depthWrite:false});
  const motionLine=new THREE.LineDashedMaterial({color:0x8fe9d1,dashSize:.025,gapSize:.015,transparent:true,opacity:0,depthWrite:false});
  const motionPanels=panels.map(panel=>{
    const cue=new THREE.Group(),cloth=new THREE.Mesh(panel.geometry,motionMaterial);
    const outline=new THREE.LineSegments(new THREE.EdgesGeometry(panel.geometry,35),motionLine);outline.computeLineDistances();
    cue.add(cloth,outline);cue.scale.copy(panel.scale);cue.position.copy(panel.position);cue.position.z+=.006;
    cue.visible=false;cue.userData.motionIllustration=true;group.add(cue);return cue;
  });
  // Unknown is an explicit question mark, never an invented half-open curtain.
  const unknown=new THREE.Group(),lineMaterial=new THREE.LineBasicMaterial({color:0xaebbc2});
  const curve=[[-.065,.105],[0,.14],[.065,.105],[.065,.055],[0,.015],[0,-.045]].map(([x,y])=>new THREE.Vector3(x,y,.026));
  unknown.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve),lineMaterial));
  const dot=new THREE.Mesh(new THREE.SphereGeometry(.009,6,4),new THREE.MeshBasicMaterial({color:0xaebbc2}));dot.position.set(0,-.09,.026);unknown.add(dot);group.add(unknown);
  const indicator=new THREE.Mesh(new THREE.SphereGeometry(.014,8,5),new THREE.MeshBasicMaterial({color:0x7be1bd}));indicator.position.set(0,railY,.02);group.add(indicator);
  const createdAt=Number.isFinite(options.now)?options.now:Date.now();
  const display={kind,state,panels,unknown,indicator,motionPanels,motionMaterial,motionLine,entity,createdAt,
    sideExtent,bundleWidth:sheer?.0624:.0858,motionMaxAgeMs:options.motionMaxAgeMs,motionIllustration:false,motionLabel:'运动示意',phase:0,displayFraction:state.fraction,
    from:state.known&&Number.isFinite(previousFraction)?Math.max(0,Math.min(1,previousFraction)):state.fraction,
    target:state.fraction,elapsed:0,duration:.28};
  display.displayFraction=display.from;
  display.apply=fraction=>{
    unknown.visible=!state.known;
    panels.forEach(panel=>{panel.visible=state.known});
    if(state.known){
      if(roller){const length=.025+.775*(1-fraction);panels[0].scale.y=length/.8;panels[0].position.y=.4-length/2;}
      else {const width=display.bundleWidth+(display.sideExtent-display.bundleWidth)*(1-fraction);panels[0].scale.x=width;panels[1].scale.x=width;panels[0].position.x=-display.sideExtent+width/2;panels[1].position.x=display.sideExtent-width/2;}
    }
    indicator.visible=Boolean(state.movement);
  };
  display.apply(display.displayFraction);group.userData.coverDisplay=display;
}
/** Solid fabric follows reported targets; a separate cue never writes a percentage. */
export function createCameraVisual({style='standard',color}={}) {
  if(style==='c6wi')return createC6WiCamera(THREE,{color});
  color??=0xf1f0eb;
  const root=new THREE.Group();
  const shell=new THREE.MeshStandardMaterial({color,roughness:.37,metalness:0});
  const rubber=new THREE.MeshStandardMaterial({color:0x202326,roughness:.73,metalness:0});
  const bezel=new THREE.MeshStandardMaterial({color:0x11181e,roughness:.26,metalness:.25});
  const glass=new THREE.MeshPhysicalMaterial({color:0x09212b,roughness:.1,metalness:.35,clearcoat:1,clearcoatRoughness:.08});
  const steel=new THREE.MeshStandardMaterial({color:0x69727a,roughness:.28,metalness:.7});
  const mesh=(geometry,material,x=0,y=0,z=0,name='')=>{const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.name=name;m.castShadow=true;m.receiveShadow=true;root.add(m);return m;};
  const ball=(r,material,x,y,z,sx=1,sy=1,sz=1,name='')=>{const m=mesh(new THREE.SphereGeometry(r,24,16),material,x,y,z,name);m.scale.set(sx,sy,sz);return m;};
  const disc=(r,h,material,x,y,z,name='')=>{const m=mesh(new THREE.CylinderGeometry(r,r,h,24),material,x,y,z,name);m.rotation.x=Math.PI/2;return m;};
  const box=(w,h,d,material,x,y,z,name='')=>mesh(new THREE.BoxGeometry(w,h,d),material,x,y,z,name);
  const lens=(x,y,z,r)=>{
    disc(r*1.36,.0025,rubber,x,y,z,'lens_gasket');disc(r*1.16,.003,steel,x,y,z+.0018,'lens_metal_ring');
    disc(r,.003,bezel,x,y,z+.003,'lens_barrel');disc(r*.78,.0015,glass,x,y,z+.005,'optical_glass');
    disc(r*.35,.001,bezel,x,y,z+.006,'lens_aperture');
    ball(r*.11,glass,x-r*.28,y+r*.28,z+.0065,1,1,.25,'lens_reflection');
  };
  const ir=(x,y,z,r=.0021)=>disc(r,.001,bezel,x,y,z,'infrared_window');
  if(style==='bullet'){
    // Weather housing, rain hood, recessed lens and an articulated mounting foot.
    const housing=disc(.035,.12,shell,0,.013,0,'bullet_housing');
    const hood=mesh(new THREE.CylinderGeometry(.037,.037,.096,24,1,true,0,Math.PI),shell,0,.013,.018,'rain_hood');hood.rotation.x=Math.PI/2;hood.rotation.z=Math.PI;
    disc(.031,.003,rubber,0,.013,.062,'bullet_face');lens(0,.013,.065,.012);
    for(const a of [-2.3,-.84,.84,2.3])ir(Math.sin(a)*.024,.013+Math.cos(a)*.024,.065);
    ball(.011,rubber,0,-.027,-.027);box(.016,.04,.016,shell,0,-.052,-.027,'mount_arm');
    const foot=mesh(new THREE.CylinderGeometry(.028,.028,.008,24),shell,0,-.076,-.027,'mount_base');
    for(const x of [-.018,.018])mesh(new THREE.CylinderGeometry(.002,.002,.001,8),steel,x,-.0715,-.027,'mount_screw');
  }else if(style==='dome'){
    mesh(new THREE.CylinderGeometry(.058,.054,.014,32),shell,0,.041,0,'ceiling_mount');
    const cover=mesh(new THREE.SphereGeometry(.049,24,16,0,Math.PI*2,Math.PI/2,Math.PI/2),bezel,0,.034,0,'dome_cover');cover.scale.y=.06414/.049;
    disc(.034,.003,rubber,0,.006,.037,'dome_face');lens(0,.006,.041,.0125);
    ir(-.023,.006,.041);ir(.023,.006,.041);
    for(const x of [-.039,.039])disc(.002,.001,steel,x,.038,.035,'housing_screw');
  }else if(style==='compact'){
    const shape=new THREE.Shape(),w=.065,h=.073,r=.012;
    shape.moveTo(-w/2+r,-h/2);shape.lineTo(w/2-r,-h/2);shape.quadraticCurveTo(w/2,-h/2,w/2,-h/2+r);shape.lineTo(w/2,h/2-r);shape.quadraticCurveTo(w/2,h/2,w/2-r,h/2);shape.lineTo(-w/2+r,h/2);shape.quadraticCurveTo(-w/2,h/2,-w/2,h/2-r);shape.lineTo(-w/2,-h/2+r);shape.quadraticCurveTo(-w/2,-h/2,-w/2+r,-h/2);
    const body=mesh(new THREE.ExtrudeGeometry(shape,{depth:.018,bevelEnabled:true,bevelSegments:2,steps:1,bevelSize:.002,bevelThickness:.002}),shell,0,.013,-.01,'compact_shell');
    disc(.023,.002,bezel,0,.019,.011,'compact_face');lens(0,.019,.013,.0105);
    ir(-.018,-.008,.011);ir(.018,-.008,.011);ir(0,-.021,.012,.0012);
    box(.01,.025,.012,shell,0,-.036,-.002,'compact_stem');
    mesh(new THREE.CylinderGeometry(.034,.034,.006,24),shell,0,-.051,0,'compact_base');
  }else{
    // C6 reference envelope: 100 × 100 × 96.5 mm. Rounded shell and dark tilt face.
    mesh(new THREE.CylinderGeometry(.044,.046,.0115,32),shell,0,-.0425,0,'c6_base');
    mesh(new THREE.CylinderGeometry(.043,.043,.0015,32),rubber,0,-.0358,0,'pan_seam');
    ball(.05,shell,0,.00325,0,1,.9,1,'c6_shell');
    ball(.037,bezel,0,.008,.041,1,1,.49,'tilt_face');
    lens(0,.009,.0595,.0115);
    ir(-.022,.009,.056,.0023);ir(.022,.009,.056,.0023);ir(0,-.016,.0557,.0011);
    for(let i=0;i<5;i++)box(.0011,.007,.0012,rubber,(i-2)*.0035,-.024,-.046,'speaker_vent');
    box(.012,.005,.0015,rubber,0,-.032,-.045,'power_port');
  }
  if(!['bullet','dome','compact'].includes(style)){const bounds=new THREE.Box3().setFromObject(root),depth=bounds.max.z-bounds.min.z;root.scale.z=.1/depth;root.position.z=-(bounds.min.z+bounds.max.z)/2*root.scale.z;}
  const used=new Set();root.traverse(n=>{if(n.material)used.add(n.material);});for(const material of [shell,rubber,bezel,glass,steel])if(!used.has(material))material.dispose();
  root.userData.cameraStyle=['bullet','dome','compact'].includes(style)?style:'standard';root.userData.cameraReference=root.userData.cameraStyle==='standard'?'C6 form reference':null;
  return root;
}

export function tickDeviceVisual(object,delta,{reduced=false,now=Date.now(),positionDelta=delta,active=true,animate=true}={}) {
  const power=object?.userData?.powerDisplay;if(power)return syncSmartPlugVisual(power,power.entity);
  const airer=object?.userData?.airerDisplay;
  if(airer)return syncDryingRack(airer,airer.entity,{delta,reduced,now,active,animate});
  const lamp=object?.userData?.lampDisplay;
  const central=object?.userData?.centralAirDisplay;
  if(central)return syncCentralAir(central,central.entity,{delta,reduced,now,active,animate});
  if(lamp)return lamp.decorativeRoot?syncDecorativeLight(lamp.decorativeRoot,lamp.entity,{allowMappedSwitch:lamp.allowMappedSwitch===true}):syncLightDiffuser(lamp.material,lamp.entity,{allowMappedSwitch:lamp.allowMappedSwitch===true});
  const appliance=object?.userData?.applianceDisplay;
  if(appliance)return tickApplianceVisual(appliance,delta,{reduced,now,active,animate});
  const television=object?.userData?.televisionDisplay;
  if(television)return tickTelevisionScreen(television,delta,{reduced,now,active,animate});
  const cover=object?.userData?.coverDisplay;if(!cover)return false;
  const step=Number.isFinite(delta)?Math.max(0,Math.min(.1,delta)):0;
  if(cover.state.known&&cover.displayFraction!==cover.target){
    const elapsedStep=Number.isFinite(positionDelta)?Math.max(0,positionDelta):step;
    cover.elapsed=Math.max(cover.elapsed+elapsedStep,Math.max(0,now-cover.createdAt)/1000);
    const t=reduced?1:Math.min(1,cover.elapsed/cover.duration),ease=1-Math.pow(1-t,3);
    cover.displayFraction=t===1?cover.target:cover.from+(cover.target-cover.from)*ease;cover.apply(cover.displayFraction);
  }
  const evidence=coverMotionEvidence(cover.entity,{now,startedAt:cover.createdAt,maxAgeMs:cover.motionMaxAgeMs});
  cover.motionIllustration=evidence.active&&!reduced;
  cover.motionPanels.forEach(panel=>{panel.visible=cover.motionIllustration;});
  cover.indicator.visible=evidence.active;
  if(cover.motionIllustration){
    cover.phase+=step*.8;const cycle=cover.phase%1,fade=Math.sin(Math.PI*cycle),direction=cover.state.movement==='opening'?-1:1;
    cover.motionMaterial.opacity=.32*fade;cover.motionLine.opacity=.8*fade;
    if(cover.kind==='roller_blind'){
      const base=cover.state.known?cover.panels[0].scale.y*.8:.3,length=Math.max(.025,Math.min(.8,base+direction*.12*cycle));
      const panel=cover.motionPanels[0];panel.scale.set(.78,length/.8,1);panel.position.y=.4-length/2;
    }else {
      const base=cover.state.known?cover.panels[0].scale.x:.2,width=Math.max(cover.bundleWidth,Math.min(cover.sideExtent,base+direction*.065*cycle));
      cover.motionPanels.forEach((panel,index)=>{panel.scale.x=width;panel.position.x=index===0?-cover.sideExtent+width/2:cover.sideExtent-width/2;});
    }
    const travel=cycle*.64-.32;cover.indicator.position.x=cover.state.movement==='opening'?travel:-travel;
  }else {cover.motionMaterial.opacity=0;cover.motionLine.opacity=0;cover.indicator.position.x=0;}
  return true;
}
// Neutral wall/desk display-speaker housing. No screen capture, media texture or inferred UI.
export function createSmartDisplayVisual(color){
  const root=new THREE.Group(),body=new THREE.MeshStandardMaterial({color:color||'#151819',roughness:.72,metalness:.05}),glass=new THREE.MeshStandardMaterial({color:'#253944',roughness:.28,metalness:.05}),grille=new THREE.MeshStandardMaterial({color:'#111516',roughness:.94,metalness:0}),recess=new THREE.MeshStandardMaterial({color:'#070a0b',roughness:1,metalness:0});
  body.name='smart_display_adjustable_housing';body.userData.furnitureFinish=true;
  glass.name='smart_display_fixed_neutral_glass';grille.name='smart_display_fixed_grille';recess.name='smart_display_fixed_recesses';
  const housing=new THREE.Mesh(roundedBox(THREE,.26,.26,.041,.012),body);housing.position.z=-.002;housing.name='smart_display_rounded_body';root.add(housing);
  const w=.23,h=.15,r=.008,shape=new THREE.Shape();
  shape.moveTo(-w/2+r,-h/2);shape.lineTo(w/2-r,-h/2);shape.quadraticCurveTo(w/2,-h/2,w/2,-h/2+r);shape.lineTo(w/2,h/2-r);shape.quadraticCurveTo(w/2,h/2,w/2-r,h/2);shape.lineTo(-w/2+r,h/2);shape.quadraticCurveTo(-w/2,h/2,-w/2,h/2-r);shape.lineTo(-w/2,-h/2+r);shape.quadraticCurveTo(-w/2,-h/2,-w/2+r,-h/2);
  const screen=new THREE.Mesh(new THREE.ShapeGeometry(shape,6),glass);screen.position.set(0,.035,.0225);screen.name='smart_display_static_neutral_screen';screen.userData.content='neutral schematic surface';root.add(screen);
  const lower=new THREE.Mesh(new THREE.BoxGeometry(.23,.065,.003),grille);lower.position.set(0,-.079,.0205);lower.name='smart_display_lower_speaker_grille';root.add(lower);
  const slots=new THREE.InstancedMesh(new THREE.BoxGeometry(.214,.001,.001),recess,12),matrix=new THREE.Matrix4();
  for(let i=0;i<12;i++){matrix.makeTranslation(0,-.106+i*.0049,.022);slots.setMatrixAt(i,matrix);}slots.name='smart_display_speaker_slots';slots.instanceMatrix.needsUpdate=true;slots.computeBoundingBox();slots.computeBoundingSphere();root.add(slots);
  root.traverse(node=>{if(node.isMesh){node.castShadow=true;node.receiveShadow=true;}});
  root.userData.smartDisplay={width:.26,height:.26,depth:.045,front:'+z',centered:true,neutralScreen:true};return root;
}
// Metre-scale procedural camera housings. No brand assets, status inference or PTZ commands.
export function deviceObject(entity, placement, simple = false, options = {}) {
  const domain = resolvedDeviceModel(entity,placement),
    group = new THREE.Group(),
    on = Object.hasOwn(SMART_PLUG_BODIES,domain)?smartPlugOn(entity):entity.entity_id.split(".")[0] !== "sensor" && entity.available !== false && entity.stateObservation?.status !== 'stale' && !['off','false','0','closed','paused','idle','standby','unavailable','unknown',
      'none','null','','clear','not detected','no one','无人'].includes(String(entity.state ?? '').trim().toLowerCase()),
    color = Number.parseInt(appearanceColor(entity.entity_id,placement.appearance).slice(1),16);
  let allowMappedSwitch=false;try{allowMappedSwitch=entity.entity_id.startsWith('switch.')&&globalThis.HomeObjectAppearance.normalizeDevice(placement.appearance).type==='light';}catch{}
  if (options.markerOnly || simple) return compactDevice(entity,placement,options,on,color);
  const appliance=createApplianceVisual(entity,domain,{style:placement.appearance?.style,color,customColor:Boolean(placement.appearance?.color),now:options.now??Date.now(),maxAgeMs:options.motionMaxAgeMs??60000});
  if(['drying_rack','concealed_drying_rack'].includes(domain)){const rack=createDryingRackVisual(THREE,{entity,lightEntity:options.airerLightEntity,liftMapping:placement.airer?.liftMapping??(entity.coverSemantics?.positionDirection==='down'?'open_down':'open_up'),commandMapping:placement.airer?.commandMapping??(entity.coverSemantics?.openDirection==='down'?'open_down':'open_up'),previousFraction:options.previousAirerFraction,now:options.now??Date.now(),maxAgeMs:options.motionMaxAgeMs??60000,color:placement.appearance?.color?color:0xe5e6df,concealed:domain==='concealed_drying_rack'});group.add(rack.root);group.userData.airerDisplay=rack.display;group.userData.physicalDisplay=domain;}
  else if(domain==='towel_rack'){const rack=createWallTowelRack(THREE);if(placement.appearance?.color)rack.traverse(node=>{if(node.material?.userData?.furnitureFinish)node.material.color.set(placement.appearance.color);});group.add(rack);group.userData.physicalDisplay='towel_rack';}
  else if(domain==='duct_ac'){const central=createCentralAir(THREE,{entity,color:placement.appearance?.color?color:0xe8e8e4,now:options.now??Date.now(),maxAgeMs:options.motionMaxAgeMs??60000});group.add(central.root,central.effect);group.userData.centralAirDisplay=central.display;group.userData.physicalDisplay=domain;}
  else if(['xiaoai_play_speaker','xiaoai_pro_speaker'].includes(domain)){group.add(createXiaoaiSpeaker(THREE,{style:domain==='xiaoai_play_speaker'?'xiaoai_play':'xiaoai_pro',color:placement.appearance?.color}));group.userData.physicalDisplay=domain;}
  else if(domain==='cylinder_speaker'){group.add(createCylinderSpeaker(THREE,{color:placement.appearance?.color}));group.userData.physicalDisplay='cylinder_speaker';}
  else if(domain==='ceiling_presence_sensor'){group.add(createCeilingPresenceSensor(THREE,{color:placement.appearance?.color}));group.userData.physicalDisplay='ceiling_presence_sensor';}
  else if(domain==='smart_display'){group.add(createSmartDisplayVisual(placement.appearance?.color));group.userData.physicalDisplay='smart_display';}
  else if(appliance){group.add(appliance.root,appliance.effect);group.userData.applianceDisplay=appliance.display;group.userData.physicalDisplay=domain;}
  else {
  const material = (c, metal = 0.15) =>
    new THREE.MeshStandardMaterial({
      color: c,
      roughness: 0.46,
      metalness: metal,
    });
  const body = material(on || placement.appearance?.color ? color : 0x637480),
    dark = material(0x182736),
    white = material(placement.appearance?.color ? color : 0xd6e1e7),
    glow = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: on ? 0.9 : 0.04,
      roughness: 0.3,
    });
  const box = (x, y, z, mat = body, px = 0, py = 0, pz = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x, y, z), mat);
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  const sphere = (r, mat = body, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  if(['ring_pendant','oval_pendant','globe_pendant','dome_pendant'].includes(domain)){
    const lamp=createDecorativeLight(THREE,domain,{entity,diffuserMaterial:glow,frameColor:placement.appearance?.color,allowMappedSwitch});group.add(lamp);group.userData.decorativeLampRoot=lamp;
  } else if (domain === "light") {
    const lamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.26, 0.14, 20),
      white,
    );
    group.add(lamp);
    box(0.025, 0.25, 0.025, dark, 0, 0.15);
    sphere(0.09, glow, 0, -0.07);
  } else if(domain==='recessed_light_row'){
    glow.name='recessed_row_shared_diffuser';glow.color.set('#b59b4f');glow.roughness=.65;glow.metalness=0;group.add(createRecessedLightRow(THREE,{lightCount:placement.appearance?.lightCount,lightSpacing:placement.appearance?.lightSpacing,lightDiameter:placement.appearance?.lightDiameter,diffuserMaterial:glow,frameColor:placement.appearance?.color}));group.userData.physicalDisplay=domain;
  } else if(['corner_strip_light','paired_pendant_light','paired_flat_pendant_light','twin_recessed_light'].includes(domain)) {
    glow.name='circuit_fixture_diffuser';glow.color.set('#f4f3ec');glow.roughness=.65;glow.metalness=0;
    const fixed=new THREE.MeshStandardMaterial({color:placement.appearance?.color||(['paired_pendant_light','paired_flat_pendant_light'].includes(domain)?'#1c2021':'#b2b4b0'),metalness:.55,roughness:.4,emissive:0,emissiveIntensity:0});fixed.name='circuit_fixture_fixed_metal';
    const instances=(name,geometry,mat,parts)=>{const mesh=new THREE.InstancedMesh(geometry,mat,parts.length),matrix=new THREE.Matrix4();parts.forEach((p,i)=>{matrix.compose(new THREE.Vector3(...p.position),p.rotation||new THREE.Quaternion(),new THREE.Vector3(...(p.scale||[1,1,1])));mesh.setMatrixAt(i,matrix);});mesh.name=name;mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();group.add(mesh);return mesh;};
    if(domain==='corner_strip_light'){
      const outline=new THREE.Shape();outline.moveTo(-1.51,1.05);outline.lineTo(1.51,1.05);outline.lineTo(1.51,-1.05);outline.lineTo(1.502,-1.05);outline.lineTo(1.502,1.042);outline.lineTo(-1.51,1.042);outline.closePath();
      const geometry=new THREE.ExtrudeGeometry(outline,{depth:.006,bevelEnabled:false,steps:1});geometry.translate(0,0,-.003);const strip=new THREE.Mesh(geometry,glow);strip.name='corner_strip_two_leg_diffuser';group.add(strip);fixed.dispose();
    }else if(['paired_pendant_light','paired_flat_pendant_light'].includes(domain)){
      const canopy=new THREE.Mesh(new THREE.CylinderGeometry(.045,.045,.04,24),fixed);canopy.position.y=-.02;canopy.name='paired_pendant_single_canopy';group.add(canopy);
      const positions=[[-.055,-1.12,0],[.055,-1.37,0]],up=new THREE.Vector3(0,1,0),wires=positions.map(([x,y,z])=>{const start=new THREE.Vector3(Math.sign(x)*.02,-.04,0),end=new THREE.Vector3(x,y+.06,z),delta=end.clone().sub(start),length=delta.length();return{position:start.add(end).multiplyScalar(.5).toArray(),rotation:new THREE.Quaternion().setFromUnitVectors(up,delta.divideScalar(length)),scale:[1,length,1]};});
      instances('paired_pendant_two_thin_wires',new THREE.CylinderGeometry(.0012,.0012,1,6),fixed,wires);
      instances('paired_pendant_two_sockets',new THREE.CylinderGeometry(.011,.013,.02,12),fixed,positions.map(([x,y,z])=>({position:[x,y+.05,z]})));
      if(domain==='paired_flat_pendant_light'){
        const shell=new THREE.MeshStandardMaterial({color:'#666361',roughness:.19,metalness:.92});shell.name='paired_flat_fixed_smoked_metal';shell.userData.furnitureFinish=false;
        const profile=[[0,-.025],[.032,-.025],[.044,-.021],[.049,-.012],[.05,0],[.045,.016],[.033,.024],[.014,.027],[0,.027]].map(([r,y])=>new THREE.Vector2(r,y));
        instances('paired_flat_two_smoked_shells',new THREE.LatheGeometry(profile,32),shell,positions.map(position=>({position})));
        instances('paired_flat_two_downward_diffusers',new THREE.CylinderGeometry(.027,.027,.003,24),glow,positions.map(([x,y,z])=>({position:[x,y-.0255,z]})));
      }else{
        const glass=new THREE.MeshPhysicalMaterial({color:'#626262',roughness:.16,metalness:.12,transparent:true,opacity:.36,depthWrite:false});glass.name='paired_pendant_fixed_smoke_glass';
        instances('paired_pendant_small_glass_globes',new THREE.SphereGeometry(.045,16,12),glass,positions.map(position=>({position})));
        instances('paired_pendant_two_luminous_cores',new THREE.SphereGeometry(.018,12,8),glow,positions.map(([x,y,z])=>({position:[x,y-.005,z]})));
      }
    }else{
      fixed.dispose();glow.color.set('#b59b4f');
      group.add(createRecessedDownlights(THREE,{diameter:.18,bottom:-.02,top:.02,positions:[{x:-.45,z:0},{x:.45,z:0}],diffuserMaterial:glow,frameColor:placement.appearance?.color,names:{rim:'twin_recessed_two_trim_rings',diffuser:'twin_recessed_two_downward_diffusers'}}));
    }
    group.userData.physicalDisplay=domain;
  } else if(domain==='flush_disc_light') {
    const rim=new THREE.MeshStandardMaterial({color:placement.appearance?.color||'#8d9090',metalness:.65,roughness:.40,emissive:0,emissiveIntensity:0});rim.name='flush_disc_fixed_metal_rim';
    const profile=[[.247,-.0275],[.257,-.0275],[.26,-.0245],[.26,.0245],[.257,.0275],[0,.0275],[0,.0215],[.247,.0215],[.247,-.0275]].map(([r,y])=>new THREE.Vector2(r,y));
    const shell=new THREE.Mesh(new THREE.LatheGeometry(profile,48),rim);shell.name='flush_disc_thin_gray_shell';shell.receiveShadow=true;group.add(shell);
    glow.name='flush_disc_white_diffuser';glow.color.set('#f4f3ec');glow.roughness=.68;glow.metalness=0;
    const diffuser=new THREE.Mesh(new THREE.CylinderGeometry(.247,.247,.006,48),glow);diffuser.position.y=-.0225;diffuser.name='flush_disc_downward_white_diffuser';diffuser.receiveShadow=true;group.add(diffuser);group.userData.physicalDisplay='flush_disc_light';
  } else if(domain==='downlight') {
    glow.name='recessed_single_shared_cob';glow.color.set('#b59b4f');glow.roughness=.6;glow.metalness=0;
    group.add(createRecessedDownlights(THREE,{diameter:.18,bottom:-.047,top:.035,diffuserMaterial:glow,frameColor:placement.appearance?.color}));group.userData.physicalDisplay=domain;
  } else if (domain==='ceiling_light') {
    const radius=.25;
    const shell=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius, .07,24),white);group.add(shell);
    const lens=new THREE.Mesh(new THREE.CylinderGeometry(radius*.86,radius*.86,.012,24),glow);lens.position.y=-.041;group.add(lens);
  } else if(domain==='strip_light') {
    box(1.2,.025,.06,white);box(1.17,.012,.04,glow,0,-.018);
  } else if(domain==='floor_lamp') {
    const base=new THREE.Mesh(new THREE.CylinderGeometry(.17,.17,.05,20),dark);base.position.y=.025;group.add(base);
    box(.025,1.3,.025,white,0,.65);const shade=new THREE.Mesh(new THREE.CylinderGeometry(.15,.24,.3,24),white);shade.position.y=1.4;group.add(shade);sphere(.08,glow,0,1.3);
  } else if(domain==='wall_light') {
    box(.12,.24,.025,dark,0,0,-.0675);
    const shade=new THREE.Mesh(new THREE.CylinderGeometry(.11,.11,.20,20),white);shade.position.z=.025;group.add(shade);
    for(const y of [-.105,.105]){const lens=new THREE.Mesh(new THREE.CylinderGeometry(.095,.095,.012,20),glow);lens.position.set(0,y,.025);group.add(lens);}
  } else if(['desk_bar_lamp','desk_1s_lamp'].includes(domain)) {
    glow.name='desk_shared_diffuser';glow.color.set('#f4f3ec');glow.roughness=.65;glow.metalness=0;group.add(createDeskLampVisual(THREE,{style:domain==='desk_bar_lamp'?'desk_bar':'desk_1s',diffuserMaterial:glow,frameColor:placement.appearance?.color}));group.userData.physicalDisplay=domain;
  } else if(domain==='desk_lamp') {
    const base=new THREE.Mesh(new THREE.CylinderGeometry(.12,.12,.035,20),dark);base.position.y=.0175;group.add(base);
    box(.018,.34,.018,white,0,.19,0);
    box(.18,.018,.018,white,.08,.36,0);
    const shade=new THREE.Mesh(new THREE.CylinderGeometry(.065,.12,.12,20),white);shade.position.set(.15,.32,0);group.add(shade);
    const lens=new THREE.Mesh(new THREE.CylinderGeometry(.105,.105,.012,20),glow);lens.position.set(.15,.254,0);group.add(lens);
  } else if(domain==='linear_pendant') {
    box(.3,.025,.075,white,0,.23);
    for(const x of [-.4,.4])box(.008,.22,.008,dark,x,.11);
    box(1.2,.06,.09,white,0,-.03);
    box(1.16,.012,.065,glow,0,-.066);
  } else if(domain==='panel_light') {
    box(.6,.055,.6,white);
    box(.55,.012,.55,glow,0,-.0335);
  } else if(domain==='chandelier') {
    box(.10,.025,.10,white,0,.25);
    box(.018,.25,.018,dark,0,.125);
    sphere(.045,white,0,0,0);
    for(let i=0;i<5;i++){
      const angle=i*Math.PI*2/5,x=Math.cos(angle)*.22,z=Math.sin(angle)*.22;
      const arm=box(.24,.015,.015,white,x/2,0,z/2);arm.rotation.y=-angle;
      sphere(.06,glow,x,-.035,z);
    }
  } else if(domain==='spotlight') {
    box(.14,.025,.14,white,0,.10);
    box(.018,.09,.018,dark,0,.0525);
    const head=new THREE.Mesh(new THREE.CylinderGeometry(.065,.065,.16,20),white);head.rotation.x=Math.PI/4;head.position.y=-.025;group.add(head);
    const lens=new THREE.Mesh(new THREE.CylinderGeometry(.055,.055,.01,20),glow);lens.rotation.x=Math.PI/4;lens.position.set(0,-.085,-.060);group.add(lens);
  } else if(domain==='roller_blind'||domain==='cover'||domain==='sheer_curtain') {
    if(entity.entity_id.startsWith('cover.')&&!isCurtainEntity(entity)){
      box(.8,.84,.04,white);box(.69,.73,.025,body,0,0,.025);box(.07,.015,.018,dark,.23,0,.044);
    }else {
      const style=coverVisualStyle(entity,placement);
      buildCover(group,entity,style,color,placement.appearance?.color,options.previousCoverFraction,{...options,axisX:modelAxisScale(placement.appearance?.axisScale).x});
    }
  } else if(domain==='speaker') {
    box(.22,.4,.2,white,0,.05);sphere(.06,dark,0,.1,.105);sphere(.035,dark,0,.23,.105);
  } else if (domain === "media_player") {
    // Neutral television proportions; the manufacturer does not determine type.
    const televisionBody=box(1.2, 0.68, 0.075, placement.appearance?.color ? body : dark, 0, 0.12);
    televisionBody.name='television_body';
    const screen=createTelevisionScreen(entity,options);group.add(screen.mesh);
    group.userData.televisionDisplay=screen.display;
    const mount=placement.appearance?.mount==='wall'?'wall':'stand';
    if(mount==='stand'){
      box(0.04, 0.14, 0.05, dark, 0, -0.25).name='television_stem';
      box(0.42, 0.025, 0.22, dark, 0, -0.32).name='television_base';
    }
    group.userData.televisionMount=mount;
    group.userData.physicalDisplay = 'television';
  } else if(Object.hasOwn(SMART_PLUG_BODIES,domain)){
    const plug=createSmartPlugVisual(THREE,{style:domain,color:placement.appearance?.color||'#eceeea',entity});group.add(plug.root);group.userData.powerDisplay=plug.display;group.userData.physicalDisplay=domain;
  } else if (domain === "switch") {
    box(0.22, 0.28, 0.07, white);
    box(0.14, 0.18, 0.035, body, 0, 0, 0.055);
  } else if (domain === "camera") {
    const camera=createCameraVisual({style:placement.appearance?.style,...(placement.appearance?.color?{color}:{})});
    group.add(camera);group.userData.cameraStyle=camera.userData.cameraStyle;
  } else if(domain === "fridge") {
    box(0.65,1.8,0.7,white,0,0.72);
    box(0.03,0.45,0.035,dark,-0.22,0.8,0.37);
    box(0.65,0.018,0.71,dark,0,0.45);
  } else if(domain === "washer" || domain === "dryer") {
    const appliance=createLaundryAppliance(THREE,{kind:domain});if(placement.appearance?.color)appliance.traverse(node=>{if(node.material?.userData?.furnitureFinish)node.material.color.set(placement.appearance.color)});group.add(appliance);group.userData.laundryAppliance={kind:domain};group.userData.physicalDisplay=domain;
  } else if(domain === "vacuum") {
    const vacuum=createVacuumVisual(THREE);vacuum.root.position.y=-placement.y+VACUUM_BODY.anchor;group.add(vacuum.root);group.userData.vacuumDisplay=vacuum;
  } else {
    const compact=compactDevice(entity,placement,{},on,color);
    compact.position.set(0,0,0);compact.rotation.y=0;
    for(const child of [...compact.children])if(child!==compact.userData.hit)group.add(child);
    compact.userData.hit.geometry.dispose();compact.userData.hit.material.dispose();
    box(.07,.025,.03,body,0,.05,.12);
  }
  const retainedDeviceMaterials=new Set();
  group.traverse(node=>{for(const value of Array.isArray(node.material)?node.material:node.material?[node.material]:[])retainedDeviceMaterials.add(value)});
  if(retainedDeviceMaterials.has(glow)){syncLightDiffuser(glow,entity,{allowMappedSwitch});group.userData.lampDisplay={entity,material:glow,...(allowMappedSwitch?{allowMappedSwitch:true}:{}),...(group.userData.decorativeLampRoot?{decorativeRoot:group.userData.decorativeLampRoot}:{})};}
  for(const value of [body,dark,white,glow])if(!retainedDeviceMaterials.has(value))value.dispose();
  }
  // Stretch only the physical body. Screen-size locator/hit targets and the
  // ground ring are interaction aids, not part of user-edited dimensions.
  const modelRoot=new THREE.Group(),axis=modelAxisScale(placement.appearance?.axisScale);
  for(const child of [...group.children]){
    if(child.userData.nonPhysicalEffect){child.scale.set(axis.x,axis.y,axis.z);child.position.multiply(new THREE.Vector3(axis.x,axis.y,axis.z));continue;}
    if(domain==='vacuum')child.position.y+=placement.y;
    modelRoot.add(child);
  }
  modelRoot.scale.set(axis.x,axis.y,axis.z);
  if(domain==='camera'&&placement.appearance?.inverted===true)modelRoot.rotation.z=Math.PI;
  if(domain==='vacuum')modelRoot.position.y=-placement.y+VACUUM_BODY.bottom*(1-axis.y);
  group.add(modelRoot);
  if(!group.userData.physicalDisplay&&['light','ceiling_light','downlight','strip_light','floor_lamp','wall_light','desk_lamp','linear_pendant','panel_light','chandelier','ring_pendant','oval_pendant','globe_pendant','dome_pendant','spotlight','cover','roller_blind','sheer_curtain','camera','switch','speaker','fridge','washer','vacuum'].includes(domain))group.userData.physicalDisplay=domain;
  group.userData.modelRoot=modelRoot;group.userData.axisScale=axis;
  // A ground marker remains pickable even for wall/ceiling devices.
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.2, 0.25, 24),
    new THREE.MeshBasicMaterial({
      color: on ? color : 0x607180,
      transparent: true,
      opacity: on ? 0.7 : 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -placement.y + 0.145;
  group.add(ring);group.userData.groundLocator=ring;
  const hit = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 8, 6),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  group.add(hit);
  group.position.set(placement.x, placement.y, placement.z);
  group.rotation.y = (placement.rotation * Math.PI) / 180;
  group.userData = {
    ...group.userData,
    type: "device",
    visualKind: deviceVisualKind(entity,placement).kind,
    visualLabel: deviceVisualKind(entity,placement).label,
    id: entity.entity_id,
    on,
    color,
    hit,
  };
  return group;
}
function stretchFurniture(object,value) {
  const axis=modelAxisScale(value);object.userData.axisScale=axis;
  if(axis.x===1&&axis.y===1&&axis.z===1)return;
  if(object.userData.laundryFurniture?.floorOrigin){object.scale.multiply(new THREE.Vector3(axis.x,axis.y,axis.z));return;}
  object.updateMatrixWorld(true);const bottom=new THREE.Box3().setFromObject(object).min.y;
  object.scale.multiply(new THREE.Vector3(axis.x,axis.y,axis.z));syncFurnitureFixedParts(object,axis);object.updateMatrixWorld(true);
  const nextBottom=new THREE.Box3().setFromObject(object).min.y;
  if(Number.isFinite(bottom)&&Number.isFinite(nextBottom))object.position.y+=bottom-nextBottom;
}
// Finishes use sRGB values; lighting and shadows remain the renderer's responsibility.
function isFurnitureFinish(material, mainColor) {
  if(!material?.color)return false;
  if(material.userData?.furnitureMetalFinish===true&&material.userData?.furnitureFinish===true)return true;
  if (/^metal/i.test(material.name || '') || material.metalness >= .5) return false;
  if (typeof material.userData?.furnitureFinish === 'boolean') return material.userData.furnitureFinish;
  const color=material.color;
  return /^carpet|^wood|^cloth|^fabric/i.test(material.name || '') ||
    '#'+color.getHexString() === mainColor || (color.r+color.g+color.b)/3 > .07;
}
function furnitureDefaultColor(object, preferred) {
  const scores=new Map(),fallback=new Map();
  object.updateWorldMatrix(true,true);
  const inverse=object.matrixWorld.clone().invert();
  object.traverse(node=>{
    if (!node.isMesh || !node.visible || !node.geometry) return;
    if(node.isInstancedMesh)node.computeBoundingBox();else node.geometry.computeBoundingBox();
    const bounds=(node.isInstancedMesh?node.boundingBox:node.geometry.boundingBox).clone().applyMatrix4(inverse.clone().multiply(node.matrixWorld));
    const size=bounds.getSize(new THREE.Vector3());
    const area=2*(size.x*size.y+size.x*size.z+size.y*size.z);
    const materials=Array.isArray(node.material)?node.material:[node.material];
    for(const material of materials) {
      if (!material?.color || material.visible===false || material.opacity<.5) continue;
      const color='#'+material.color.getHexString(),weight=area/materials.length;
      fallback.set(color,(fallback.get(color)||0)+weight);
      if(!/^metal/i.test(material.name || '') && material.metalness < .5)
        scores.set(color,(scores.get(color)||0)+weight);
    }
  });
  if (/^#[a-f\d]{6}$/i.test(preferred || '') && fallback.has(preferred.toLowerCase())) return preferred.toLowerCase();
  return [...(scores.size?scores:fallback)].sort((a,b)=>b[1]-a[1])[0]?.[0] || null;
}
function recordFurnitureColors(object, override, preferred) {
  object.userData.defaultColor=furnitureDefaultColor(object,preferred);
  object.userData.color=override || null;
  object.userData.effectiveColor=override || object.userData.defaultColor;
}
// Each object owns its tinted clones; shared presets and cached templates stay unchanged.
export function tintFurniture(object,color,disposeOriginal=false) {
  if(!/^#[a-f\d]{6}$/i.test(color||''))return;
  const copies=new Map(),tint=new THREE.Color(color);
  const mainColor=object.userData.defaultColor || furnitureDefaultColor(object);
  object.userData.defaultColor=mainColor;
  object.userData.color=color;
  object.userData.effectiveColor=color;
  const copy=original=>{
    if(!original?.color)return original;
    if(!copies.has(original)) {
      const material=original.clone(),finish=isFurnitureFinish(original,mainColor);
      if(original.userData?.furnitureSurface==='marble')configureMarble(material);
      material.userData={...material.userData,furnitureFinish:finish,furnitureTintOwner:object.uuid};
      if(finish){
        material.color.copy(tint);
        if(original.userData?.furnitureSurface==='marble')material.userData.marbleBaseColor=tint.getHex();
        if(material.isMeshPhysicalMaterial&&material.sheen>0)material.sheenColor.copy(tint);
      }
      copies.set(original,material);
    }
    return copies.get(original);
  };
  object.traverse(node=>{if(node.isMesh)node.material=Array.isArray(node.material)?node.material.map(copy):copy(node.material)});
  for(const material of copies.keys())
    if(disposeOriginal || material.userData?.furnitureTintOwner===object.uuid)material.dispose();
}
export function disposeTree(object) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  object.traverse((node) => {
    if(node.isInstancedMesh)node.dispose();
    if (node.geometry && !geometries.has(node.geometry)) { geometries.add(node.geometry); node.geometry.dispose(); }
    for (const material of Array.isArray(node.material)
      ? node.material
      : node.material
        ? [node.material]
        : []) {
      if (materials.has(material)) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture && !textures.has(value)) { textures.add(value); value.dispose(); }
      material.dispose();
    }
  });
}

// Procedural architectural references; no external assets or private uploads.
export function floorMaterial(room) {
  const kind = globalThis.HomeLayout.roomKind(room);
  const appearance=globalThis.HomeLayout.floorAppearance(room);
  const finish = room.decor?.floor || "auto";
  const shift=(hex,delta)=>'#'+hex.slice(1).match(/../g).map(channel=>Math.max(0,Math.min(255,parseInt(channel,16)+delta)).toString(16).padStart(2,'0')).join('');
  const tiled =
    ["stone", "tile"].includes(finish) ||
    (finish === "auto" && ["bath", "kitchen", "balcony"].includes(kind));
  const textureSize=tiled?512:256;
  const material=new THREE.MeshStandardMaterial({
    color: appearance.color,
    roughness: appearance.finish==='plain'?.9:appearance.finish==='stone'?.26:tiled?.58:.62,
    metalness: 0,
    envMapIntensity:appearance.finish==='stone'?.62:tiled?.24:appearance.finish==='plain'?.2:.28,
  });
  const tileMeters=appearance.finish==='stone'?[1.2,.6]:tiled?[.6,.6]:[1.8,1.44];
  material.userData.floorSurface={finish:appearance.finish,tileMeters,groutMeters:tiled?.002:.0012,procedural:true};
  // A texture-less finish is still usable when canvas allocation is denied.
  let canvas,ctx;
  try{canvas=globalThis.document?.createElement?.("canvas");if(canvas){canvas.width=textureSize;canvas.height=textureSize;ctx=canvas.getContext("2d");}}catch{}
  if(!ctx)return material;
  ctx.fillStyle = appearance.color;
  ctx.fillRect(0, 0, textureSize, textureSize);
  // Floor UVs are room-local metres. One texture contains one slab/tile,
  // or eight staggered 18 cm planks spanning a 1.8 m board length.
  if (tiled) {
    if(appearance.finish==='stone'){
      // Layered cloudy mineral body, then many fine pale calcite threads.
      // Seeded paths keep every rebuild stable without image assets or a frame loop.
      let seed=18473;
      const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
      // Broad overlapping mineral laminae supply the slab body under the threads.
      // Irregular continuous sheets avoid a flat field or a random tile mosaic.
      for(let layer=0;layer<9;layer++){
        const x=random()*512,y=random()*512,span=150+random()*210;
        ctx.strokeStyle=shift(appearance.color,layer%3===0?-29:31)+(layer%3===0?'32':'38');
        ctx.lineWidth=55+random()*100;ctx.beginPath();ctx.moveTo(x-span*.6,y-span*.3);
        ctx.lineTo(x-span*.18,y-span*.17);ctx.lineTo(x+span*.15,y+span*.04);ctx.lineTo(x+span*.55,y-span*.08);ctx.stroke();
      }
      for(let i=0;i<28;i++){
        const x=random()*512,y=random()*512;
        ctx.strokeStyle=shift(appearance.color,i%3?24:-13)+'16';ctx.lineWidth=18+random()*52;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+30,y-35);ctx.lineTo(x+85,y+25);ctx.lineTo(x+130,y-25);ctx.stroke();
      }
      for(let vein=0;vein<112;vein++){
        ctx.strokeStyle=shift(appearance.color,vein%4?62:38)+(vein%4?'68':'35');
        ctx.lineWidth=.32+random()*.65;
        let x=random()*512,y=random()*512,angle=-.55+random()*2.8;
        ctx.beginPath();ctx.moveTo(x,y);
        for(let segment=0;segment<7;segment++){
          angle+=(random()-.5)*1.15;
          x+=Math.cos(angle)*(7+random()*15);y+=Math.sin(angle)*(7+random()*15);ctx.lineTo(x,y);
          if(segment===3){
            const branch=angle+(random()>.5?1:-1)*(.5+random());
            ctx.lineTo(x+Math.cos(branch)*19,y+Math.sin(branch)*19);ctx.moveTo(x,y);
          }
        }
        ctx.stroke();
      }
    }
    ctx.strokeStyle=shift(appearance.color,-42);ctx.lineWidth=textureSize*.002/tileMeters[0];
    for(const x of [0,textureSize]){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,textureSize);ctx.stroke();}
    ctx.lineWidth=textureSize*.002/tileMeters[1];
    for(const y of [0,textureSize]){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(textureSize,y);ctx.stroke();}
  } else if(appearance.finish!=='plain') {
    // Keep adjacent boards close to the chosen base; broad alternating yellow
    // bands read as a diagram. Fine, irregular fibres carry the timber character.
    const tones=[-1,1,0,2,0,-1,1,0].map(delta=>shift(appearance.color,delta));
    for (let row = 0; row < 8; row++) {
      const top=row*32,seam=((row*97+37)%256);
      ctx.fillStyle = tones[row];
      ctx.fillRect(0, top, 256, 32);
      ctx.fillStyle = shift(appearance.color,-20);
      ctx.globalAlpha = .32;
      ctx.fillRect(0,top,256,.22);
      ctx.fillRect(seam,top,.22,32);
      ctx.globalAlpha = 1;
      ctx.strokeStyle=shift(appearance.color,27)+"24";
      for (let g = 0; g < 23; g++) {
        const y=top+(g+.5)*32/23,bend=(Math.sin(row*2.7+g*.65)*1.8+Math.sin(g*1.7+row)*.8);
        ctx.lineWidth=.22+(Math.sin(g*2.39+row)*.5+.5)*.35;
        ctx.beginPath();ctx.moveTo(0,y);
        ctx.bezierCurveTo(65,y+bend,173,y-bend*.7,256,y);
        ctx.stroke();
      }
      // Open cathedral growth rings taper along the board; thin pale vessels
      // break between them instead of broad yellow bands or black pinstripes.
      const apex=15+(row*43)%90,center=top+16+(row%3-1)*2;
      for(let ring=0;ring<6;ring++){
        ctx.strokeStyle=shift(appearance.color,48)+'58';ctx.lineWidth=.32+(ring%3)*.10;
        // One long open cathedral per plank: 35–70cm along, 3–8cm across.
        const tip=apex+ring*9,length=52+(row%4)*13,spread=4+ring*.6;
        ctx.beginPath();
        for(let side=-1;side<=1;side+=2){
          for(let step=0;step<=28;step++){
            const t=step/28,x=tip+length*t,y=center+side*(spread*Math.sqrt(t)+t*2.3);
            if(step)ctx.lineTo(x,y);else ctx.moveTo(x,y);
          }
        }
        ctx.stroke();
      }
      ctx.strokeStyle=shift(appearance.color,48)+'32';ctx.lineWidth=.32;
      for(let streak=0;streak<32;streak++){
        const x=(row*41+streak*37)%235,y=top+1+(streak*11+row*7)%30;
        ctx.beginPath();ctx.moveTo(x,y);ctx.bezierCurveTo(x+5,y+.3,x+12,y-.25,Math.min(256,x+18),y);ctx.stroke();
      }
      // Sparse broken pores avoid a uniformly machine-drawn grain.
      ctx.fillStyle=shift(appearance.color,35)+"28";
      for(let pore=0;pore<45;pore++){
        const x=(pore*73+row*31)%256,y=top+((pore*17+row*13)%31)+.5;
        ctx.fillRect(x,y,2+(pore%5),.35);
      }
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1/tileMeters[0],1/tileMeters[1]);
  map.anisotropy=4;
  material.map=map;material.color.set(0xffffff);
  const owned=[map];
  if(appearance.finish!=='plain'){
    // Linear data maps separate fine relief and satin response from albedo.
    // 128² maps are generated once with the material, never in a render frame.
    const size=128,rough=new Uint8Array(size*size*4),height=new Uint8Array(rough.length);
    const noiseAt=(x,y,seed=0)=>{let n=Math.imul(x+seed*31+19,374761393)^Math.imul(y+seed*17+53,668265263);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967295-.5;};
    const mineralAt=(u,v,cells,seed)=>{
      const px=u*cells,py=v*cells,x=Math.floor(px),y=Math.floor(py),s=t=>t*t*(3-2*t),sx=s(px-x),sy=s(py-y),at=(a,b)=>noiseAt(a%cells,b%cells,seed);
      return (at(x,y)*(1-sx)+at(x+1,y)*sx)*(1-sy)+(at(x,y+1)*(1-sx)+at(x+1,y+1)*sx)*sy;
    };
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const row=Math.floor(y/16),v=(y%16)/16,u=x/size;
      const noise=noiseAt(x,y),warp=mineralAt(u,y/size,8,5);
      const fiber=Math.sin((v*19+Math.sin(u*Math.PI*2)*.3+warp*.65+row*.17)*Math.PI*2);
      const joint=tiled?(x===0||y===0):y%16===0||Math.abs(x-((row*97+37)%256)/2)<.5;
      const mineral=mineralAt(u,y/size,5,2)+mineralAt(u,y/size,17,3)*.3;
      const r=joint?242:tiled?appearance.finish==='stone'?224+mineral*26+noise*5:236+mineral*8+noise*3:229+fiber*7+warp*20+noise*6;
      const h=joint?108:tiled?128+mineral*5+noise*2:128+fiber*7+warp*8+noise*4;
      const i=(y*size+x)*4;
      rough[i]=rough[i+1]=rough[i+2]=Math.round(r);rough[i+3]=255;
      height[i]=height[i+1]=height[i+2]=Math.round(h);height[i+3]=255;
    }
    for(const [key,data] of [['roughnessMap',rough],['bumpMap',height]]){
      const texture=new THREE.DataTexture(data,size,size,THREE.RGBAFormat);
      texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.copy(map.repeat);texture.flipY=map.flipY;
      texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps=true;texture.anisotropy=4;texture.needsUpdate=true;
      material[key]=texture;owned.push(texture);
    }
    material.bumpScale=tiled?.0005:.0008;
  }
  material.userData.floorSurface={finish:appearance.finish,tileMeters,groutMeters:tiled?.002:.0012,procedural:true};
  const release=()=>{for(const texture of owned)texture.dispose();owned.length=0;material.removeEventListener('dispose',release);};
  material.addEventListener('dispose',release);
  return material;
}
export function furnishingObject(room) {
  // Mesh identifiers are a read-only rendering projection, never layout storage.
  const appearanceModel=globalThis.HomeLayout;
  if(appearanceModel?.furnitureModel&&room.decor?.items)room={...room,decor:{...room.decor,items:room.decor.items.map(item=>({...item,
    appearance:appearanceModel.Appearance.normalizeFurniture(item),model:appearanceModel.furnitureModel(item)}))}};
  if(room.decor?.reconstruction){
    const result=reconstructedFurnishing(room),extras=room.decor.items?.filter(item=>item.model)||[];
    if(extras.length){const decor={...room.decor,kind:"none",items:extras};delete decor.reconstruction;const manual=furnishingObject({...room,decor});if(manual)for(const child of [...manual.children])result.add(child);}
    return result;
  }
  const G = globalThis.HomeLayout;
  let kind = G.roomKind(room), zone = G.furnishingZone(room);
  if (!zone && room.decor?.items?.some(item=>item.model)) {
    const center=G.interior(room.points),xs=room.points.map(p=>p.x),zs=room.points.map(p=>p.z);
    zone={x:center.x,z:center.z,width:Math.max(...xs)-Math.min(...xs),depth:Math.max(...zs)-Math.min(...zs)};
    kind="none"; // Small spaces still accept measured manual models, never an auto preset.
  }
  if (
    !zone ||
    (kind === "none" && !room.decor?.items?.some((item) => item.model))
  )
    return null;
  const group = new THREE.Group(),
    materials = new Map();
  let destination = group;
  const part = (key, label, custom = false) => {
    destination = new THREE.Group();
    destination.userData = {
      type: "furniture",
      id: room.id + "::" + (custom ? key : kind + "_" + key),
      roomId: room.id,
      key: custom ? key : kind + "_" + key,
      label,
    };
    group.add(destination);
  };
  const mat = (color) => {
    if (!materials.has(color))
      materials.set(
        color,
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.86,
          metalness: 0.03,
        }),
      );
    return materials.get(color);
  };
  const box = (w, h, d, color, x = 0, y = 0, z = 0, r = 0.035) => {
    r = Math.min(r, w / 3, d / 3);
    const s = new THREE.Shape(),
      a = -w / 2,
      b = -d / 2;
    s.moveTo(a + r, b);
    s.lineTo(a + w - r, b);
    s.quadraticCurveTo(a + w, b, a + w, b + r);
    s.lineTo(a + w, b + d - r);
    s.quadraticCurveTo(a + w, b + d, a + w - r, b + d);
    s.lineTo(a + r, b + d);
    s.quadraticCurveTo(a, b + d, a, b + d - r);
    s.lineTo(a, b + r);
    s.quadraticCurveTo(a, b, a + r, b);
    const geo = new THREE.ExtrudeGeometry(s, {
      depth: h,
      steps: 1,
      bevelEnabled: false,
      curveSegments: 3,
    });
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat(color));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    destination.add(mesh);
    return mesh;
  };
  const cylinder = (radius, height, color, x=0, y=0, z=0) => {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, height, 20),
      mat(color),
    );
    mesh.position.set(x, y + height / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    destination.add(mesh);
    return mesh;
  };
  const sphere = (radius, color, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 12, 8),
      mat(color),
    );
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = true;
    destination.add(mesh);
    return mesh;
  };
  const plant = (x, z, size = 1) => {
    cylinder(0.16 * size, 0.28 * size, 0xded5c4, x, 0, z);
    cylinder(0.025 * size, 0.7 * size, 0x66513b, x, 0.22 * size, z);
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4;
      const leaf = sphere(
        0.21 * size,
        i % 2 ? 0x55765b : 0x6d8e69,
        x + Math.cos(a) * 0.15 * size,
        (0.55 + i * 0.07) * size,
        z + Math.sin(a) * 0.15 * size,
        0.6,
        1.1,
        0.7,
      );
      leaf.rotation.z = a / 3;
    }
  };
  const chair = (x, z, rotation = 0) => {
    const seat = box(0.4, 0.1, 0.42, 0x8a725f, x, 0.4, z, 0.08);
    const back = box(0.42, 0.45, 0.065, 0x8a725f, x, 0.48, z - 0.18, 0.025);
    back.rotation.y = rotation;
    seat.rotation.y = rotation;
    for (const dx of [-0.14, 0.14])
      for (const dz of [-0.14, 0.14])
        box(0.035, 0.4, 0.035, 0x3c4547, x + dx, 0, z + dz, 0.005);
  };
  const cream = 0xe9e1d4,
    wood = 0x987555,
    white = 0xf1efe8,
    teal = 0x446c70,
    dark = 0x2f3c40;
  if (kind === "living") {
    part("rug", "地毯示意");
    box(2.05, 0.025, 1.75, 0xcfc3ae, -0.45, 0.012, 0.3, 0.12); // rug
    part("sofa", "沙发示意");
    box(1.8, 0.23, 0.8, teal, -0.5, 0.14, 0.95, 0.12);
    box(1.8, 0.55, 0.16, teal, -0.5, 0.36, 1.28, 0.065);
    for (const x of [-1.32, 0.32])
      box(0.15, 0.42, 0.82, teal, x, 0.28, 0.95, 0.07);
    for (const x of [-0.99, -0.5, -0.01])
      box(0.45, 0.13, 0.6, cream, x, 0.38, 0.85, 0.08);
    box(0.32, 0.28, 0.12, 0xc3a77e, -1.08, 0.5, 1.07, 0.07);
    part("coffee", "茶几示意");
    cylinder(0.43, 0.06, 0xc6ad8b, -0.47, 0.39, 0.06);
    cylinder(0.12, 0.39, dark, -0.47, 0, 0.06);
    box(0.24, 0.035, 0.17, cream, -0.5, 0.46, 0.05, 0.006);
    cylinder(0.06, 0.1, 0x596f68, -0.25, 0.45, 0.15);
    part("console", "电视柜示意");
    box(1.7, 0.32, 0.37, wood, -0.5, 0, -1.15, 0.04);
    part("dining", "餐桌椅示意");
    cylinder(0.48, 0.07, wood, 1.05, 0.7, -0.25);
    cylinder(0.13, 0.7, dark, 1.05, 0, -0.25);
    chair(1.05, -1.03);
    chair(1.05, 0.55, Math.PI);
    part("plant", "绿植示意");
    plant(-1.48, -1.1, 0.72);
  } else if (kind === "bedroom") {
    part("rug", "地毯示意");
    box(2.4, 0.02, 2.6, 0xbdb5a5, 0, 0.005, 0.1, 0.08);
    part("bed", "床与床品示意");
    box(1.7, 0.24, 2.15, wood, 0, 0.05, 0.15, 0.05);
    box(1.62, 0.19, 2.05, cream, 0, 0.29, 0.15, 0.08);
    box(1.63, 0.11, 1.48, 0x859b9e, 0, 0.48, 0.42, 0.07);
    box(1.66, 0.07, 0.45, 0xb9a486, 0, 0.58, 0.85, 0.04);
    box(1.85, 1.0, 0.13, 0xbca58e, 0, 0.05, -0.95, 0.06);
    for (const x of [-0.42, 0.42])
      box(0.64, 0.16, 0.4, white, x, 0.48, -0.6, 0.08);
    for (const x of [-1.17, 1.17]) {
      part(x < 0 ? "bedside_left" : "bedside_right", "床头柜示意");
      box(0.4, 0.47, 0.4, wood, x, 0, -0.7);
      cylinder(0.025, 0.2, dark, x, 0.47, -0.7);
      cylinder(0.14, 0.2, cream, x, 0.66, -0.7);
    }
    part("wardrobe", "衣柜示意");
    // Keep the cabinet beyond the widest bed component with a walking gap.
    const wardrobeWidth = 0.48, bedHalfWidth = 1.85 / 2, bedsideGap = 0.3;
    box(wardrobeWidth, 1.8, 1.0, 0xd1c7b8,
      -bedHalfWidth - bedsideGap - wardrobeWidth / 2, 0, 0.9);
    part("plant", "绿植示意");
    plant(1.15, 1.05, 0.65);
  } else if (kind === "study") {
    part("desk", "书桌示意");
    box(2.05, 0.08, 0.75, wood, 0, 0.76, -0.72, 0.045);
    for (const x of [-0.87, 0.87]) box(0.07, 0.76, 0.63, dark, x, 0, -0.72);
    box(0.8, 0.52, 0.045, dark, 0, 0.9, -0.88, 0.015);
    box(0.3, 0.04, 0.2, dark, 0, 0.84, -0.84);
    box(0.53, 0.025, 0.18, 0x8d9694, 0, 0.85, -0.5, 0.01);
    part("chair", "座椅示意");
    chair(0, 0.13);
    part("shelf", "书柜示意");
    box(0.46, 1.85, 1.6, wood, -1.1, 0, 0.1);
    for (let row = 0; row < 4; row++)
      for (let j = 0; j < 5; j++)
        box(
          0.29,
          0.26,
          0.08,
          [0x687c78, 0xbea27e, 0xe2d9c9][j % 3],
          -1.07,
          0.1 + row * 0.42,
          -0.5 + j * 0.25,
        );
    part("plant", "绿植示意");
    plant(1.05, 0.78, 0.85);
  } else if (kind === "kitchen") {
    part("counter", "橱柜与灶台示意");
    box(2.7, 0.85, 0.63, 0xd8d4c8, 0, 0, -1.02);
    box(2.77, 0.065, 0.7, 0x566367, 0, 0.85, -1.02);
    box(0.63, 0.85, 2.1, 0xd8d4c8, -1.02, 0, 0.1);
    box(0.7, 0.065, 2.13, 0x566367, -1.02, 0.85, 0.1);
    box(0.62, 0.035, 0.43, 0x93a4a6, 0.5, 0.92, -1.02);
    box(0.48, 0.015, 0.32, 0x3f5359, 0.5, 0.945, -1.02);
    for (const x of [-0.63, -0.29])
      for (const z of [-1.17, -0.87]) cylinder(0.1, 0.025, dark, x, 0.92, z);
    part("fridge", "冰箱示意");
    box(0.62, 1.8, 0.66, 0xbcc4c2, 1.03, 0, 0.6);
    box(0.025, 0.46, 0.035, dark, 0.8, 0.85, 0.95);
    part("cupboard", "吊柜示意");
    for (const x of [-0.85, 0, 0.85])
      box(0.78, 0.7, 0.32, 0xb7a58c, x, 1.4, -1.15);
  } else if (kind === "bath") {
    part("vanity", "洗手台示意");
    box(1.1, 0.7, 0.52, wood, -0.62, 0, -0.83);
    box(1.18, 0.065, 0.57, white, -0.62, 0.7, -0.83);
    cylinder(0.23, 0.12, white, -0.62, 0.76, -0.83);
    cylinder(0.18, 0.015, 0x98b2b3, -0.62, 0.88, -0.83);
    box(0.95, 0.84, 0.04, 0xa0b8ba, -0.62, 1.0, -1.08, 0.06);
    part("shower", "淋浴间示意");
    box(0.98, 0.06, 1.1, 0xd4d9d5, 0.65, 0, 0.55);
    const glass = new THREE.MeshStandardMaterial({
      color: 0xc0e4df,
      transparent: true,
      opacity: 0.24,
      roughness: 0.12,
      metalness: 0.15,
      depthWrite: false,
    });
    const pane = box(1.0, 1.8, 0.025, 0xc0e4df, 0.65, 0.06, 1.1, 0.005);
    pane.material.dispose();
    pane.material = glass;
    cylinder(0.02, 1.65, dark, 1.08, 0.08, 0.4);
    cylinder(0.13, 0.025, dark, 1.0, 1.73, 0.4);
    part("toilet", "坐便器示意");
    cylinder(0.23, 0.35, white, -0.65, 0, 0.5);
    sphere(0.25, white, -0.65, 0.38, 0.6, 0.9, 0.38, 1.25);
    box(0.45, 0.6, 0.19, white, -0.65, 0, -0.0, 0.06);
  } else if (kind === "balcony") {
    part("bench", "长凳示意");
    box(1.8, 0.1, 0.53, wood, 0, 0.43, 0.82, 0.04);
    box(1.8, 0.4, 0.07, wood, 0, 0.52, 1.02);
    for (const x of [-0.72, 0.72]) box(0.07, 0.43, 0.4, dark, x, 0, 0.82);
    part("plants", "绿植示意");
    plant(-0.85, -0.65, 1);
    plant(0, -0.8, 0.7);
    plant(0.9, -0.6, 0.85);
    part("table", "圆桌示意");
    cylinder(0.32, 0.05, 0xd3c3a7, 0, 0.45, 0.1);
    cylinder(0.06, 0.45, dark, 0, 0, 0.1);
  }
  // A model override replaces the preset object rather than producing a second object with the same ID.
  const replacements=new Set((room.decor?.items||[]).filter(item=>item.model).map(item=>item.id));
  const presetObjects = new Set(group.children);
  for (const item of room.decor?.items || []) {
    if (!item.model) continue;
    part(
      item.id,
      item.name ||
        (G.furnitureCatalog.find(entry=>entry.id===item.model)?.label || '家具') + "示意",
      true,
    );
    if(item.model==='plumbed_vacuum_station'){
      const station=createPlumbedVacuumStation(THREE,{...(item.color?{color:item.color}:{})});destination.add(station);destination.userData.vacuumStation={...station.userData.vacuumStation};
      station.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    }else if(item.model==='metal_wrapped_pier'){
      const furnishing=createMetalWrappedPier(THREE,{...(item.color?{color:item.color}:{})});destination.add(furnishing);destination.userData.architecturalSolid=true;destination.userData.metalWrappedPier={...furnishing.userData.metalWrappedPier};furnishing.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    }else if(Object.hasOwn(PHOTO_FURNITURE,item.model)){
      const stone=item.model!=='marble_panel_base_table'&&(['fitted_bookcase','kitchen_base'].includes(item.model)||item.appearance?.material==='marble');
      const furnishing=createPhotoFurniture(THREE,item.model,{...(stone?{stoneMaterial:marbleMaterial()}:{}),stone:item.appearance?.material==='marble'});
      destination.add(furnishing);destination.userData.photoFurniture={...furnishing.userData.photoFurniture};
      if(furnishing.userData.overheadStructure){destination.userData.overheadStructure=true;if(Number.isFinite(furnishing.userData.overheadHeight))destination.userData.overheadHeight=furnishing.userData.overheadHeight;}
      if(furnishing.userData.furnitureLightKind){destination.userData.furnitureLightKind=furnishing.userData.furnitureLightKind;if(item.lightEntityId)destination.userData.lightEntityId=item.lightEntityId;}
      if(furnishing.userData.bedroomBed)destination.userData.bedroomBed={...furnishing.userData.bedroomBed};
      furnishing.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    }else if(['lounge_armchair','upholstered_chair','marble_island','island','waterfall_marble_island','waterfall_wood_island'].includes(item.model)){
      const furnishing=createSoftFurniture(THREE,item.model,item.model==='marble_island'?{stoneMaterial:marbleMaterial()}:{});
      destination.add(furnishing);destination.userData.softFurniture={...furnishing.userData.softFurniture};
      furnishing.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    } else if (['media_wall','stone_media_wall'].includes(item.model)) {
      const wall=createMediaWall(THREE,{stoneMaterial:marbleMaterial(),fullStone:item.model==='stone_media_wall'});
      destination.add(wall);destination.userData.mediaWall={...wall.userData.mediaWall};
      if(item.lightEntityId)destination.userData.lightEntityId=item.lightEntityId;
      wall.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    } else if (['angled_sofa_left','angled_sofa_right','angled_sofa_left_wood','angled_sofa_right_wood'].includes(item.model)) {
      const wood=item.model.endsWith('_wood');
      const sofa=createAngledSofa(THREE,{side:item.model.includes('_left')?'left':'right',accentMaterial:wood?'wood':'marble',...(!wood?{stoneMaterial:marbleMaterial()}:{})});
      destination.add(sofa);destination.userData.angledSofa={...sofa.userData.angledSofa};
      sofa.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    } else if (item.model === 'chaise_sofa_left' || item.model === 'chaise_sofa_right') {
      const sofa=createChaiseSofa(THREE,{side:item.model==='chaise_sofa_left'?'left':'right'});
      destination.add(sofa);destination.userData.chaiseSofa={...sofa.userData.chaiseSofa};
      sofa.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    } else if (item.model === "sofa") {
      box(1.8, 0.4, 0.8, teal, 0, 0.1, 0, 0.1);
      box(1.8, 0.45, 0.14, teal, 0, 0.5, 0.34);
      for (const x of [-0.45, 0.45]) box(0.8, 0.1, 0.6, cream, x, 0.5, 0, 0.08);
    } else if(item.model==='armchair') {
      box(.82,.35,.8,teal,0,.12,0,.08);box(.82,.5,.13,teal,0,.45,.34,.06);
      for(const x of [-.35,.35])box(.12,.32,.8,teal,x,.4);box(.58,.12,.62,cream,0,.47,-.03,.07);
    } else if(['drum_pair_coffee_table','drum_coffee_table','pedestal_side_table'].includes(item.model)) {
      const table=createDrumCoffeePair(THREE,{variant:item.model==='drum_coffee_table'?'main':item.model==='pedestal_side_table'?'side':'pair',...(item.appearance?.material==='marble'?{}:{topMaterial:new THREE.MeshStandardMaterial({color:wood,roughness:.62})})});destination.add(table);destination.userData.coffeePair={...table.userData.coffeePair};table.traverse(mesh=>{if(mesh.material)materials.set(mesh.material.uuid,mesh.material)});
    } else if(['coffee_table','marble_coffee_table','round_table','marble_round_table'].includes(item.model)) {
      const round=!['coffee_table','marble_coffee_table'].includes(item.model),radius=round?.55:.48,height=round?.74:.4;
      const top=cylinder(radius,.065,wood,0,height);
      if(['marble_round_table','marble_coffee_table'].includes(item.model)){top.material=marbleMaterial();materials.set(top.material.uuid,top.material);top.userData.furnitureSurface='marble';}
      cylinder(round?.09:.16,height,dark,0,0);
    } else if(item.model==='single_bed') {
      box(.95,.3,2,wood);box(.93,.18,1.98,cream,0,.3);box(.93,.1,1.3,teal,0,.48,.25);box(.98,.85,.1,wood,0,0,-.95);box(.7,.12,.38,cream,0,.48,-.65);
    } else if(['stacked_washer','stacked_washer_overhead','laundry_cabinet','laundry_sink_cabinet','laundry_sink_robot_cabinet','tall_storage_cabinet','laundry_tower_cabinet','washer','dryer'].includes(item.model)) {
      const laundry=item.model==='tall_storage_cabinet'?createTallStorageCabinet(THREE):item.model==='laundry_sink_robot_cabinet'?createLaundryCabinet(THREE,{sideCupboard:false,robotClearance:true,upperHeight:.5}):item.model==='laundry_sink_cabinet'?createLaundryCabinet(THREE,{sideCupboard:false}):item.model==='laundry_cabinet'?createLaundryCabinet(THREE):item.model==='laundry_tower_cabinet'?createLaundryTowerCabinet(THREE):['washer','dryer'].includes(item.model)?createLaundryAppliance(THREE,{kind:item.model}):createStackedWasher(THREE,{overhead:item.model==='stacked_washer_overhead'});
      destination.add(laundry);destination.userData.laundryFurniture={...laundry.userData.laundryFurniture};
      laundry.traverse(node=>{if(node.material)materials.set(node.material.uuid,node.material)});
    } else if(item.model==='utility_cabinet') {
      const cabinet=createUtilityCabinet(THREE,{stoneMaterial:marbleMaterial()});destination.add(cabinet);destination.userData.utilityCabinet={...cabinet.userData.utilityCabinet};
      cabinet.traverse(node=>{if(node.material)materials.set(node.material.uuid,node.material)});
    } else if(item.model==='smoked_display_cabinet') {
      const cabinet=createDisplayCabinet(THREE);destination.add(cabinet);destination.userData.displayCabinet={...cabinet.userData.displayCabinet};
      if(item.lightEntityId)destination.userData.lightEntityId=item.lightEntityId;
      cabinet.traverse(node=>{if(node.material)materials.set(node.material.uuid,node.material)});
    } else if(['tvstand','sideboard','nightstand','shoe_cabinet','bookcase'].includes(item.model)) {
      const shape={tvstand:[1.6,.45,.4],sideboard:[1.4,.85,.45],nightstand:[.5,.5,.45],shoe_cabinet:[.9,1,.35],bookcase:[.95,1.85,.32]}[item.model], [w,h,d]=shape;
      box(w,h,d,wood);if(item.model==='bookcase'){
        // Dark inset shelving and coloured books make the tall shelf distinct from closed cabinetry.
        box(w-.1,h-.12,.025,dark,0,.06,.5*d+.015,0);
        for(let row=0;row<4;row++){box(w-.08,.035,.1,wood,0,.08+row*.43,.5*d+.04,0);for(let i=0;i<5;i++)box(.08,.24+(i%2)*.06,.09,[teal,cream,0x6b7c83][i%3],-.3+i*.14,.1+row*.43,.5*d+.07,0);}
      }else {for(const x of [-w*.25,w*.25])box(w*.48,h*.94,.018,cream,x,h*.03,d/2+.01,.012);for(const x of [-w*.05,w*.05])box(.015,.1,.025,dark,x,h*.5,d/2+.03,0);}
    } else if(item.model==='rug') {
      box(2,.018,1.4,cream,0,0,0,.07);box(1.8,.004,1.2,teal,0,.018,0,.05);
    } else if(item.model==='bench'||item.model==='stool') {
      const w=item.model==='bench'?1.4:.42,d=item.model==='bench'?.45:.42;
      box(w,.08,d,wood,0,.44);for(const x of [-w*.4,w*.4])for(const z of [-d*.35,d*.35])box(.04,.44,.04,dark,x,0,z,0);
    } else if(item.model==='floor_lamp') {
      cylinder(.18,.04,dark);cylinder(.018,1.35,dark,0,.04);cylinder(.23,.3,cream,0,1.2);
    } else if (item.model === "bed") {
      const bed=createBedroomBed(THREE);destination.add(bed);destination.userData.bedroomBed={...bed.userData.bedroomBed};
      bed.traverse(node=>{if(node.material)materials.set(node.material.uuid,node.material)});
    } else if (["table","desk","marble_table"].includes(item.model)) {
      const top=box(item.model === "desk" ? 1.4 : 1.6, 0.07, 0.8, wood, 0, 0.74);
      if(item.model==='marble_table'){top.material=marbleMaterial();materials.set(top.material.uuid,top.material);top.userData.furnitureSurface='marble';}
      for (const x of [-0.6, 0.6])
        for (const z of [-0.28, 0.28]) box(0.05, 0.74, 0.05, dark, x, 0, z);
    } else if (item.model === "chair") chair(0, 0);
    else if (item.model === "wardrobe") box(1.3, 1.9, 0.55, 0xc2b29b);
    else if (item.model === "plant") plant(0, 0);
    else if (item.model === "tv") {
      box(1.2, 0.75, 0.07, dark, 0, 0.35);
      box(1.1, 0.65, 0.015, 0x5c747c, 0, 0.4, 0.045);
      box(0.4, 0.05, 0.25, dark, 0, 0);
    } else if (item.model === "washer") {
      box(0.65, 0.88, 0.65, white);
      sphere(0.23, dark, 0, 0.4, 0.34, 1, 1, 0.15);
    } else if (item.model === "ac") {
      box(0.95, 0.32, 0.23, white);
      box(0.8, 0.04, 0.25, dark, 0, 0.05);
    } else if (item.model === "fridge") {
      box(0.65, 1.8, 0.7, 0xc3cbca);
      box(0.03, 0.45, 0.035, dark, -0.2, 0.9, 0.37);
    }
  }
  // Recenter each semantic object so it can be picked, moved and rotated independently.
  for (const child of group.children) {
    if(child.userData.laundryFurniture?.floorOrigin)continue;
    const b = new THREE.Box3().setFromObject(child),
      c = b.getCenter(new THREE.Vector3());
    for (const mesh of child.children) {
      mesh.position.x -= c.x;
      mesh.position.z -= c.z;
    }
    child.position.set(c.x, 0, c.z);
  }
  // Only the original preset participates in automatic room fitting. Manual
  // metre models (including replacements) must never change its bounds.
  const manual = new THREE.Group();
  for (const child of [...group.children]) {
    if (!presetObjects.has(child)) manual.add(child);
  }
  group.rotation.y = (-(room.decor?.rotation || 0) * Math.PI) / 180;
  const bounds = group.children.length
      ? new THREE.Box3().setFromObject(group)
      : new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1)),
    size = bounds.getSize(new THREE.Vector3()),
    center = bounds.getCenter(new THREE.Vector3());
  const fit = Math.min(zone.width / size.x, zone.depth / size.z) * 0.86;
  const scale = Math.min(
    Math.min(fit, 1.2) * (room.decor?.scale || 1),
    fit / 0.88,
    (room.height - 0.25) / size.y,
  );
  const availableX = Math.max(0, (zone.width - size.x * scale) / 2),
    availableZ = Math.max(0, (zone.depth - size.z * scale) / 2);
  const offsetX = THREE.MathUtils.clamp(
    (room.decor?.x || 0) * zone.width,
    -availableX,
    availableX,
  );
  const offsetZ = THREE.MathUtils.clamp(
    (room.decor?.z || 0) * zone.depth,
    -availableZ,
    availableZ,
  );
  group.scale.setScalar(scale);
  group.position.set(
    zone.x + offsetX - center.x * scale,
    0.12 - bounds.min.y * scale,
    zone.z + offsetZ - center.z * scale,
  );
  group.updateMatrixWorld(true);
  manual.updateMatrixWorld(true);
  const result = new THREE.Group();
  for (const child of [...group.children, ...manual.children]) {
    if (presetObjects.has(child) && replacements.has(child.userData.key)) {
      group.remove(child);
      child.traverse(node => node.geometry?.dispose());
      continue;
    }
    const transform = child.matrixWorld.clone();
    child.removeFromParent();
    transform.decompose(child.position, child.quaternion, child.scale);
    child.updateMatrix();
    const q = child.quaternion;
    const yaw = Math.atan2(
      2 * (q.w * q.y + q.x * q.z),
      1 - 2 * (q.y * q.y + q.z * q.z),
    );
    child.rotation.set(0, yaw, 0);
    const override = room.decor?.items?.find(
      (item) => item.id === child.userData.key,
    );
    child.userData.baseScale = scale;
    if (override?.model) {
      // User-added furniture uses the model's metre dimensions. Only room
      // presets fit the room automatically; calibration must not grow a chair.
      child.userData.baseScale=1;
      child.position.x=override.x ?? zone.x;child.position.z=override.z ?? zone.z;
      child.position.y=0;child.updateMatrixWorld(true);
      child.position.y=child.userData.laundryFurniture?.floorOrigin ? .12 :.12-new THREE.Box3().setFromObject(child).min.y;
    }
    if (override?.x !== undefined) child.position.x = override.x;
    if (override?.z !== undefined) child.position.z = override.z;
    if (override?.rotation !== undefined)
      child.rotation.set(0, (-override.rotation * Math.PI) / 180, 0);
    if(override?.y!==undefined)child.position.y+=override.y;
    child.scale.multiplyScalar(override?.scale || 1);
    stretchFurniture(child,override?.axisScale);
    child.visible = !override?.hidden;
    child.userData.label = override?.name || child.userData.label;
    child.userData.model = override?.model || null;
    child.userData.appearance=override?.appearance ? {...override.appearance}:null;
    recordFurnitureColors(child,override?.color);
    if(override?.color)tintFurniture(child,override.color);
    attachDecorativeLightFixtures(THREE,child,override);
    result.add(child);
  }
  const retainedMaterials=new Set();result.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])retainedMaterials.add(material)});
  for(const material of materials.values())if(!retainedMaterials.has(material))material.dispose();
  result.userData.decorative = true;
  return result;
}


// Dimensions and colors come from an observed room description, not a room preset.
function reconstructedFurnishing(room) {
 const result=new THREE.Group();
 const material=(color,roughness=.7)=>new THREE.MeshStandardMaterial({color,roughness,metalness:.06});
 for(const [index,item] of room.decor.reconstruction.items.entries()){
  if(room.decor.items?.some(override=>override.id==='observed_'+index&&override.model))continue;
  const g=new THREE.Group();g.position.set(item.x,.12+(item.y||0),item.z);g.rotation.y=-item.rotation*Math.PI/180;
  g.userData={type:'furniture',id:room.id+'::observed_'+index,roomId:room.id,key:'observed_'+index,label:item.name+' · 照片参考',baseScale:1};
  const w=item.width,d=item.depth,h=item.height,c=item.color;
  const box=(a,b,k,x=0,y=0,z=0,color=c)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(a,b,k),material(color));m.position.set(x,y+b/2,z);m.castShadow=true;m.receiveShadow=true;g.add(m);return m;};
  const cylinder=(radius,height,x,y,z,color=c)=>{const m=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,height,48),material(color,.3));m.position.set(x,y+height/2,z);m.castShadow=true;m.receiveShadow=true;g.add(m);return m;};
  const legs=(height,spanX=w*.38,spanZ=d*.36)=>{for(const x of [-spanX,spanX])for(const z of [-spanZ,spanZ])box(.035,height,.035,x,0,z,'#444449');};
  if(item.kind==='sofa'){
   legs(.15);box(w,.26,d,0,.15);box(w,h-.3,.16,0,.3,d/2-.08);
   for(const x of [-w/2+.08,w/2-.08])box(.16,.38,d,x,.24);
   for(let i=0;i<3;i++){const seat=box((w-.38)/3,.12,d-.23,-w/2+.19+(i+.5)*(w-.38)/3,.41,-.04,'#dedbd3');seat.material.roughness=.98;}
   for(const x of [-w*.32,w*.25])box(.32,.3,.12,x,.55,d*.28,'#c4c0b6');
  }else if(item.kind==='chair'){
   legs(.32);box(w,.15,d,0,.32);box(w,h-.42,.12,0,.42,d/2-.06);box(.08,.25,d,-w/2,.4);box(.08,.25,d,w/2,.4);
  }else if(item.kind==='coffee'){
   cylinder(w*.35,h-.05,0,0,0,'#766356');const top=cylinder(w/2,.055,0,h-.055,0,c);top.scale.z=d/w;
   box(.23,.025,.15,.13,h+.005,.05,'#d6d1c8');
  }else if(item.kind==='dining'){
   legs(h-.08);box(w,.08,d,0,h-.08);
   cylinder(.09,.32,w*.27,h,0,'#a6b69c');
  }else if(item.kind==='tvwall'){
   box(w,h,d,0,0,0,'#d6d6d1');
   // Deterministic stone veins keep the inferred material lightweight and local.
   for(let i=0;i<11;i++){const vein=box(.012,h,.006,-w/2+(i+.5)*w/11,0,d/2+.004,'#9a9c99');vein.rotation.z=(i%3-1)*.23;}
   box(w*.77,h*.5,.07,0,h*.36,d/2+.04,'#10191c');
   box(w*.9,.3,.36,0,.1,d/2+.17,'#353538');
   box(w*.77,.15,.02,0,.46,d/2+.045,'#b1a489');
  }else if(item.kind==='bed'){
   box(w,h*.3,d,0,0,0,'#8a7460');
   box(w*.96,h*.22,d*.96,0,h*.3,0,'#e7e2d9');
   box(w*.96,h*.1,d*.68,0,h*.52,d*.13,c);
   box(w,h,d*.06,0,0,-d*.47,'#8a7460');
   for(const x of [-w*.24,w*.24])box(w*.4,h*.13,d*.19,x,h*.52,-d*.31,'#eeeae3');
  }else if(item.kind==='desk'){
   box(w,h*.08,d,0,h*.92,0,c);
   for(const x of [-w*.42,w*.42])for(const z of [-d*.38,d*.38])box(w*.035,h*.92,d*.045,x,0,z,'#45484b');
   box(w*.3,h*.22,d*.8,w*.31,h*.65,0,'#b8ab98');
  }else if(item.kind==='wardrobe'){
   box(w,h,d,0,0,0,c);
   for(const x of [-w*.25,w*.25])box(w*.485,h*.97,d*.03,x,h*.015,d*.485,'#c6b9a7');
   for(const x of [-w*.035,w*.035])box(w*.015,h*.18,d*.03,x,h*.44,d*.485,'#4b5052');
  }else if(item.kind==='fridge'){
   box(w,h,d,0,0,0,c);
   box(w*.98,h*.009,d*.025,0,h*.65,d*.4875,'#5a6062');
   for(const y of [h*.35,h*.78])box(w*.035,h*.2,d*.03,-w*.34,y,d*.485,'#51595c');
  }else if(item.kind==='washer'){
   box(w,h,d,0,0,0,c);
   const rim=new THREE.Mesh(new THREE.CylinderGeometry(Math.min(w,h)*.34,Math.min(w,h)*.34,d*.03,32),material('#535d63',.25));
   rim.rotation.x=Math.PI/2;rim.position.set(0,h*.46,d*.485);g.add(rim);
   const glass=new THREE.Mesh(new THREE.CylinderGeometry(Math.min(w,h)*.27,Math.min(w,h)*.27,d*.012,32),material('#263c46',.15));
   glass.rotation.x=Math.PI/2;glass.position.set(0,h*.46,d*.494);g.add(glass);
   box(w*.9,h*.12,d*.025,0,h*.83,d*.4875,'#d6dadb');
  }else if(item.kind==='window'){
   const glass=box(w,h,.035,0,0,0,'#9aadb3');glass.material.transparent=true;glass.material.opacity=.16;glass.material.depthWrite=false;for(let i=0;i<4;i++)box(.035,h,.05,-w/2+i*w/3,0,.025,'#46565e');
   box(w,.04,.05,0,h/2,.025,'#46565e');
  }else if(item.kind==='curtain'){
   for(let i=0;i<16;i++)box(w/16*.9,h,.07,(i+.5)*w/16-w/2,0,Math.sin(i)*.04,c);
   box(w+.08,.035,.08,0,h+.025,0,'#b2b0a9');
  }else if(item.kind==='vent'){
   box(w,h,d);for(let i=0;i<5;i++)box(w*.94,.012,d+.005,0,(i+.8)*h/6,0,'#5c6463');
  }else if(item.kind==='plant'){
   cylinder(w*.22,h*.3,0,0,0,'#c6c2b4');
   for(let i=0;i<7;i++){const m=new THREE.Mesh(new THREE.SphereGeometry(w*.22,12,8),material('#58705a'));m.scale.set(.55,1.4,.7);m.position.set(Math.cos(i*2.4)*w*.18,h*.55+i*h*.035,Math.sin(i*2.4)*w*.18);g.add(m);}
  }
  // The declared metre box is the common contract for rendering, containment
  // and collision checks. Proxy details must never protrude beyond it.
  const content=new THREE.Group();for(const child of [...g.children])content.add(child);
  content.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(content),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
  if(size.x>0&&size.y>0&&size.z>0){content.scale.set(w/size.x,h/size.y,d/size.z);content.position.set(-center.x*content.scale.x,-bounds.min.y*content.scale.y,-center.z*content.scale.z);}
  g.add(content);
  const override=room.decor?.items?.find(v=>v.id===g.userData.key);
  if(override?.x!==undefined)g.position.x=override.x;
  if(override?.z!==undefined)g.position.z=override.z;
  if(override?.rotation!==undefined)g.rotation.y=-override.rotation*Math.PI/180;
  g.scale.multiplyScalar(override?.scale||1);stretchFurniture(g,override?.axisScale);g.visible=!override?.hidden;
  g.userData.label=override?.name||g.userData.label;
  recordFurnitureColors(g,override?.color,item.color);
  if(override?.color)tintFurniture(g,override.color,true);
  attachDecorativeLightFixtures(THREE,g,override);
  result.add(g);
 }
 result.userData.decorative=true;return result;
}
