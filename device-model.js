/* Pure UI capability model. Feature values follow Home Assistant entity contracts. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./home-device-identity'));else root.DeviceModel=factory(root.HomeDeviceIdentity)})(typeof globalThis==='object'?globalThis:this,(Identity)=>{
 const finite=v=>typeof v==='number'&&Number.isFinite(v);
 const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
 const names={light:'灯光',cover:'窗帘',climate:'温控',fan:'风扇',switch:'开关',media_player:'影音',sensor:'传感器',binary_sensor:'传感器',select:'选项'};
 const modes={off:'关闭',cool:'制冷',heat:'制热',auto:'自动',heat_cool:'自动温控',fan_only:'送风',dry:'除湿',on:'开启',open:'已打开',closed:'已合拢',opening:'正在打开',closing:'正在合拢',playing:'正在播放',paused:'已暂停',idle:'待机',standby:'待机',buffering:'缓冲中',low:'低风',medium:'中风',high:'高风',normal:'标准',natural:'自然风',sleep:'睡眠',vertical:'上下摆风',horizontal:'左右摆风',both:'全向摆风',quiet:'静音',unavailable:'暂不可用',unknown:'状态未知',forward:'正向',reverse:'反向'};
 function displayName(d,customName){
  const raw=d?.attributes?.friendly_name;
  return Identity?.identity(d,{customName}).name||customName||raw||'未命名设备';
 }
 function describe(d){
  const a=d.attributes||{},domain=(d.entity_id||'').split('.')[0],available=d.available!==false&&typeof d.state==='string'&&d.state.length>0&&!['unavailable','unknown'].includes(d.state);
  const m={domain,name:displayName(d),kind:names[domain]||'设备',state:d.state,available,actions:[],ranges:[],selects:[],color:false,quick:null,visual:domain,value:modes[d.state]||d.state||'未知',unit:''};
  if(domain==='switch'&&Identity?.identity(d).visualModel)m.kind='灯光';
  const has=(bit,fallback=false)=>finite(a.supported_features)?(a.supported_features&bit)===bit:fallback;
  const action=(key,label,service,params={},expected={})=>m.actions.push({key,label,service,params,expected});
  const range=(key,label,service,param,value,min,max,step=1,unit='%')=>{if(finite(min)&&finite(max)&&min<max)m.ranges.push({key,label,service,param,value:finite(value)&&value>=min&&value<=max?value:null,min,max,step:finite(step)&&step>0?step:1,unit})};
  const select=(key,label,service,param,options,value)=>{if(Array.isArray(options)){const valid=options.filter(v=>typeof v==='string');if(valid.length)m.selects.push({key,label,service,param,options:valid,value})}};
  const power=(onService='turn_on',offService='turn_off',canOn=true,canOff=true)=>{if(d.state==='off'&&canOn)action('power','开启'+m.kind,onService,{}, {state:'on'});else if(d.state!=='off'&&canOff)action('power','关闭'+m.kind,offService,{}, {state:'off'});if(d.state==='off'&&canOff)action('force_off','关闭'+m.kind,offService,{}, {state:'off'});else if(d.state!=='off'&&canOn)action('force_on','开启'+m.kind,onService,{}, {state:'on'})};
  if(domain==='cover'){
   const door=['door','garage','gate','window','damper','awning'].includes(a.device_class);m.kind=door?'开合设备':'窗帘';
   const current=available&&d.stateObservation?.status!=='stale';
   const semantics=d.coverSemantics?.kind==='airer'?d.coverSemantics:null,airer=!!semantics;
   const openPosition=airer?semantics.openPosition:100,closePosition=airer?semantics.closePosition:0;
   if(airer)m.kind='晾衣架';
   const closeLabel=airer?'下降':door?'关闭':'合拢';
   if(has(1))action('open',airer?'上升':'打开','open_cover',{}, airer?(finite(openPosition)?{position:openPosition}:{}):{position:100,state:'open'});
   if(has(8))action('stop','停止','stop_cover',{}, {stopped:true});
   if(has(2))action('close',closeLabel,'close_cover',{}, airer?(finite(closePosition)?{position:closePosition}:{}):{position:0,state:'closed'});
   if(has(4))range('position',airer?'下降程度':'打开程度','set_cover_position','position',current?a.current_position:null,0,100);
   if(has(128))range('tilt','叶片角度','set_cover_tilt_position','tilt_position',a.current_tilt_position,0,100);
   m.position=current&&finite(a.current_position)&&a.current_position>=0&&a.current_position<=100?a.current_position:null;
   const moving=current&&['opening','closing'].includes(d.state);
   const movement=airer?(d.state==='opening'?'正在上升':d.state==='closing'?'正在下降':modes[d.state]):d.state==='closing'&&door?'正在关闭':modes[d.state];
   m.value=!current?'状态待确认':moving?movement:airer?(m.position===null?'位置未知':m.position===openPosition?'已收起':m.position===closePosition?'已降下':'下降 '+m.position+'%'):m.position===0?(door?'已关闭':'已合拢'):m.position!==null?'打开 '+m.position+'%':modes[d.state]||'位置未知';
   m.positionLabel=moving?(m.position===null?(airer?'位置未报告':'开度未报告'):(airer?'最近回报下降程度：':'最近回报开度：')+m.position+'%'):'';
   const positionRange=m.ranges.find(r=>r.key==='position');if(positionRange&&m.positionLabel)positionRange.reportLabel=m.positionLabel;
   for(const item of m.actions){
    const sameDirection=moving&&(item.key==='open'&&d.state==='opening'||item.key==='close'&&d.state==='closing');
    const atEnd=!moving&&current&&(item.key==='open'&&finite(openPosition)&&m.position===openPosition||item.key==='close'&&(finite(closePosition)&&m.position===closePosition||!airer&&m.position===null&&d.state==='closed'));
    if(!current||sameDirection||atEnd){item.disabled=true;item.disabledReason=!current?'状态待确认':sameDirection?movement:item.key==='open'?(airer?'已收起':'已全开'):airer?'已降下':door?'已关闭':'已合拢';if(current)item.label=item.disabledReason;}
   }
  }else if(domain==='light'){
   const colors=Array.isArray(a.supported_color_modes)?a.supported_color_modes:[];
   power();m.quick=m.actions.find(a=>a.key==='power')?.key;
   const brightness=finite(a.brightness)?Math.round(a.brightness/255*100):null;
   m.value=d.state==='off'?'已关闭':brightness!==null?brightness+'%':'已点亮';m.level=brightness;
   if(colors.some(c=>['brightness','color_temp','hs','xy','rgb','rgbw','rgbww','white'].includes(c)))range('brightness','亮度','turn_on','brightness_pct',brightness,1,100);
   if(colors.includes('color_temp'))range('kelvin','色温','turn_on','color_temp_kelvin',a.color_temp_kelvin,a.min_color_temp_kelvin,a.max_color_temp_kelvin,50,' K');
   m.color=colors.some(c=>['hs','xy','rgb','rgbw','rgbww'].includes(c));m.rgb=Array.isArray(a.rgb_color)&&a.rgb_color.length===3&&a.rgb_color.every(finite)?a.rgb_color.map(v=>Math.round(clamp(v,0,255))):null;
   if(has(4))select('effect','灯光效果','turn_on','effect',a.effect_list,a.effect);
  }else if(domain==='climate'){
   m.unit=a.temperature_unit||'°';m.temperature=finite(a.current_temperature)?a.current_temperature:null;
   m.value=(m.temperature===null?'—':m.temperature)+m.unit+' · '+(modes[d.state]||d.state);
   const hvac=Array.isArray(a.hvac_modes)?a.hvac_modes:[];m.kind=hvac.some(v=>['cool','dry','fan_only'].includes(v))?'空调':'温控';
   select('mode','运行模式','set_hvac_mode','hvac_mode',hvac,d.state);
   if(d.state==='off'){
    if(has(256))action('power','开启'+m.kind,'turn_on',{}, {climatePowered:true});
   }else if(hvac.includes('off'))action('power','关闭'+m.kind,'set_hvac_mode',{hvac_mode:'off'},{state:'off'});
   else if(has(128))action('power','关闭'+m.kind,'turn_off',{}, {state:'off'});
   const min=a.min_temp,max=a.max_temp,step=a.target_temp_step||1;
   if(has(1,finite(a.temperature)))range('temperature','目标温度','set_temperature','temperature',a.temperature,min,max,step,m.unit);
   if(has(2)){
    range('low','温度下限','set_temperature','target_temp_low',a.target_temp_low,min,max,step,m.unit);
    range('high','温度上限','set_temperature','target_temp_high',a.target_temp_high,min,max,step,m.unit);
   }
   if(has(4))range('humidity','目标湿度','set_humidity','humidity',a.humidity,a.min_humidity,a.max_humidity);
   if(has(8,Array.isArray(a.fan_modes)))select('fan','风速','set_fan_mode','fan_mode',a.fan_modes,a.fan_mode);
   if(has(32,Array.isArray(a.swing_modes)))select('swing','摆风','set_swing_mode','swing_mode',a.swing_modes,a.swing_mode);
   if(has(16,Array.isArray(a.preset_modes)))select('preset','预设','set_preset_mode','preset_mode',a.preset_modes,a.preset_mode);
  }else if(domain==='fan'){
   power('turn_on','turn_off',has(32,!finite(a.supported_features)),has(16,!finite(a.supported_features)));m.quick=m.actions.find(a=>a.key==='power')?.key;
   m.level=finite(a.percentage)?a.percentage:null;m.value=d.state==='off'?'已关闭':m.level!==null?'风速 '+m.level+'%':'运行中';
   if(has(1))range('speed','风速','set_percentage','percentage',a.percentage,0,100,a.percentage_step||1);
   if(has(2)&&typeof a.oscillating==='boolean')action('oscillate',a.oscillating?'停止摇头':'开启摇头','oscillate',{oscillating:!a.oscillating},{oscillating:!a.oscillating});
   if(has(4))select('direction','风向','set_direction','direction',['forward','reverse'],a.direction);
   if(has(8))select('preset','风感模式','set_preset_mode','preset_mode',a.preset_modes,a.preset_mode);
  }else if(domain==='media_player'){
   m.title=typeof a.media_title==='string'?a.media_title:'';
   if(d.state==='playing'&&has(1))action('playback','暂停','media_pause',{}, {state:'paused'});
   else if(has(16384))action('playback','播放','media_play',{}, {state:'playing'});
   if(has(16))action('previous','上一首','media_previous_track');
   if(has(32))action('next','下一首','media_next_track');
   if(has(4096))action('stop','停止播放','media_stop');
   if(has(4))range('volume','音量','volume_set','volume_level',finite(a.volume_level)?Math.round(a.volume_level*100):null,0,100);
   if(has(8)&&typeof a.is_volume_muted==='boolean')action('mute',a.is_volume_muted?'取消静音':'静音','volume_mute',{is_volume_muted:!a.is_volume_muted},{is_volume_muted:!a.is_volume_muted});
   if(has(2048))select('source','播放来源','select_source','source',a.source_list,a.source);
   const poweredOff=['off','standby'].includes(d.state);
   if(poweredOff&&has(128))action('power','开机','turn_on',{}, {powered:true});else if(!poweredOff&&has(256))action('power','关机','turn_off',{}, {powered:false});
   m.quick=m.actions.find(x=>x.key==='playback')?.key;
  }else if(domain==='select'){select('option','选项','select_option','option',a.options,d.state)}
  else if(domain==='switch'){power();m.quick='power';m.value=d.state==='on'?'已开启':'已关闭'}
  else if(domain==='sensor'){m.value=d.state+(a.unit_of_measurement||'')}
  else if(domain==='binary_sensor'){const opened=['door','window','opening'].includes(a.device_class);m.value=d.state==='on'?(opened?'已打开':'已触发'):(opened?'已关闭':'正常')}
  m.readonly=!m.actions.length&&!m.ranges.length&&!m.selects.length&&!m.color;
  if(!available){m.value=modes[d.state]||'暂不可用';m.quick=null}
  return m;
 }
 function command(d,key,value){
  const m=describe(d);if(!m.available)throw Error('设备暂不可用');
  const action=m.actions.find(x=>x.key===key);
  if(action){if(action.disabled)throw Error(action.disabledReason||'当前状态无需此操作');return {...action,domain:m.domain,body:{entity_id:d.entity_id,...action.params}};}
  const range=m.ranges.find(x=>x.key===key);
  if(range){
   if(!finite(value)||value<range.min||value>range.max)throw Error('数值超出设备范围');
   const a=d.attributes||{},body={entity_id:d.entity_id,[range.param]:m.domain==='media_player'?value/100:value};
   if(key==='low'||key==='high'){
    const low=key==='low'?value:a.target_temp_low,high=key==='high'?value:a.target_temp_high;
    if(!finite(low)||!finite(high)||low>high)throw Error('温度下限不能高于上限');
    body.target_temp_low=low;body.target_temp_high=high;
   }
   return {domain:m.domain,service:range.service,body,label:range.label,expected:{[range.param]:body[range.param]}};
  }
  const select=m.selects.find(x=>x.key===key);
  if(select){if(!select.options.includes(value))throw Error('不支持此选项');return {domain:m.domain,service:select.service,body:{entity_id:d.entity_id,[select.param]:value},label:select.label,expected:m.domain==='select'?{state:value}:{[select.param]:value}}}
  if(key==='color'&&m.color&&Array.isArray(value)&&value.length===3&&value.every(v=>Number.isInteger(v)&&v>=0&&v<=255))return {domain:m.domain,service:'turn_on',body:{entity_id:d.entity_id,rgb_color:value},label:'灯光颜色',expected:{rgb_color:value}};
  throw Error('设备未报告此项控制能力');
 }
 function confirms(d,c){
  if(!d||d.available===false||['unknown','unavailable'].includes(d.state)||!Object.keys(c.expected||{}).length)return false;
  return Object.entries(c.expected).every(([key,v])=>{
   if(key==='stopped')return ['open','closed'].includes(d.state);
   if(key==='powered'&&c.domain==='media_player')return typeof v==='boolean'&&(v?['on','idle','playing','paused','buffering'].includes(d.state):['off','standby'].includes(d.state));
   if(key==='climatePowered'&&c.domain==='climate')return typeof v==='boolean'&&(v?['on','cool','heat','heat_cool','auto','dry','fan_only'].includes(d.state):d.state==='off');
   let actual=key==='state'?d.state:d.attributes?.[key];
   if(key==='position'){
    actual=d.attributes?.current_position;
    if(d.coverSemantics?.kind==='airer'&&['open_cover','close_cover'].includes(c.service)){
     const endpoint=c.service==='open_cover'?d.coverSemantics.openPosition:d.coverSemantics.closePosition;
     return finite(endpoint)&&v===endpoint&&actual===endpoint&&d.stateObservation?.status!=='stale'&&!['opening','closing'].includes(d.state);
    }
   }
   if(key==='brightness_pct')actual=finite(d.attributes?.brightness)?d.attributes.brightness/255*100:null;
   if(key==='tilt_position')actual=d.attributes?.current_tilt_position;
   if(key==='hvac_mode')actual=d.state;
   if(Array.isArray(v))return Array.isArray(actual)&&v.every((n,i)=>Math.abs(n-actual[i])<=3);
   return typeof v==='number'?finite(actual)&&Math.abs(actual-v)<=(key==='volume_level'?0.01:key.includes('temp')?0.2:1):actual===v;
  });
 }
 function roomId(d, rooms){
  const unique=matches=>{const ids=[...new Set(matches.map(room=>room.id))];return ids.length===1?ids[0]:'other';};
  const explicitId=ids=>unique(rooms.filter(room=>ids.includes(room.id)||(room.sources||[]).some(source=>source.available!==false&&ids.includes(source.id)&&(!source.spaceId||source.spaceId===room.id))));
  const space=d.space;
  if(space){
   const ids=[space.id,space.registryId].filter(id=>typeof id==='string'&&id);
   if(ids.length)return explicitId(ids);
   return typeof space.name==='string'?unique(rooms.filter(room=>room.name===space.name)):'other';
  }
  const attributes=d.attributes||{};
  if(typeof attributes.area_id==='string'&&attributes.area_id)return explicitId([attributes.area_id]);
  if(typeof attributes.area_name==='string'&&attributes.area_name)return unique(rooms.filter(room=>room.name===attributes.area_name));
  // Accessory names describe their use, not an authoritative room assignment.
  return 'other';
 }

 // Only controls whose purpose is explicit in the HA domain are suitable for direct use.
 // A friendly name or a 3D appearance is not evidence that an unknown switch is safe.
 function inlineActions(d){
  const m=describe(d);if(!m.available)return [];
  if(['light','fan'].includes(m.domain)&&['on','off'].includes(d.state)){
   const action=m.actions.find(a=>a.key==='power');
   return action?[{key:action.key,label:action.label}]:[];
  }
  if(m.domain==='cover'&&!['door','garage','gate','window','damper'].includes(d.attributes?.device_class))return m.actions.filter(a=>['open','stop','close'].includes(a.key)).map(a=>({key:a.key,label:a.label,...(a.disabled?{disabled:true}:{})}));
  if(m.domain==='climate'&&d.state!=='off'){
   const range=m.ranges.find(r=>r.key==='temperature');
   if(!range||range.value===null)return [];
   return [-1,1].map(direction=>{const value=Math.round((range.value+direction*range.step)*1000)/1000;return {key:'temperature',label:(direction<0?'调低至 ':'调高至 ')+value+range.unit,value}}).filter(a=>a.value>=range.min&&a.value<=range.max&&a.value!==range.value);
  }
  return [];
 }
 // Camera/photo/3D quick controls share one deliberately bounded policy.
 // Display appearance and friendly names never confer a control capability.
 function quickActionAllowed(d,key,value){
  if(!d||typeof d.entity_id!=='string'||typeof key!=='string'||d.stateObservation?.status==='stale')return false;
  try{
   const m=describe(d);if(!m.available)return false;
   if(inlineActions(d).some(action=>!action.disabled&&action.key===key&&action.value===value)){command(d,key,value);return true;}
   if(!((m.domain==='light'&&key==='brightness')||(m.domain==='fan'&&key==='speed')))return false;
   const range=m.ranges.find(range=>range.key===key);
   if(!range||!finite(value)||value<range.min||value>range.max)return false;
   const steps=(value-range.min)/range.step;
   if(!finite(steps)||Math.abs(steps-Math.round(steps))>1e-7)return false;
   command(d,key,value);return true;
  }catch{return false;}
 }
 function primaryIntent(d){return inlineActions(d).some(a=>a.key==='power')?'toggle':'details'}
 const panelKeys={select:{selects:['option']},light:{actions:['power'],ranges:['brightness','kelvin']},switch:{actions:['power']},
  cover:{actions:['open','stop','close'],ranges:['position']},
  climate:{actions:['power'],ranges:['temperature'],selects:['mode','fan','swing']},
  fan:{actions:['power','oscillate'],ranges:['speed']},
  media_player:{actions:['power','playback','mute'],ranges:['volume'],selects:['source']}};
 // Explicit selected-device panels reuse already reported HA capabilities.
 // This does not change the narrower camera/photo/scene-pin quick policy.
 function panelControls(d){
  const m=describe(d),keys=panelKeys[m.domain]||{};
  return {...m,actions:m.actions.filter(a=>keys.actions?.includes(a.key)),ranges:m.ranges.filter(a=>keys.ranges?.includes(a.key)),selects:m.selects.filter(a=>keys.selects?.includes(a.key))};
 }
 function panelActionAllowed(d,key,value){
  if(!d||typeof d.entity_id!=='string'||typeof key!=='string'||d.stateObservation?.status==='stale')return false;
  try{
   const m=panelControls(d);if(!m.available)return false;
   const action=m.actions.find(a=>a.key===key);
   if(action){if(action.disabled||value!==undefined)return false;command(d,key,value);return true;}
   const range=m.ranges.find(r=>r.key===key);
   if(range){
    if(!finite(value)||value<range.min||value>range.max)return false;
    const steps=(value-range.min)/range.step;if(!finite(steps)||Math.abs(steps-Math.round(steps))>1e-7)return false;
    command(d,key,value);return true;
   }
   const select=m.selects.find(s=>s.key===key);if(!select||!select.options.includes(value))return false;
   command(d,key,value);return true;
  }catch{return false;}
 }
 function mergeState(current,incoming){
  if(!current)return incoming;
  const previous=Date.parse(current.last_updated),next=Date.parse(incoming.last_updated);
  if(Number.isFinite(previous)&&Number.isFinite(next)&&next<previous)return {...current,...(Object.hasOwn(incoming,'coverSemantics')?{coverSemantics:incoming.coverSemantics}:{}),...(Object.hasOwn(incoming,'deviceId')?{deviceId:incoming.deviceId}:{})};
  return {...current,...incoming,space:incoming.space??current.space};
 }
 return {describe,displayName,command,confirms,modes,roomId,inlineActions,quickActionAllowed,panelControls,panelActionAllowed,primaryIntent,mergeState};
});
