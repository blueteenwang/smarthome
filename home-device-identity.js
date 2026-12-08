/* Conservative display identity only. Never changes HA entities or control capabilities. */
(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;
  root.HomeDeviceIdentity=api;
})(typeof globalThis==='object'?globalThis:this,()=>{
  const read=(object,key)=>{
    try{if(!object||typeof object!=='object')return undefined;const descriptor=Object.getOwnPropertyDescriptor(object,key);return descriptor&&Object.prototype.hasOwnProperty.call(descriptor,'value')?descriptor.value:undefined;}catch{return undefined;}
  };
  const text=value=>typeof value==='string'?value.trim():'';
  const excluded=/指示灯|背光|状态灯|诊断|故障|信号灯|indicator|backlight|diagnostic/i;
  // Infer a functional name only from distinct tokens; a panel or button is not a lamp.
  function lightName(value){
    if(!value||excluded.test(value))return null;
    const candidates=value.split(/\s+/u).filter(token=>
      token.length<=60&&!/开关|面板|按键|[左右中]键|[左右中][一二三四五六七八九十]?键|[左右中]路|switch|button|panel/i.test(token)&&
      /^(?=.*[^灯带])[^,，;；:：/\\|+＆&]+(?:灯带|灯)$/u.test(token));
    const names=[...new Set(candidates)];
    return names.length===1?names[0]:null;
  }
  const visual=name=>/灯带$/.test(name)?'strip_light':/筒灯$/.test(name)?'downlight':/(主灯|吸顶灯)$/.test(name)?'ceiling_light':'light';
  function identity(entity,options={}){
    const attributes=read(entity,'attributes'),id=text(read(entity,'entity_id'));
    const friendly=text(read(attributes,'friendly_name'));
    const structured=[['display_name',read(entity,'display_name')],['displayName',read(entity,'displayName')],['name',read(entity,'name')],['attributes.entity_name',read(attributes,'entity_name')],['attributes.display_name',read(attributes,'display_name')]];
    const field=structured.find(([,value])=>text(value));
    const originalName=friendly||(field?text(field[1]):id)||'设备';
    const actual=id.split('.')[0],eligible=actual==='light'||actual==='switch';
    let name=originalName,source=friendly?'friendly_name':field?field[0]:id?'entity_id':'fallback';
    const custom=text(read(options,'customName'));
    if(custom){name=custom;source='custom';}
    else if(field){name=text(field[1]);source=field[0];}
    else {const concise=eligible?lightName(friendly):null;if(concise){name=concise;source='friendly_name.light';}}
    // A custom display label does not establish that a switch powers a light.
    const functionName=lightName(field?text(field[1]):friendly);
    const visualModel=eligible&&!excluded.test(originalName)&&(functionName?visual(functionName):actual==='light'?'light':undefined);
    return {name,...(visualModel?{visualModel}:{}),source,originalName};
  }
  return Object.freeze({identity});
});
