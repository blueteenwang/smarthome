import * as THREE from '../vendor/three/three.module.min.js';

const OFF=new Set(['off','standby']),LIT=new Set(['on','idle','playing','paused','buffering']);
const ANIMATED=new Set(['on','idle','buffering','playing']);
const MODES=Object.freeze({off:0,on:1,idle:1,buffering:1,playing:2,paused:3,unknown:4});
function hash(value) {
  let result=2166136261;
  for(let i=0;i<value.length;i++)result=Math.imul(result^value.charCodeAt(i),16777619);
  return (result>>>0)/4294967296;
}
const text=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,160):null;
function observedAt(entity) {
  const at=entity?.stateObservation?.confirmedAt;
  return Number.isFinite(at)?at:Number.isFinite(entity?.observationAt)?entity.observationAt:null;
}
/** An observation clock is independent of HA's unchanged-state last_updated. */
export function televisionScreenState(entity,{now=Date.now(),createdAt=now,maxAgeMs=60000}={}) {
  return stateAt(entity,now,createdAt,maxAgeMs);
}
function stateAt(entity,now,createdAt,maxAgeMs) {
  if(!entity||entity.available===false||entity.stateObservation?.status==='stale')return 'unknown';
  const at=observedAt(entity)??createdAt;
  const age=Number.isFinite(maxAgeMs)&&maxAgeMs>=0?maxAgeMs:60000;
  if(!Number.isFinite(now)||!Number.isFinite(at)||at>now||now-at>age)return 'unknown';
  const state=String(entity.state||'').toLowerCase();
  return OFF.has(state)?'off':LIT.has(state)?state:'unknown';
}

const VERTEX=`
varying vec2 vScreenUv;
#include <clipping_planes_pars_vertex>
void main(){
  vScreenUv=uv;
  vec4 mvPosition=modelViewMatrix*vec4(position,1.0);
  gl_Position=projectionMatrix*mvPosition;
  #include <clipping_planes_vertex>
}`;
const FRAGMENT=`
uniform float uPhase;
uniform float uSeed;
uniform float uMode;
uniform sampler2D uPreview;
uniform float uUsePreview;
varying vec2 vScreenUv;
#include <clipping_planes_pars_fragment>
void main(){
  #include <clipping_planes_fragment>
  vec2 uv=vScreenUv;
  vec3 color=vec3(0.002,0.003,0.005);
  if(uUsePreview>0.5){
    vec3 video=texture2D(uPreview,uv).rgb;
    color=mix(video/12.92,pow((video+0.055)/1.055,vec3(2.4)),step(vec3(0.04045),video));
  }else if(uMode>0.5&&uMode<3.5){
    // Large, continuous motion remains readable on a small television in the whole-home view.
    float t=uPhase+uSeed*6.28318;
    color=mix(vec3(0.012,0.022,0.09),vec3(0.025,0.16,0.23),uv.y);
    vec2 starUv=vec2(fract(uv.x+t*0.12),uv.y)*vec2(12.0,7.0);
    vec2 cell=floor(starUv),point=fract(starUv)-0.5;
    float random=fract(sin(dot(cell,vec2(127.1,311.7)))*43758.5453);
    float star=(1.0-smoothstep(0.035,0.095,length(point)))*step(0.42,random);
    color+=vec3(0.40,0.65,0.8)*star;
    vec2 planet=uv-vec2(0.57+0.21*sin(t*0.9),0.53+0.16*cos(t*0.9));
    planet.x*=1.89655;
    float radius=length(planet),disk=1.0-smoothstep(0.18,0.19,radius);
    float band=0.5+0.5*sin(planet.y*35.0+t*2.0);
    vec3 planetColor=mix(vec3(0.02,0.36,0.48),vec3(0.55,0.25,0.07),band);
    planetColor*=0.55+0.45*clamp(0.5+planet.x*2.0-planet.y,0.0,1.0);
    color=mix(color,planetColor,disk);
    float ring=1.0-smoothstep(0.009,0.022,abs(length(vec2(planet.x,planet.y*3.0))-0.30));
    color=mix(color,vec3(0.68,0.47,0.16),ring*0.85);
    vec2 ship=uv-vec2(fract(t*0.17)*1.4-0.2,0.30+0.09*sin(t*1.6));
    float body=step(abs(ship.y),0.034)*step(-0.055,ship.x)*step(ship.x,0.045);
    float nose=step(abs(ship.y),max(0.0,(0.09-ship.x)*0.75))*step(0.045,ship.x)*step(ship.x,0.09);
    float flame=step(abs(ship.y),0.025)*step(-0.13-0.02*sin(t*15.0),ship.x)*step(ship.x,-0.055);
    color=mix(color,vec3(0.85,0.33,0.035),flame);
    color=mix(color,vec3(0.68,0.86,0.90),max(body,nose));
    color*=0.85+0.15*sin(3.14159*uv.x)*sin(3.14159*uv.y);
    // Tiny pause bars describe a HA state, not a real video frame.
    if(uMode>2.5&&uv.y<0.10&&uv.y>0.035&&((uv.x>0.04&&uv.x<0.054)||(uv.x>0.066&&uv.x<0.080)))color=vec3(0.5);
  }else if(uMode>3.5){
    float line=step(0.48,uv.y)*step(uv.y,0.515)*step(0.42,uv.x)*step(uv.x,0.58);
    color+=vec3(0.07,0.08,0.09)+line*0.18;
  }
  gl_FragColor=vec4(color,1.0);
  #include <colorspace_fragment>
}`;

