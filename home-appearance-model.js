/* Canonical visual appearance. Pure shared schema; no device-control semantics. */
(function(root,factory){
  const appearance=factory();
  if(typeof module==='object'&&module.exports)module.exports=appearance;
  root.HomeObjectAppearance=appearance;
})(typeof globalThis==='object'?globalThis:this,()=>{
  const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
  const styles={standard:'标准',children:'儿童学习',glass:'烟灰玻璃展示柜',round:'圆形',armchair:'单人',chaise_left:'左贵妃位',chaise_right:'右贵妃位',
    drum:'圆形铜底大茶几',pedestal_side:'细杆高边几',drum_pair:'圆形铜底＋高边几（组合）',angled_left:'左斜转角（带边几）',angled_right:'右斜转角（带边几）',media_wall:'电视墙＋悬浮柜',stone_wall:'纯石材电视墙',lounge:'弧背单人椅',upholstered:'软包餐椅',ring:'错层圆环吊灯',oval:'椭圆吊灯',globe:'乳白玻璃球吊灯',dome:'半球金属吊灯',single:'单人',ceiling:'吸顶 / 吊装',slim_pedestal:'细杆圆底落地扇',tower:'立式',
    ceiling_return:'吊顶底面回风百叶（示意）',padded_split:'分区软包床背景',layered_headboard:'层叠床背景（木饰面＋石纹）',paired_flat:'双扁圆错落吊灯（同回路）',corner_strip:'转角隐藏灯带（横＋竖）',paired_pendant:'双小球错落吊灯（同回路）',twin_recessed:'双筒灯（同回路）',recessed_row:'成排筒灯（同回路）',bulkhead:'吊顶梁 / 包边',flush_disc:'薄圆盘吸顶灯',downlight:'筒灯',strip:'灯带',floor:'落地灯',wall:'壁灯',desk:'台灯',linear:'线性吊灯',panel:'平板灯',chandelier:'多头吊灯',spot:'射灯',sheer:'白纱帘（透光）',roller:'卷帘',smart_plug:'智能插座',wall_socket:'墙面插座',power_strip:'插排',speaker:'音箱',xiaoai_play:'小爱音箱 Play（白色方柱）',xiaoai_pro:'小爱音箱 Pro（黑色方柱）',cylinder:'圆柱音箱',flat_three:'三扇平门衣柜',side_open:'侧向开放柜（通体同色）',presence_radar:'小型人体 / 人在传感器（吸顶）',smart_display:'带屏音箱',duct:'中央空调长条风口',utility:'无拉手地柜',bullet:'室外枪机',compact:'小型方形',stacked:'洗烘叠放',stacked_overhead:'洗烘叠放＋上柜',laundry:'洗衣柜',laundry_sink:'通顶水槽柜（不带侧高柜）',tall_storage:'独立单门通顶高柜',laundry_tower:'洗烘上柜',concealed:'隐形'};
  Object.assign(styles,{bamboo:'竹编凉席',panel_base:'薄石台面＋板式桌腿',hydroponic_vase:'玻璃瓶水培绿植',laundry_sink_robot:'水槽柜（柜下扫地机位）',plumbed_under_cabinet:'柜下低矮上下水基站（示意）',metal_wrapped:'金属包柱 / 门洞侧返',cross_leg:'石台抽屉＋金色交叉腿',desk_bar:'细杆长灯头台灯',desk_1s:'弯杆扁灯头台灯',laptop:'打开的笔记本电脑',monitor:'外接显示器',workstation:'显示器＋笔记本＋鼠标',open:'普通马桶（开盖）',smart:'智能盖马桶（合盖）',smart_open:'智能盖马桶（开盖）',c6wi:'C6Wi 云台摄像头'});
  const materials={metal:'金属',default:'模型原材质',wood:'木质',marble:'大理石',fabric:'布艺',fabric_wood:'布艺＋木质边几',fabric_marble:'布艺＋大理石边几'};
  Object.assign(styles,{study_wall:'灰玻与开放书柜墙',window_console:'窗下通长抽屉书桌',study_frame:'白色框架学习椅',recessed_console:'弧面玄关柜（带端景位）',waterfall:'石材包边岛台',built_in:'石材包边嵌入式',rounded_end:'弧面收口高柜',sink_base:'水槽地柜＋鹅颈龙头',smoked_hanging:'灰玻挂衣柜',four_door:'四门（双门＋双抽屉）',tufted_bamboo:'双靠背软包床',stone_top:'云纹石台浴室柜',triple:'三块镜面',framed:'铝框玻璃淋浴房',wallhung:'悬空双门浴室柜',flat_doors:'通顶无拉手双门',smoked_double_hanging:'灰玻双层挂衣柜',multi_door:'通顶五门（端格双抽）',flat_drawers:'平板双抽衣柜',split:'上下分色护墙板',upholstered_footboard:'软包床＋高床尾',drawers:'双抽屉',fitted:'一体定制',left_return:'左转角书桌',right_return:'右转角书桌',kitchen_base:'橱柜＋双灶台',kitchen_upper:'吊柜＋嵌入油烟机',slatted:'竖向格栅',panelled:'分区护墙板'});
  const furnitureRows=[
    ['vacuum_station','扫地机器人与基站模型','示意电器',['plumbed_under_cabinet']],
    ['track_socket','带屏轨道插座','示意电器'],
    ['sleeping_mat','凉席','卧室',['bamboo']],
    ['computer','电脑与显示器','书房',['workstation','laptop','monitor']],
    ['bathtub','浴缸','卫浴',['built_in']],['toilet','坐便器','卫浴',['standard','open','smart','smart_open']],['shower','淋浴房','卫浴',['framed']],['vanity','浴室柜','卫浴',['wallhung','stone_top']],['mirror_cabinet','镜柜','卫浴',['standard','triple']],
    ['sofa','沙发','客厅',['standard','armchair','chaise_left','chaise_right','angled_left','angled_right','lounge'],['fabric','fabric_wood','fabric_marble']],['coffee_table','茶几','客厅',['standard','drum','pedestal_side','drum_pair'],['default','marble']],['tvstand','电视柜','客厅',['standard','media_wall','stone_wall']],
    ['bed','床','卧室',['standard','single','upholstered_footboard','panel','tufted_bamboo'],'fabric'],['nightstand','床头柜','卧室',['standard','drawers']],['wardrobe','衣柜','卧室',['standard','smoked_hanging','rounded_end','flat_drawers','multi_door','flat_doors','smoked_double_hanging','flat_three']],
    ['table','餐桌','餐厅',['standard','round','panel_base'],['wood','marble']],['chair','椅子','餐厅',['standard','upholstered','children','study_frame']],['island','岛台','餐厅',['standard','waterfall'],['marble','wood']],['stool','凳子','餐厅'],['bench','长凳','餐厅'],
    ['desk','书桌','书房',['standard','fitted','left_return','right_return','children','window_console','cross_leg']],['bookcase','书柜','书房',['standard','glass','fitted','study_wall','side_open']],['sideboard','边柜','收纳',['standard','utility','laundry','laundry_sink','laundry_sink_robot','tall_storage','laundry_tower','kitchen_base','kitchen_upper','sink_base']],['shoe_cabinet','鞋柜','收纳',['standard','recessed_console']],
    ['pillar','包柱 / 墙垛','结构',['metal_wrapped'],['metal']],
    ['wallpanel','墙面装饰板','装饰',['standard','slatted','panelled','split','bulkhead','layered_headboard','padded_split','ceiling_return'],['wood','marble']],['ottoman','软包脚凳','客厅'],['console','玄关端景台','收纳'],['air_purifier','空气净化器模型','示意电器'],['coffee_machine','咖啡机模型','示意电器'],['plant','绿植','装饰',['standard','hydroponic_vase']],['rug','地毯','装饰'],['floor_lamp','落地灯模型','装饰'],
    ['fridge','冰箱','示意电器',['standard','four_door']],['tv','电视','示意电器'],['washer','洗衣机','示意电器',['standard','stacked','stacked_overhead']],['dryer','烘干机','示意电器'],['ac','壁挂空调','示意电器'],
  ];
  const deviceRows=[
    ['auto','自动样式'],['light','灯具',null,['standard','ceiling','flush_disc','downlight','corner_strip','paired_pendant','paired_flat','twin_recessed','recessed_row','strip','floor','wall','desk','desk_bar','desk_1s','linear','panel','chandelier','spot','ring','oval','globe','dome']],
    ['climate','空调',null,['standard','tower','duct']],['cover','窗帘',null,['standard','sheer','roller']],['airer','晾衣架',null,['standard','concealed']],['towel_rack','壁挂毛巾架'],
    ['fan','风扇',null,['standard','slim_pedestal','ceiling']],['media_player','影音设备',null,['standard','speaker','smart_display','cylinder','xiaoai_play','xiaoai_pro']],
    ['switch','开关 / 插座',null,['standard','smart_plug','wall_socket','power_strip']],['camera','摄像头',null,['standard','bullet','dome','compact','c6wi']],['vacuum','扫地机器人'],['sensor','传感器',null,['standard','presence_radar']],['fridge','冰箱'],['washer','洗衣机'],['dryer','烘干机'],
  ];
  const standardLabels={furniture:{toilet:'普通马桶（合盖）',table:'长方形',sofa:'双人 / 多人',bed:'双人'},
    device:{climate:'壁挂',fan:'落地',light:'吊灯',cover:'对开',airer:'明装',media_player:'电视',camera:'球形云台（C6 参考）'}};
  function entries(rows,kind){
    return Object.freeze(rows.map(([id,label,category,variants=['standard'],finishes='default'])=>Object.freeze({
      id,label,...(category?{category}:{}),
      styles:Object.freeze(variants.map(style=>Object.freeze({id:style,label:style==='standard'?(standardLabels[kind][id]||styles[style]):
        kind==='device'&&id==='camera'&&style==='dome'?'半球吸顶':kind==='furniture'&&id==='bed'&&style==='panel'?'分区软包床头':kind==='device'&&style==='ceiling'?(id==='fan'?'吊扇':'吸顶灯'):styles[style]}))),
      materials:Object.freeze((Array.isArray(finishes)?finishes:[finishes]).map(material=>Object.freeze({id:material,label:kind==='furniture'&&id==='coffee_table'&&material==='default'?'木质':materials[material]}))),
    })));
  }
  const catalogues={furniture:entries(furnitureRows,'furniture'),device:entries(deviceRows,'device')};
  const furnitureLegacy={bamboo_sleeping_mat:{type:'sleeping_mat',style:'bamboo'},marble_panel_base_table:{type:'table',style:'panel_base',material:'marble'},wood_panel_base_table:{type:'table',style:'panel_base',material:'wood'},hydroponic_vase_plant:{type:'plant',style:'hydroponic_vase'},display_track_socket:{type:'track_socket',style:'standard'},plumbed_vacuum_station:{type:'vacuum_station',style:'plumbed_under_cabinet'},metal_wrapped_pier:{type:'pillar',style:'metal_wrapped',material:'metal'},
    cross_leg_desk:{type:'desk',style:'cross_leg'},
    laptop_computer:{type:'computer',style:'laptop'},computer_monitor:{type:'computer',style:'monitor'},computer_workstation:{type:'computer',style:'workstation'},
    study_wall_bookcase:{type:'bookcase',style:'study_wall'},window_console_desk:{type:'desk',style:'window_console'},study_frame_chair:{type:'chair',style:'study_frame'},
    recessed_console_shoe_cabinet:{type:'shoe_cabinet',style:'recessed_console'},built_in_bathtub:{type:'bathtub',style:'built_in'},
    rounded_end_wardrobe:{type:'wardrobe',style:'rounded_end'},sink_base_cabinet:{type:'sideboard',style:'sink_base'},
    smoked_hanging_wardrobe:{type:'wardrobe',style:'smoked_hanging'},four_door_fridge:{type:'fridge',style:'four_door'},
    stone_top_vanity:{type:'vanity',style:'stone_top'},triple_mirror_cabinet:{type:'mirror_cabinet',style:'triple'},open_tank_toilet:{type:'toilet',style:'open'},smart_toilet:{type:'toilet',style:'smart'},smart_open_toilet:{type:'toilet',style:'smart_open'},tank_toilet:{type:'toilet'},framed_shower:{type:'shower',style:'framed'},wallhung_vanity:{type:'vanity',style:'wallhung'},mirror_cabinet:{type:'mirror_cabinet'},tufted_bamboo_bed:{type:'bed',style:'tufted_bamboo',material:'fabric'},ceiling_return_grille:{type:'wallpanel',style:'ceiling_return'},padded_split_wallpanel:{type:'wallpanel',style:'padded_split',material:'wood'},ceiling_bulkhead:{type:'wallpanel',style:'bulkhead'},flat_three_door_wardrobe:{type:'wardrobe',style:'flat_three'},flat_door_wardrobe:{type:'wardrobe',style:'flat_doors'},smoked_double_hanging_wardrobe:{type:'wardrobe',style:'smoked_double_hanging'},multi_door_wardrobe:{type:'wardrobe',style:'multi_door'},flat_drawer_wardrobe:{type:'wardrobe',style:'flat_drawers'},split_wallpanel:{type:'wallpanel',style:'split',material:'wood'},upholstered_footboard_bed:{type:'bed',style:'upholstered_footboard',material:'fabric'},panel_headboard_bed:{type:'bed',style:'panel',material:'fabric'},drawer_nightstand:{type:'nightstand',style:'drawers'},side_open_bookcase:{type:'bookcase',style:'side_open'},fitted_bookcase:{type:'bookcase',style:'fitted'},fitted_desk:{type:'desk',style:'fitted'},children_desk:{type:'desk',style:'children'},children_chair:{type:'chair',style:'children'},left_return_desk:{type:'desk',style:'left_return'},right_return_desk:{type:'desk',style:'right_return'},kitchen_base:{type:'sideboard',style:'kitchen_base'},kitchen_upper:{type:'sideboard',style:'kitchen_upper'},slatted_wallpanel:{type:'wallpanel',style:'slatted',material:'wood'},panelled_wallpanel:{type:'wallpanel',style:'panelled',material:'wood'},layered_headboard_wall:{type:'wallpanel',style:'layered_headboard',material:'wood'},
    armchair:{type:'sofa',style:'armchair',material:'fabric'},single_bed:{type:'bed',style:'single',material:'fabric'},
    chaise_sofa_left:{type:'sofa',style:'chaise_left',material:'fabric'},chaise_sofa_right:{type:'sofa',style:'chaise_right',material:'fabric'},
    angled_sofa_left:{type:'sofa',style:'angled_left',material:'fabric'},angled_sofa_right:{type:'sofa',style:'angled_right',material:'fabric'},
    angled_sofa_left_wood:{type:'sofa',style:'angled_left',material:'fabric_wood'},angled_sofa_right_wood:{type:'sofa',style:'angled_right',material:'fabric_wood'},
    angled_sofa_left_marble:{type:'sofa',style:'angled_left',material:'fabric_marble'},angled_sofa_right_marble:{type:'sofa',style:'angled_right',material:'fabric_marble'},
    media_wall:{type:'tvstand',style:'media_wall',material:'default'},
    stone_media_wall:{type:'tvstand',style:'stone_wall',material:'default'},
    smoked_display_cabinet:{type:'bookcase',style:'glass',material:'default'},
    lounge_armchair:{type:'sofa',style:'lounge',material:'fabric'},upholstered_chair:{type:'chair',style:'upholstered',material:'default'},
    waterfall_marble_island:{type:'island',style:'waterfall',material:'marble'},waterfall_wood_island:{type:'island',style:'waterfall',material:'wood'},
    marble_island:{type:'island',style:'standard',material:'marble'},island:{type:'island',style:'standard',material:'wood'},
    drum_coffee_table:{type:'coffee_table',style:'drum',material:'marble'},pedestal_side_table:{type:'coffee_table',style:'pedestal_side',material:'marble'},
    drum_pair_coffee_table:{type:'coffee_table',style:'drum_pair',material:'marble'},
    marble_coffee_table:{type:'coffee_table',style:'standard',material:'marble'},
    laundry_sink_robot_cabinet:{type:'sideboard',style:'laundry_sink_robot',material:'default'},laundry_sink_cabinet:{type:'sideboard',style:'laundry_sink',material:'default'},tall_storage_cabinet:{type:'sideboard',style:'tall_storage',material:'default'},
    laundry_tower_cabinet:{type:'sideboard',style:'laundry_tower',material:'default'},
    utility_cabinet:{type:'sideboard',style:'utility',material:'default'},
    stacked_washer:{type:'washer',style:'stacked',material:'default'},laundry_cabinet:{type:'sideboard',style:'laundry',material:'default'},
    stacked_washer_overhead:{type:'washer',style:'stacked_overhead',material:'default'},
    round_table:{type:'table',style:'round',material:'wood'},marble_table:{type:'table',style:'standard',material:'marble'},
    marble_round_table:{type:'table',style:'round',material:'marble'},
  };
  const deviceLegacy={
    ceiling_presence_sensor:{type:'sensor',style:'presence_radar'},
    desk_bar_lamp:{type:'light',style:'desk_bar'},desk_1s_lamp:{type:'light',style:'desk_1s'},
    recessed_light_row:{type:'light',style:'recessed_row'},
    smart_plug:{type:'switch',style:'smart_plug'},wall_socket:{type:'switch',style:'wall_socket'},power_strip:{type:'switch',style:'power_strip'},
    towel_rack:{type:'towel_rack',style:'standard'},duct_ac:{type:'climate',style:'duct'},drying_rack:{type:'airer',style:'standard'},concealed_drying_rack:{type:'airer',style:'concealed'},
    globe_pendant:{type:'light',style:'globe'},dome_pendant:{type:'light',style:'dome'},
    ring_pendant:{type:'light',style:'ring'},oval_pendant:{type:'light',style:'oval'},
    ceiling_light:{type:'light',style:'ceiling'},flush_disc_light:{type:'light',style:'flush_disc'},corner_strip_light:{type:'light',style:'corner_strip'},paired_pendant_light:{type:'light',style:'paired_pendant'},paired_flat_pendant_light:{type:'light',style:'paired_flat'},twin_recessed_light:{type:'light',style:'twin_recessed'},downlight:{type:'light',style:'downlight'},strip_light:{type:'light',style:'strip'},
    floor_lamp:{type:'light',style:'floor'},wall_light:{type:'light',style:'wall'},desk_lamp:{type:'light',style:'desk'},
    linear_pendant:{type:'light',style:'linear'},panel_light:{type:'light',style:'panel'},chandelier:{type:'light',style:'chandelier'},spotlight:{type:'light',style:'spot'},tower_ac:{type:'climate',style:'tower'},ceiling_fan:{type:'fan',style:'ceiling'},
    roller_blind:{type:'cover',style:'roller'},sheer_curtain:{type:'cover',style:'sheer'},xiaoai_play_speaker:{type:'media_player',style:'xiaoai_play'},xiaoai_pro_speaker:{type:'media_player',style:'xiaoai_pro'},cylinder_speaker:{type:'media_player',style:'cylinder'},speaker:{type:'media_player',style:'speaker'},smart_display:{type:'media_player',style:'smart_display'},
  };
  function record(value,keys,label){
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error(label+'无效');
    const proto=Object.getPrototypeOf(value);
    if(proto!==Object.prototype&&proto!==null)throw Error(label+'必须是普通对象');
    for(const key of Reflect.ownKeys(value)){
      const descriptor=Object.getOwnPropertyDescriptor(value,key);
      if(typeof key!=='string'||['__proto__','prototype','constructor'].includes(key)||!own(descriptor,'value')||keys&&!keys.includes(key))throw Error(label+'字段无效');
    }
    return value;
  }
  function catalog(kind){
    if(!own(catalogues,kind))throw Error('外观目录无效');
    return catalogues[kind];
  }
  function canonical(value,kind){
    // Upgrade the earlier cover-based visual schema without changing device identity.
    if(kind==='device'&&value.type==='cover'&&['airer','airer_concealed'].includes(value.style))value={...value,type:'airer',style:value.style==='airer'?'standard':'concealed'};
    const row=catalog(kind).find(row=>row.id===value.type);
    if(!row)throw Error('外观类型无效');
    const style=own(value,'style')?value.style:row.styles[0].id;
    const material=own(value,'material')?value.material:row.materials[0].id;
    if(!row.styles.some(item=>item.id===style)||!row.materials.some(item=>item.id===material))throw Error('外观样式或材质无效');
    if(kind==='furniture'&&row.id==='sofa'&&material!=='fabric'&&!['angled_left','angled_right'].includes(style))throw Error('边几材质仅适用于斜转角沙发');
    return {type:row.id,style,material};
  }
  function legacy(model,kind){
    if(typeof model!=='string')throw Error('旧版模型无效');
    const aliases=kind==='furniture'?furnitureLegacy:deviceLegacy;
    return canonical(own(aliases,model)?aliases[model]:{type:model},kind);
  }
  function meshId(appearance,kind){
    if(kind==='furniture'){
      const variants={sleeping_mat:{bamboo:'bamboo_sleeping_mat'},plant:{hydroponic_vase:'hydroponic_vase_plant'},track_socket:{standard:'display_track_socket'},coffee_table:{drum:'drum_coffee_table',pedestal_side:'pedestal_side_table',drum_pair:'drum_pair_coffee_table'},vacuum_station:{plumbed_under_cabinet:'plumbed_vacuum_station'},pillar:{metal_wrapped:'metal_wrapped_pier'},computer:{laptop:'laptop_computer',monitor:'computer_monitor',workstation:'computer_workstation'},shoe_cabinet:{recessed_console:'recessed_console_shoe_cabinet'},bathtub:{built_in:'built_in_bathtub'},toilet:{standard:'tank_toilet',open:'open_tank_toilet',smart:'smart_toilet',smart_open:'smart_open_toilet'},shower:{framed:'framed_shower'},vanity:{wallhung:'wallhung_vanity',stone_top:'stone_top_vanity'},mirror_cabinet:{standard:'mirror_cabinet',triple:'triple_mirror_cabinet'},wardrobe:{flat_three:'flat_three_door_wardrobe',flat_doors:'flat_door_wardrobe',smoked_double_hanging:'smoked_double_hanging_wardrobe',multi_door:'multi_door_wardrobe',flat_drawers:'flat_drawer_wardrobe',smoked_hanging:'smoked_hanging_wardrobe',rounded_end:'rounded_end_wardrobe'},fridge:{four_door:'four_door_fridge'},bed:{tufted_bamboo:'tufted_bamboo_bed',upholstered_footboard:'upholstered_footboard_bed',panel:'panel_headboard_bed'},nightstand:{drawers:'drawer_nightstand'},bookcase:{side_open:'side_open_bookcase',fitted:'fitted_bookcase',study_wall:'study_wall_bookcase'},desk:{cross_leg:'cross_leg_desk',window_console:'window_console_desk',fitted:'fitted_desk',left_return:'left_return_desk',right_return:'right_return_desk',children:'children_desk'},chair:{children:'children_chair',study_frame:'study_frame_chair'},sideboard:{laundry_sink_robot:'laundry_sink_robot_cabinet',laundry_sink:'laundry_sink_cabinet',tall_storage:'tall_storage_cabinet',kitchen_base:'kitchen_base',kitchen_upper:'kitchen_upper',sink_base:'sink_base_cabinet'},wallpanel:{ceiling_return:'ceiling_return_grille',padded_split:'padded_split_wallpanel',bulkhead:'ceiling_bulkhead',split:'split_wallpanel',slatted:'slatted_wallpanel',panelled:'panelled_wallpanel',layered_headboard:'layered_headboard_wall'}};
      if(variants[appearance.type]?.[appearance.style])return variants[appearance.type][appearance.style];
      if(appearance.type==='bookcase'&&appearance.style==='glass')return 'smoked_display_cabinet';
      if(appearance.type==='table'&&appearance.style==='panel_base')return appearance.material==='marble'?'marble_panel_base_table':'wood_panel_base_table';
      if(appearance.type==='table')return appearance.material==='marble'?(appearance.style==='round'?'marble_round_table':'marble_table'):(appearance.style==='round'?'round_table':'table');
      if(appearance.type==='coffee_table'&&appearance.material==='marble')return 'marble_coffee_table';
      if(appearance.type==='sideboard'&&appearance.style==='utility')return 'utility_cabinet';
      if(appearance.type==='sideboard'&&appearance.style==='laundry_tower')return 'laundry_tower_cabinet';
      if(appearance.type==='sideboard'&&appearance.style==='laundry')return 'laundry_cabinet';
      if(appearance.type==='washer'&&appearance.style==='stacked')return 'stacked_washer';
      if(appearance.type==='washer'&&appearance.style==='stacked_overhead')return 'stacked_washer_overhead';
      if(appearance.type==='island')return appearance.style==='waterfall'?(appearance.material==='marble'?'waterfall_marble_island':'waterfall_wood_island'):(appearance.material==='marble'?'marble_island':'island');
      if(appearance.type==='sofa'&&appearance.style==='lounge')return 'lounge_armchair';
      if(appearance.type==='chair'&&appearance.style==='upholstered')return 'upholstered_chair';
      if(appearance.type==='sofa'&&appearance.style==='armchair')return 'armchair';
      if(appearance.type==='sofa'&&appearance.style==='chaise_left')return 'chaise_sofa_left';
      if(appearance.type==='sofa'&&appearance.style==='chaise_right')return 'chaise_sofa_right';
      if(appearance.type==='sofa'&&appearance.style==='angled_left')return appearance.material==='fabric_wood'?'angled_sofa_left_wood':'angled_sofa_left';
      if(appearance.type==='sofa'&&appearance.style==='angled_right')return appearance.material==='fabric_wood'?'angled_sofa_right_wood':'angled_sofa_right';
      if(appearance.type==='tvstand'&&appearance.style==='media_wall')return 'media_wall';
      if(appearance.type==='tvstand'&&appearance.style==='stone_wall')return 'stone_media_wall';
      if(appearance.type==='bed'&&appearance.style==='single')return 'single_bed';
    }else {
      for(const [id,value] of Object.entries(deviceLegacy))if(value.type===appearance.type&&value.style===appearance.style)return id;
    }
    return appearance.type;
  }
  function normalizeFurniture(item){
    record(item,null,'家具');
    const hasLegacy=own(item,'model')&&item.model!==undefined&&item.model!==null&&item.model!=='';
    const previous=hasLegacy?legacy(item.model,'furniture'):undefined;
    if(item.appearance===undefined)return previous;
    const value=record(item.appearance,['type','style','material'],'家具外观');
    const appearance=canonical(value,'furniture');
    if(previous&&meshId(previous,'furniture')!==meshId(appearance,'furniture'))throw Error('旧模型与家具外观冲突');
    return appearance;
  }
  function updateFurniture(appearance,field,value){
    if(!['type','style','material'].includes(field))throw Error('家具外观字段无效');
    if(field==='type')return canonical({type:value},'furniture');
    const next={...canonical(record(appearance,['type','style','material'],'家具外观'),'furniture'),[field]:value};
    if(field==='style'&&next.type==='sofa'&&!['angled_left','angled_right'].includes(value))next.material='fabric';
    return canonical(next,'furniture');
  }
  function axisScale(value){
    record(value,['x','y','z'],'外观三轴比例');
    const result={x:1,y:1,z:1};
    for(const key of Object.keys(value)){
      if(typeof value[key]!=='number'||!Number.isFinite(value[key])||value[key]<.1||value[key]>10)throw Error('外观三轴比例无效');
      result[key]=value[key];
    }
    return Object.values(result).every(value=>value===1)?undefined:result;
  }
  const supportsTvMount=appearance=>appearance.type==='auto'||appearance.type==='media_player'&&appearance.style==='standard';
  function normalizeDevice(input={}){
    const value=record(input,['model','type','style','material','color','axisScale','mount','lightCount','lightSpacing','lightDiameter','inverted'],'设备外观');
    const previous=own(value,'model')?legacy(value.model,'device'):undefined;
    const appearance=own(value,'type')?canonical(value,'device'):previous||canonical({type:'auto'},'device');
    if(!own(value,'type')&&(own(value,'style')||own(value,'material')))throw Error('设备外观需提供类型');
    if(previous&&meshId(previous,'device')!==meshId(appearance,'device'))throw Error('旧模型与设备外观冲突');
    if(own(value,'color')){
      if(typeof value.color!=='string'||!/^#[a-f0-9]{6}$/i.test(value.color))throw Error('设备展示颜色无效');
      appearance.color=value.color;
    }
    if(own(value,'axisScale')){const factors=axisScale(value.axisScale);if(factors)appearance.axisScale=factors;}
    if(own(value,'mount')){
      if(!['wall','stand'].includes(value.mount)||!supportsTvMount(appearance))throw Error('安装方式仅支持电视挂墙或支架');
      appearance.mount=value.mount;
    }
    if(own(value,'inverted')){if(appearance.type!=='camera'||typeof value.inverted!=='boolean')throw Error('倒装方向仅支持摄像头');if(value.inverted)appearance.inverted=true;}
    const row=appearance.type==='light'&&appearance.style==='recessed_row';
    if(!row&&(own(value,'lightCount')||own(value,'lightSpacing')||own(value,'lightDiameter')))throw Error('灯数与间距仅支持成排筒灯');
    if(row){const count=own(value,'lightCount')?value.lightCount:4,spacing=own(value,'lightSpacing')?value.lightSpacing:1.2;if(!Number.isInteger(count)||count<1||count>12||typeof spacing!=='number'||!Number.isFinite(spacing)||spacing<.2||spacing>5)throw Error('成排筒灯数量或间距无效');appearance.lightCount=count;appearance.lightSpacing=spacing;if(own(value,'lightDiameter')){if(typeof value.lightDiameter!=='number'||!Number.isFinite(value.lightDiameter)||value.lightDiameter<.05||value.lightDiameter>.3)throw Error('筒灯直径需为0.05至0.3米');appearance.lightDiameter=value.lightDiameter;}}
    return appearance;
  }
  function updateDevice(input,field,value){
    if(!['model','type','style','material','color','axisScale','mount','lightCount','lightSpacing','lightDiameter','inverted'].includes(field))throw Error('设备外观字段无效');
    const previous=normalizeDevice(input);
    if(field==='style'&&previous.type==='airer'&&['airer','airer_concealed'].includes(value))value=value==='airer'?'standard':'concealed';
    const next=field==='model'||field==='type'?{[field]:value,
      ...(previous.color?{color:previous.color}:{}),...(previous.axisScale?{axisScale:previous.axisScale}:{})}:{...previous,[field]:value};
    if((field==='type'&&value==='camera'||field==='model'&&String(value)==='camera')&&previous.inverted)next.inverted=true;
    delete next.mount;
    if(field==='style'&&value!=='recessed_row'){delete next.lightCount;delete next.lightSpacing;delete next.lightDiameter;}
    const appearance=normalizeDevice(next);
    if(field==='mount')return normalizeDevice({...appearance,mount:value});
    if(previous.mount&&supportsTvMount(appearance))appearance.mount=previous.mount;
    return appearance;
  }
  function furnitureModel(item){const appearance=normalizeFurniture(item);return appearance?meshId(appearance,'furniture'):null;}
  function deviceModel(appearance){return meshId(normalizeDevice(appearance),'device');}
  function toLegacyLayout(layout){
    // Clone JSON data by descriptors so export cannot invoke toJSON or accessors.
    let remaining=200000;
    function copy(value,depth=0){
      if(--remaining<0||depth>32)throw Error('布局导出超过安全范围');
      if(value===null||['string','boolean','undefined'].includes(typeof value))return value;
      if(typeof value==='number'){if(!Number.isFinite(value))throw Error('布局数值无效');return value;}
      if(typeof value!=='object')throw Error('布局导出仅支持普通数据');
      const array=Array.isArray(value);
      if(!array)record(value,null,'布局');
      const result=array?[]:{};
      for(const key of Reflect.ownKeys(value)){
        if(array&&key==='length')continue;
        const descriptor=Object.getOwnPropertyDescriptor(value,key);
        if(typeof key!=='string'||!own(descriptor,'value')||['__proto__','constructor','prototype'].includes(key))throw Error('布局导出字段无效');
        if(array&&!/^(0|[1-9][0-9]*)$/.test(key))throw Error('布局数组字段无效');
        result[key]=copy(descriptor.value,depth+1);
      }
      return result;
    }
    record(layout,null,'布局');
    const next=copy(layout);
    if(!Array.isArray(next.rooms)||!Array.isArray(next.devices))throw Error('布局空间或设备无效');
    for(const room of next.rooms)if(room.decor?.items){
      if(!Array.isArray(room.decor.items))throw Error('家具列表无效');
      for(const item of room.decor.items){
        const appearance=normalizeFurniture(item);
        if(appearance){
          item.model=appearance.type==='sofa'&&appearance.material==='fabric_marble'?meshId(appearance,'furniture')+'_marble':meshId(appearance,'furniture');
          delete item.appearance;
        }
      }
    }
    for(const placement of next.devices)if(placement.appearance!==undefined){
      const appearance=normalizeDevice(placement.appearance);
      placement.appearance={model:meshId(appearance,'device'),...(appearance.type==='camera'&&appearance.style!=='standard'?{type:'camera',style:appearance.style,material:appearance.material}:{}),...(appearance.color?{color:appearance.color}:{}),...(appearance.axisScale?{axisScale:appearance.axisScale}:{}),...(appearance.mount?{mount:appearance.mount}:{}),...(appearance.inverted?{inverted:true}:{}),...(appearance.lightCount!==undefined?{lightCount:appearance.lightCount,lightSpacing:appearance.lightSpacing}:{}),...(appearance.lightDiameter!==undefined?{lightDiameter:appearance.lightDiameter}:{})};
    }
    return next;
  }
  return Object.freeze({schemaVersion:1,catalog,normalizeFurniture,updateFurniture,normalizeDevice,updateDevice,furnitureModel,deviceModel,toLegacyLayout});
});
