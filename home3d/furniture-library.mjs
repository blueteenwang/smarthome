import * as SharedAppearance from '../home-appearance-model.js';
// Presentation metadata only. The validated shared catalogue remains authoritative.
const api=()=>globalThis.HomeLayout?.Appearance||globalThis.HomeObjectAppearance||SharedAppearance.default;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const appearanceCatalog=kind=>api().catalog(kind);
export function furnitureAppearance(value) {
  const appearance=value?.appearance||value?.type&&value;
  return api().normalizeFurniture(appearance?{appearance:{...appearance}}:{model:typeof value==='string'?value:value?.model});
}
export function furnitureMesh(value) {
  const appearance=furnitureAppearance(value);return appearance?api().furnitureModel({appearance}):null;
}
export function updateFurnitureAppearance(appearance,field,value) {
  return api().updateFurniture(appearance,field,value);
}
export function deviceAppearance(value={}) {
  return api().normalizeDevice({...value,...(value.axisScale?{axisScale:{...value.axisScale}}:{})});
}
export function updateDeviceAppearance(appearance,field,value) {
  return api().updateDevice(appearance,field,value);
}
/** Shared options for creation and editing; only real choices are shown. */
export function appearanceEditor(kind,appearance,{attribute='data-prop',prefix='appearance',includeType=true,typeLabel='类型',emptyLabel='保留当前示意'}={}) {
  const rows=appearanceCatalog(kind),row=rows.find(item=>item.id===appearance?.type);
  const attr=key=>`${attribute}="${prefix?esc(prefix)+'.':''}${key}"`;
  const options=(values,current)=>values.map(item=>`<option value="${esc(item.id)}" ${item.id===current?'selected':''}>${esc(item.label)}</option>`).join('');
  const angledSofa=kind==='furniture'&&row?.id==='sofa'&&['angled_left','angled_right'].includes(appearance.style);
  const finishes=kind==='furniture'&&row?.id==='sofa'?(angledSofa?row.materials.filter(item=>item.id!=='fabric').map(item=>({...item,label:item.id==='fabric_wood'?'木质':'大理石'})):row.materials.filter(item=>item.id==='fabric')):row?.materials;
  const materialLabel=angledSofa?'边几材质':'材质';
  const displayedMaterial=angledSofa&&appearance.material==='fabric'?'fabric_marble':appearance?.material;
  let rowFields=kind==='device'&&appearance?.type==='light'&&appearance.style==='recessed_row'?`<label>灯数<input type="number" ${attr('lightCount')} min="1" max="12" step="1" value="${esc(appearance.lightCount??4)}"></label><label>间距（米）<input type="number" ${attr('lightSpacing')} min="0.2" max="5" step="any" value="${esc(appearance.lightSpacing??1.2)}"></label><label>筒灯直径（米）<input type="number" ${attr('lightDiameter')} min="0.05" max="0.3" step="any" value="${esc(appearance.lightDiameter??.11)}"></label>`:'';
  if(kind==='furniture'&&appearance?.type==='bookcase')rowFields+=appearance.style==='fitted'?'<p class="muted">此款颜色仅影响门板与端柜，深色搁板和石纹背板保留原配色。需要柜体内外同色，可选择侧向开放柜。</p>':appearance.style==='side_open'?'<p class="muted">柜体内外统一配色，书本和细缝保留各自颜色。</p>':'';
  const cameraMount=kind==='device'&&appearance?.type==='camera'?`<label>安装方向<select ${attr('inverted')} data-value-type="boolean"><option value="false"${appearance.inverted===true?'':' selected'}>直立</option><option value="true"${appearance.inverted===true?' selected':''}>倒装</option></select></label>`:'';
  return `${cameraMount}${rowFields}${includeType?`<label>${typeLabel}<select ${attr('type')} aria-label="${typeLabel}">${row?'':`<option value="" selected disabled>${esc(emptyLabel)}</option>`}${options(rows,row?.id)}</select></label>`:''}${row?.styles.length>1?`<label>款式<select ${attr('style')} aria-label="款式">${options(row.styles,appearance.style)}</select></label>`:''}${finishes?.length>1?`<label>${materialLabel}<select ${attr('material')} aria-label="${materialLabel}">${options(finishes,displayedMaterial)}</select></label>`:''}`;
}
const aliases = Object.freeze({
  sleeping_mat:'凉席 竹席 竹编 藤席 夏季 床垫 铺席',
  track_socket:'带屏 轨道 插座 电源 黑色 圆形 插孔 厨房 台面 背板 电器 示意',
  wallpanel:'背景墙 软包 分区 床头 竖槽 吊顶 回风 百叶 风口 示意',
  vacuum_station:'扫地 机器人 上下水 自动 基站 柜下 清洁 示意 模型',
  pillar:'金属 不锈钢 灰黑 包柱 墙垛 实体 结构 门洞 侧返 包覆 侧包覆',
  ottoman:'脚凳 软包 搭脚 换鞋',console:'玄关 端景 玄关桌 窄桌',air_purifier:'空气 净化器 除尘',coffee_machine:'咖啡机 咖啡 意式 浓缩',
  sofa:'布艺 双人 三人 沙发 贵妃位 贵妃椅 转角 L形 组合 斜转角 斜角 边几 弧背 单人 软包',armchair:'休闲椅 单椅 单人沙发',coffee_table:'客厅 小桌 茶几 木质 石材 大理石',tvstand:'电视 地柜 影音柜 电视墙 背景墙 悬浮柜',
  bed:'大床 双人床 卧室',single_bed:'儿童床 单人床',nightstand:'床边 边几 床头柜',wardrobe:'衣帽 储物 衣柜',
  table:'吃饭 饭桌 餐桌 圆桌 圆形 长方形 木质 石材 大理石 薄石台面 板式桌腿 平板 桌板',round_table:'圆桌 圆形 餐桌',chair:'餐椅 椅子 软包',island:'岛台 中岛 吧台 石材 木质 大理石',stool:'矮凳 凳子',bench:'换鞋凳 长椅 长凳',
  marble_table:'石材 石纹 大理石 长方形 饭桌 餐桌',marble_round_table:'石材 石纹 大理石 圆形 圆桌 餐桌',
  desk:'办公 学习 书桌',bookcase:'书架 书柜 展示柜 玻璃柜 烟灰 玻璃 铜框 侧向 开放 通体 同色 抽屉',sideboard:'餐边柜 储物柜 边柜 地柜 无拉手 厨房 阳台 洗衣柜 洗衣台 洗手池 水槽柜 通顶 高柜 单门',shoe_cabinet:'玄关 鞋柜',
  plant:'盆栽 植物 绿植 水培 富贵竹 玻璃瓶',rug:'地垫 地毯',floor_lamp:'立灯 落地灯',fridge:'冷藏 冰箱',tv:'屏幕 电视机',washer:'滚筒 洗衣机 洗烘 叠放 烘干机 阳台',ac:'空调 冷气',
});
const colors = Object.freeze({
  linen:['亚麻白','#e8dfd1'],oat:['燕麦色','#c6b8a3'],sand:['沙色','#b58863'],walnut:['胡桃棕','#675344'],
  blue:['雾蓝','#415d67'],sage:['鼠尾草绿','#7b8582'],rose:['陶粉','#b8948a'],white:['暖白','#f2f2ee'],
  graphite:['石墨灰','#303a3d'],silver:['银灰','#b7bec2'],leaf:['叶绿','#567454'],
  carrara:['卡拉拉白','#eeece6'],ivory:['象牙白','#e5dcc8'],travertine:['洞石米','#c6b69c'],
  stoneGrey:['云灰石','#929994'],nero:['黑曜石','#353a3d'],verde:['墨绿石','#536d63'],
});
const upholstery = new Set(['sofa','armchair','bed','single_bed','chair','bench','ottoman','rug']);
const appliances = new Set(['track_socket','fridge','tv','washer','ac','floor_lamp','air_purifier','coffee_machine']);
export function furniturePalette(value) {
  const appearance=furnitureAppearance(value),model=appearance?api().furnitureModel({appearance}):value;
  const keys = appearance?.type==='pillar'?['graphite','silver','white']:appearance?.material==='marble'||['marble_table','marble_round_table'].includes(model)?['carrara','ivory','travertine','stoneGrey','nero','verde']:
    upholstery.has(appearance?.type||model)?['linen','oat','blue','sage','rose','graphite']:
    appliances.has(appearance?.type||model)?['white','silver','graphite','sand','blue','sage']:
    appearance?.type==='plant'||model==='plant'?['leaf','sage','linen','sand','walnut','graphite']:['sand','walnut','linen','white','sage','graphite'];
  return keys.map(key=>Object.freeze({name:colors[key][0],color:colors[key][1]}));
}
export function furnitureRows(catalog,{category='',query=''}={}) {
  const words=String(query).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return catalog.filter(item=>(!category||item.category===category)&&words.every(word=>
    [item.label,item.category,item.id,aliases[item.id]||'',...(item.styles||[]).map(row=>row.label),...(item.materials||[]).map(row=>row.label)].join(' ').toLocaleLowerCase().includes(word)));
}
export function furnitureGroups(catalog) {
  return [...new Set(catalog.map(item=>item.category||'家具'))].map(label=>({label,count:catalog.filter(item=>(item.category||'家具')===label).length}));
}
// Small catalogue illustrations describe shape, not a downloadable asset or HA capability.
export function furnitureIconPath(model) {
  const icons={
    sleeping_mat:'<path d="M6 5h28v30H6zM20 5v30M6 10h28M6 15h28M6 20h28M6 25h28M6 30h28"/>',
    track_socket:'<rect x="2" y="14" width="36" height="12" rx="2"/><rect x="5" y="17" width="7" height="6" rx="1"/><circle cx="15" cy="20" r="2"/><circle cx="20" cy="20" r="2"/><circle cx="25" cy="20" r="2"/><circle cx="30" cy="20" r="2"/><circle cx="35" cy="20" r="2"/>',
    vacuum_station:'<path d="M7 6h26v14H7zM8 26a12 7 0 1 0 24 0 12 7 0 1 0-24 0z"/>',
    pillar:'<path d="M12 3h16v34H12zM12 3l-5 4v26l5 4m16-34 5 4v26l-5 4"/>',
    table:'<path d="M5 14h30v7H5zm5 7v12m20-12v12"/>',
    armchair:'<path d="M10 16V9q10-6 20 0v7M7 16h6v13H7zm20 0h6v13h-6zM13 23h14M10 29v4m20-4v4"/>',
    round_table:'<ellipse cx="20" cy="16" rx="14" ry="9"/><path d="M20 25v10m-7 0h14"/>',
    coffee_table:'<path d="M5 17q0-7 15-7t15 7q0 7-15 7T5 17zm5 5v9m20-9v9"/>',
    tvstand:'<rect x="4" y="14" width="32" height="17" rx="2"/><path d="M15 14v17m10-17v17M8 31v3m24-3v3m-22-11h1m18 0h1"/>',
    nightstand:'<rect x="9" y="8" width="22" height="25" rx="2"/><path d="M9 20h22m-14-6h6m-6 12h6m-10 7v3m14-3v3"/>',
    rug:'<rect x="7" y="8" width="26" height="24" rx="2"/><path d="M11 12h18v16H11zM9 4v4m6-4v4m10-4v4m6-4v4M9 32v4m6-4v4m10-4v4m6-4v4"/>',
    bench:'<path d="M4 16h32v7H4zm5 7v10m22-10v10M8 11v5m24-5v5M8 11h24"/>',
    stool:'<ellipse cx="20" cy="13" rx="10" ry="5"/><path d="m13 17-4 17m18-17 4 17M12 27h16"/>',
    bookcase:'<rect x="6" y="5" width="28" height="31"/><path d="M6 15h28M6 25h28M11 6v9m5-9v9m7-9 4 9M12 17v8m6-8v8m6 2v9"/>',
    fridge:'<rect x="10" y="3" width="20" height="34" rx="2"/><path d="M10 16h20m-15-7v3m0 10v6"/>',
    washer:'<rect x="6" y="5" width="28" height="30" rx="3"/><circle cx="20" cy="23" r="9"/><path d="M6 12h28m-22-4h2m3 0h2"/>',
    floor_lamp:'<path d="m12 4-5 13h26L28 4zm8 13v17m-9 2h18"/>',
  };
  const shape=model==='bamboo_sleeping_mat'?'sleeping_mat':model==='display_track_socket'?'track_socket':['marble_table','marble_panel_base_table','wood_panel_base_table'].includes(model)?'table':model==='marble_round_table'?'round_table':model==='marble_coffee_table'?'coffee_table':model;
  return icons[shape]||null;
}