/** One silent, local illustrative screen. No URL, real video, texture or model call. */
export function createTelevisionScreen(entity,{previousTelevisionDisplay,now=Date.now(),maxAgeMs=60000}={}) {
  const attributes=entity?.attributes||{},id=entity?.entity_id||'';
  const contentKey=hash(String(attributes.media_content_id||'').slice(0,2048)+'\n'+String(attributes.media_title||'').slice(0,160));
  const prior=previousTelevisionDisplay?.entityId===id?previousTelevisionDisplay:null;
  const previous=previousTelevisionDisplay?.entityId===id&&previousTelevisionDisplay.contentKey===contentKey?previousTelevisionDisplay:null;
  const duration=Number.isFinite(attributes.media_duration)&&attributes.media_duration>=0?attributes.media_duration:null;
  const reported=Number.isFinite(attributes.media_position)&&attributes.media_position>=0?attributes.media_position:null;
  const position=reported??(Number.isFinite(previous?.position)?previous.position:null);
  const display={kind:'local-illustration',source:'local-generated',label:'本地示意动画 · 非电视实况',isMirror:false,
    entityId:id,entity,contentKey,createdAt:now,maxAgeMs,
    title:text(attributes.media_title),duration,position:position===null?null:duration===null?position:Math.min(position,duration),
    positionSource:reported!==null?'ha-reported':position!==null?'ha-last-known':null,
    positionObservedAt:reported!==null?observedAt(entity):previous?.positionObservedAt??null,
    phase:Number.isFinite(prior?.phase)?prior.phase%3600:0,seed:hash(id),state:'unknown',animating:false,disposed:false};
  const material=new THREE.ShaderMaterial({uniforms:{uPhase:{value:display.phase},uSeed:{value:display.seed},uMode:{value:4},uPreview:{value:null},uUsePreview:{value:0}},
    vertexShader:VERTEX,fragmentShader:FRAGMENT,toneMapped:false,clipping:true});
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1.1,.58),material);
  mesh.position.set(0,.12,.052);mesh.userData.televisionScreen=true;
  display.mesh=mesh;display.material=material;display.uniforms=material.uniforms;
  material.addEventListener('dispose',()=>{display.disposed=true;display.animating=false;display.uniforms.uPreview.value=null;});
  tickTelevisionScreen(display,0,{now,active:false});
  return {mesh,display};
}

/** A caller-owned, explicitly selected preview; never a television mirror.
 * The scene owns video playback, same-origin access and texture disposal.
 */
export function setTelevisionPreviewTexture(display,texture,{independent=false}={}) {
  if(!display||display.disposed||texture!==null&&texture?.isTexture!==true)return false;
  display.uniforms.uPreview.value=texture;
  display.previewIndependent=Boolean(texture&&independent===true);
  display.kind=texture?(display.previewIndependent?'3d-content-playback':'jellyfin-preview'):'local-illustration';
  display.source=texture?(display.previewIndependent?'jellyfin-content':'jellyfin-preview'):'local-generated';
  display.label=texture?(display.previewIndependent?'3D 内容播放 · 非电视实况':'Jellyfin 内容预览 · 非电视实况'):'本地示意动画 · 非电视实况';
  display.isMirror=false;
  tickTelevisionScreen(display,0,{now:display.lastNow??display.createdAt});
  return true;
}

/** Budget and visibility are supplied by the scene; clocks freeze when denied.
 * Tick changes scalar uniforms only, never allocating GPU resources or media.
 */
export function tickTelevisionScreen(display,delta,{active=true,reduced=false,animate=true,now=Date.now()}={}) {
  if(!display||display.disposed)return false;
  const state=stateAt(display.entity,now,display.createdAt,display.maxAgeMs);
  display.lastNow=now;display.state=state;display.uniforms.uMode.value=MODES[state];
  const preview=display.uniforms.uPreview.value!==null;
  display.uniforms.uUsePreview.value=preview&&active&&(display.previewIndependent||LIT.has(state))?1:0;
  display.animating=!preview&&active&&!reduced&&animate&&ANIMATED.has(state);
  if(display.animating&&Number.isFinite(delta)&&delta>0){
    display.phase=(display.phase+Math.min(.1,delta))%3600;
    display.uniforms.uPhase.value=display.phase;
  }
  return true;
}
