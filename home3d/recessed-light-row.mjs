import {createRecessedDownlights} from './recessed-downlight.mjs';
export function recessedRowMetrics(appearance={}){
 const count=appearance.lightCount??4,spacing=appearance.lightSpacing??1.2,diameter=appearance.lightDiameter??.11;
 if(!Number.isInteger(count)||count<1||count>12||!Number.isFinite(spacing)||spacing<.2||spacing>5||!Number.isFinite(diameter)||diameter<.05||diameter>.3)throw new RangeError('成排筒灯数量或间距无效');
 return {count,spacing,diameter,width:(count-1)*spacing+diameter,depth:diameter,bottom:.014,top:.02};
}
/** A single circuit with repeated local parts. Caller owns its shared diffuser. */
export function createRecessedLightRow(T,{lightCount=4,lightSpacing=1.2,lightDiameter=.11,diffuserMaterial,frameColor='#f2f1eb'}={}){
 const metrics=recessedRowMetrics({lightCount,lightSpacing,lightDiameter});if(!diffuserMaterial?.isMaterial)throw new TypeError('成排筒灯需要共享灯光材质');
 const root=createRecessedDownlights(T,{diameter:metrics.diameter,bottom:metrics.bottom,top:metrics.top,positions:Array.from({length:metrics.count},(_,i)=>({x:(i-(metrics.count-1)/2)*metrics.spacing,z:0})),diffuserMaterial,frameColor,names:{rim:'recessed_row_trim_rings',diffuser:'recessed_row_downward_diffusers',ring:'recessed_row_inner_rings',reflector:'recessed_row_reflector_cups'}});
 root.name='recessed_light_row';root.userData.recessedRow={...metrics};return root;
}
