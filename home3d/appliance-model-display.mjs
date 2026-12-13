/** Read-only screens mounted in appliance local space; never dispatches commands. */
export const APPLIANCE_DISPLAY_ANCHORS = Object.freeze({
  fridge:Object.freeze({x:.16,y:1.13,z:.356,width:.22,height:.26}),
  washer:Object.freeze({x:.07,y:.817,z:.307,width:.28,height:.078}),
  climate:Object.freeze({x:0,y:.027,z:.100,width:.30,height:.09}),
  tower_ac:Object.freeze({x:0,y:1.42,z:.203,width:.14,height:.075}),
});
const COLORS={active:'#a2f1df',idle:'#c8d8da',warning:'#ffc978',unknown:'#94a4ac'};
const text=value=>typeof value==='string'||typeof value==='number'?String(value).slice(0,40):'--';
function presentation(kind,state){
  const available=state?.available===true;
  const indicator=Object.hasOwn(COLORS,state?.indicator)?state.indicator:'unknown';
  const limit=kind==='fridge'?Math.max(2,Math.min(4,state?.lines?.length||2)):kind==='washer'?3:Math.max(2,Math.min(3,state?.lines?.length||2));
  const defaults=kind==='fridge'?['冷藏','冷冻']:kind==='washer'?['阶段','剩余','进度']:['设定','室温'];
  const lines=Array.from({length:limit},(_,index)=>({label:text(state?.lines?.[index]?.label??defaults[index]),value:text(state?.lines?.[index]?.value??'--')}));
  return {available,indicator,lines,door:kind==='fridge'&&typeof state?.doorOpen==='boolean'?state.doorOpen:null};
}
function paint(context,canvas,kind,state){
  const {width:w,height:h}=canvas,color=COLORS[state.indicator];
  context.clearRect(0,0,w,h);context.fillStyle='#102025';context.fillRect(0,0,w,h);
  context.fillStyle=color;context.beginPath();context.arc(w*.045,h*.11,Math.max(3,h*.025),0,Math.PI*2);context.fill();
  context.textBaseline='middle';context.textAlign='left';
  if(kind==='fridge'){
    state.lines.forEach((line,index)=>{
      const many=state.lines.length>2,y=h*(many?.19+index*.205:.27+index*.34),labelSize=many?.055:.085,valueSize=many?.115:.19;context.fillStyle='#a1b7bc';context.font=`500 ${Math.round(h*labelSize)}px sans-serif`;context.fillText(line.label,w*.1,y-h*(many?.045:.085),w*.8);
      context.fillStyle=color;context.font=`600 ${Math.round(h*valueSize)}px sans-serif`;context.fillText(line.value,w*.1,y+h*(many?.04:.065),w*.8);
    });
    if(state.door!==null&&state.lines.length<=2){context.fillStyle=state.door?'#ffc978':'#a1b7bc';context.font=`500 ${Math.round(h*.07)}px sans-serif`;context.fillText(state.door?'门已打开':'门已关闭',w*.1,h*.91,w*.8);}
  }else{
    const count=state.lines.length,column=w/count;
    state.lines.forEach((line,index)=>{
      context.fillStyle='#a1b7bc';context.font=`500 ${Math.round(h*.18)}px sans-serif`;context.fillText(line.label,column*index+column*.09,h*.28,column*.82);
      context.fillStyle=color;context.font=`600 ${Math.round(h*.37)}px sans-serif`;context.fillText(line.value,column*index+column*.09,h*.68,column*.82);
    });
  }
  // An explicit unavailable signal never resembles a healthy operating LED.
  if(!state.available){context.strokeStyle='#94a4ac';context.lineWidth=Math.max(2,h*.015);context.beginPath();context.moveTo(w*.026,h*.09);context.lineTo(w*.064,h*.13);context.stroke();}
}
export function createApplianceModelDisplay(THREE,{kind,parent=null,anchor={},createCanvas=()=>globalThis.document?.createElement?.('canvas')}={}){
  const base=APPLIANCE_DISPLAY_ANCHORS[kind];if(!base)return null;
  const position={...base,...anchor};
  for(const key of ['x','y','z','width','height'])if(!Number.isFinite(position[key])||(['width','height'].includes(key)&&position[key]<=0))throw new RangeError('Invalid appliance display anchor');
  const root=new THREE.Group();root.name='appliance_reported_screen';root.userData.applianceModelDisplay={kind,reportedOnly:true};
  root.position.set(position.x,position.y,position.z);root.rotation.set(position.rotationX||0,position.rotationY||0,position.rotationZ||0);
  let canvas,context;try{canvas=createCanvas();if(canvas){canvas.width=kind==='fridge'?256:512;canvas.height=kind==='fridge'?320:128;context=canvas.getContext('2d');}}catch{}
  let texture=null,material=null,geometry=null,screen=null,disposed=false,snapshot=null;
  if(context){
    texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.minFilter=THREE.LinearFilter;texture.magFilter=THREE.LinearFilter;texture.generateMipmaps=false;
    material=new THREE.MeshBasicMaterial({map:texture,color:0xffffff,toneMapped:false,depthWrite:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
    geometry=new THREE.PlaneGeometry(position.width,position.height);screen=new THREE.Mesh(geometry,material);screen.name='reported_machine_screen_surface';screen.userData.applianceReportedScreen=true;screen.raycast=()=>{};screen.castShadow=false;screen.receiveShadow=false;root.add(screen);
    // Existing tree disposal discovers texture ownership through the material map.
    Object.defineProperty(root.userData,'displayTexture',{value:texture,enumerable:false,configurable:true});
  }
  parent?.add(root);
  const update=state=>{
    if(disposed||!context)return false;
    const count=state?.lines?.length||0;let same=snapshot&&snapshot.available===state?.available&&snapshot.indicator===state?.indicator&&snapshot.doorOpen===state?.doorOpen&&snapshot.count===count;
    if(same)for(let i=0;i<Math.min(4,count);i++)if(snapshot.lines[i]?.label!==state.lines[i]?.label||snapshot.lines[i]?.value!==state.lines[i]?.value){same=false;break;}
    if(same)return false;
    const next=presentation(kind,state);paint(context,canvas,kind,next);snapshot={available:state?.available,indicator:state?.indicator,doorOpen:state?.doorOpen,count,lines:(state?.lines||[]).slice(0,4).map(line=>({label:line?.label,value:line?.value}))};texture.needsUpdate=true;root.userData.reportedDisplay=next;return true;
  };
  const dispose=()=>{if(disposed)return;disposed=true;root.removeFromParent();geometry?.dispose();material?.dispose();texture?.dispose();if(canvas){canvas.width=1;canvas.height=1;}root.clear();};
  update(null);
  return {root,screen,update,dispose,get texture(){return texture;},get disposed(){return disposed;}};
}
