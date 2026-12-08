import {roundedBox} from './chaise-sofa.mjs';
export const SMART_PLUG_BODIES=Object.freeze({smart_plug:Object.freeze([.065,.055,-.0375,.0375]),wall_socket:Object.freeze([.086,.018,-.043,.043]),power_strip:Object.freeze([.25,.055,-.0275,.0275])});
export function smartPlugOn(entity){return entity?.entity_id?.startsWith('switch.')===true&&entity.state==='on'&&entity.available!==false&&entity.sourceReady!==false&&!['stale','unknown','unavailable','error'].includes(entity.stateObservation?.status);}
export function syncSmartPlugVisual(display,entity=display?.entity){
 if(!display?.indicator?.material)return false;display.entity=entity;const on=smartPlugOn(entity),material=display.indicator.material;if(display.on===on&&display.material===material)return false;
 material.color.set(on?'#78b9aa':'#65716f');material.emissive.set('#78b9aa');material.emissiveIntensity=on?.4:0;display.on=on;display.material=material;return true;
}
export function createSmartPlugVisual(T,{style='smart_plug',color='#eceeea',entity}={}){
 const size=SMART_PLUG_BODIES[style];if(!size)throw new RangeError('Unknown socket style');const [width,depth,bottom,top]=size,height=top-bottom,root=new T.Group();root.name=style;
 const shell=new T.MeshStandardMaterial({color,roughness:.62,metalness:0});shell.name='socket_adjustable_shell';shell.userData.furnitureFinish=true;
 const body=new T.Mesh(roundedBox(T,width,height,depth-.001,Math.min(.005,height/8)),shell);body.position.z=-.0005;body.name='socket_shell';root.add(body);
 const dark=new T.MeshStandardMaterial({color:'#31383a',roughness:.9}),positions=[],cells=style==='power_strip'?[-.075,0,.075]:[0];
 for(const center of cells)for(const [x,y,angle]of [[-.01,.006,-.2],[.01,.006,.2],[0,-.011,0]])positions.push({x:center+x,y,angle});
 const holes=new T.InstancedMesh(new T.BoxGeometry(.0035,.011,.001),dark,positions.length),matrix=new T.Matrix4(),q=new T.Quaternion();positions.forEach((p,i)=>{q.setFromAxisAngle(new T.Vector3(0,0,1),p.angle);matrix.compose(new T.Vector3(p.x,p.y,depth/2-.0005),q,new T.Vector3(1,1,1));holes.setMatrixAt(i,matrix)});holes.name='socket_recessed_contact_slots';holes.computeBoundingBox();holes.computeBoundingSphere();root.add(holes);
 const indicator=new T.Mesh(new T.BoxGeometry(.008,.002,.001),new T.MeshStandardMaterial({color:'#65716f',emissive:'#78b9aa',emissiveIntensity:0,roughness:.6}));indicator.name='socket_reported_power_indicator';indicator.position.set(style==='power_strip'?.105:0,style==='power_strip'?0:-height*.34,depth/2-.0005);root.add(indicator);
 root.traverse(node=>{if(node.isMesh){node.castShadow=false;node.receiveShadow=false;}});
 const display={entity,indicator,on:null};syncSmartPlugVisual(display,entity);return {root,display};
}

/** Conservative automatic presentation; device/entity identity and controls stay untouched. */
export function automaticSocketModel(entity){
 if(!entity?.entity_id?.startsWith('switch.'))return null;
 const a=entity.attributes||{},name=[a.friendly_name,a.entity_name,entity.display_name,entity.displayName,entity.name].filter(x=>typeof x==='string').join(' ');
 if(['diagnostic','config'].includes(entity.entity_category||a.entity_category)||/儿童锁|童锁|指示灯|背光|状态灯|模式|按键|倒计时|定时|故障|诊断|恢复状态|上电状态|indicator|backlight|child.?lock|\bmode\b|timer|countdown|diagnostic|\bled\b/i.test(name))return null;
 if(/插排|插线板|power[ _-]?strip/i.test(name))return 'power_strip';
 if(a.device_class==='outlet'||/智能插座|smart[ _-]?(?:plug|socket)/i.test(name))return 'smart_plug';
 return null;
}
