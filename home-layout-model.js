/* Shared, deterministic geometry and validation. No DOM, IO or model calls. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require('./home-appearance-model'));
  else root.HomeLayout = factory(root.HomeObjectAppearance);
})(typeof globalThis === "object" ? globalThis : this, (Appearance) => {
  if(!Appearance)throw Error('外观模型尚未加载');
  // The shared catalogue owns validated local schematic types; labels never change control capabilities.
  const furnitureCatalog = Object.freeze([
    ['sofa','沙发','客厅'],['armchair','单人沙发','客厅'],['coffee_table','茶几','客厅'],['tvstand','电视柜','客厅'],['stone_media_wall','纯石材电视墙','客厅'],
    ['bed','双人床','卧室'],['single_bed','单人床','卧室'],['nightstand','床头柜','卧室'],['wardrobe','衣柜','卧室'],
    ['table','餐桌','餐厅'],['round_table','圆餐桌','餐厅'],['marble_table','大理石餐桌','餐厅'],['marble_round_table','大理石圆餐桌','餐厅'],
    ['chair','椅子','餐厅'],['stool','凳子','餐厅'],['bench','长凳','餐厅'],
    ['desk','书桌','书房'],['bookcase','书柜','书房'],['sideboard','边柜','收纳'],['shoe_cabinet','鞋柜','收纳'],
    ['marble_panel_base_table','薄石台面板式餐桌','餐厅'],['wood_panel_base_table','薄木台面板式餐桌','餐厅'],['bamboo_sleeping_mat','凉席','卧室'],['hydroponic_vase_plant','玻璃瓶水培绿植','装饰'],['display_track_socket','带屏轨道插座（示意）','示意电器'],['ottoman','软包脚凳','客厅'],['console','玄关端景台','收纳'],['air_purifier','空气净化器模型','示意电器'],['coffee_machine','咖啡机模型','示意电器'],['plant','绿植','装饰'],['rug','地毯','装饰'],['floor_lamp','落地灯模型','装饰'],
    ['fridge','冰箱','示意电器'],['tv','电视','示意电器'],['washer','洗衣机','示意电器'],['dryer','烘干机','示意电器'],['laundry_tower_cabinet','洗烘上柜','收纳'],['stacked_washer_overhead','洗烘叠放＋上柜','示意电器'],['ac','壁挂空调','示意电器'],
  ].map(([id,label,category])=>Object.freeze({id,label,category})));
  function supportsFurnitureLight(item){
    let appearance;try{appearance=Appearance.normalizeFurniture(item);}catch{return false;}
    return appearance?.type==='bookcase'&&appearance.style==='glass'||appearance?.type==='tvstand'&&['media_wall','stone_wall'].includes(appearance.style)||appearance?.type==='wardrobe'&&appearance.style==='smoked_double_hanging';
  }
  const deviceAppearanceCatalog = Object.freeze([
    ['auto','自动样式'],['light','吊灯'],['ceiling_light','吸顶灯'],['downlight','筒灯'],['strip_light','灯带'],['floor_lamp','落地灯'],
    ['cover','对开窗帘'],['sheer_curtain','白纱帘'],['drying_rack','明装晾衣架'],['concealed_drying_rack','隐形晾衣架'],['roller_blind','卷帘'],['climate','壁挂空调'],['tower_ac','立式空调'],['fan','落地风扇'],['ceiling_fan','吊扇'],
    ['media_player','电视'],['speaker','音箱'],['switch','墙面开关'],['camera','摄像头'],['vacuum','扫地机器人'],['sensor','传感器'],['fridge','冰箱'],['washer','洗衣机'],['dryer','烘干机'],
  ].map(([id,label])=>Object.freeze({id,label})));
  const floorCatalog = Object.freeze([
    ['auto','按空间用途'],['oak','橡木地板'],['walnut','胡桃木地板'],['stone','石材'],['tile','瓷砖'],['plain','素色地面'],
  ].map(([id,label])=>Object.freeze({id,label})));
  function floorAppearance(room) {
    const requested=room?.decor?.floor||'auto';
    const finish=requested==='auto'?(['bath','kitchen','balcony'].includes(roomPurpose(room))?'stone':'oak'):requested;
    const tiled=['stone','tile'].includes(finish),customColor=/^#[a-f0-9]{6}$/i.test(room?.decor?.floorColor||'');
    const defaults={oak:'#bd9972',walnut:'#7a5a41',stone:room?.decor?.reconstruction?'#d4d3ce':'#c4c9c6',tile:room?.decor?.reconstruction?'#d4d3ce':'#e7e0d2',plain:'#c9c3b8'};
    return {finish,tiled,color:customColor?room.decor.floorColor.toLowerCase():defaults[finish]||defaults.oak,customColor};
  }
  const lightingTypes = Object.freeze(['auto','ceiling','pendant','downlight','strip','wall','desk','floor','night','generic']);
  function validateLighting(value, entityId) {
    if (!entityId.startsWith('light.') || !value || typeof value !== 'object' ||
      ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw Error('灯光展示设置无效');
    const bounds={range:[.3,8],intensity:[0,2],direction:[0,359],tilt:[0,70]},result={};
    for(const key of Reflect.ownKeys(value)) {
      if(typeof key!=='string' || !['type',...Object.keys(bounds)].includes(key) ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')) throw Error('灯光展示字段无效');
      if(key==='type') {
        if(!lightingTypes.includes(value.type))throw Error('灯具类型无效');
        result.type=value.type;
      } else result[key]=number(value[key],...bounds[key],'灯光展示参数');
    }
    return result;
  }
  function validateAxisScale(value) {
    if(value===undefined)return undefined;
    if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('三轴尺寸比例无效');
    const result={x:1,y:1,z:1};
    for(const key of Reflect.ownKeys(value)) {
      const descriptor=Object.getOwnPropertyDescriptor(value,key);
      if(typeof key!=='string'||!['x','y','z'].includes(key)||!Object.hasOwn(descriptor,'value'))throw Error('三轴尺寸字段无效');
      if(!Number.isFinite(descriptor.value)||descriptor.value<.1||descriptor.value>10)throw Error('三轴尺寸比例需要在 0.1 到 10 之间');
      result[key]=descriptor.value;
    }
    return Object.values(result).every(factor=>factor===1)?undefined:result;
  }
  const reconstructionKinds = Object.freeze(["sofa", "chair", "coffee", "dining", "tvwall", "curtain", "window", "vent", "plant", "bed", "desk", "wardrobe", "fridge", "washer"]);
  const finite = (v) => typeof v === "number" && Number.isFinite(v);
  const number = (v, min, max, label) => {
    if (!finite(v) || v < min || v > max) throw Error(label + "超出有效范围");
    return Math.round(v * 1000) / 1000;
  };
  const text = (v, max, label) => {
    if (
      typeof v !== "string" ||
      !v.trim() ||
      v.length > max ||
      /[\u0000-\u001f]/.test(v)
    )
      throw Error(label + "无效");
    return v.trim();
  };
  const id = (v) => {
    if (typeof v !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(v))
      throw Error("布局对象标识无效");
    return v;
  };
  const uuid = (v) => typeof v === "string" && /^[a-f0-9-]{36}$/.test(v);
  const cross = (a, b, c) =>
    (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  function onSegment(p, a, b) {
    return (
      Math.abs(cross(a, b, p)) < 1e-7 &&
      p.x >= Math.min(a.x, b.x) - 1e-7 &&
      p.x <= Math.max(a.x, b.x) + 1e-7 &&
      p.z >= Math.min(a.z, b.z) - 1e-7 &&
      p.z <= Math.max(a.z, b.z) + 1e-7
    );
  }
  function inside(p, points) {
    let yes = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i],
        b = points[j];
      if (onSegment(p, a, b)) return true;
      if (
        a.z > p.z !== b.z > p.z &&
        p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x
      )
        yes = !yes;
    }
    return yes;
  }
  function area(points) {
    return (
      Math.abs(
        points.reduce((sum, p, i) => {
          const n = points[(i + 1) % points.length];
          return sum + p.x * n.z - n.x * p.z;
        }, 0),
      ) / 2
    );
  }
  // Bay platforms remain inside the existing room outline. The four local
  // corners are shared by rendering, placement checks and indoor navigation.
  function openingBayFootprint(room, opening) {
    if (!opening?.bay) return [];
    const a=room.points[opening.wall],b=room.points[(opening.wall+1)%room.points.length],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    const sign=Math.sign(room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z;},0));
    const nx=-dz/length*sign,nz=dx/length*sign,center={x:a.x+dx*opening.offset,z:a.z+dz*opening.offset};
    const start={x:center.x-dx/length*opening.width/2,z:center.z-dz/length*opening.width/2},end={x:center.x+dx/length*opening.width/2,z:center.z+dz/length*opening.width/2};
    return [start,end,{x:end.x+nx*opening.bay.depth,z:end.z+nz*opening.bay.depth},{x:start.x+nx*opening.bay.depth,z:start.z+nz*opening.bay.depth}];
  }
  function segmentInside(a,b,points) {
    const dx=b.x-a.x,dz=b.z-a.z,cuts=[0,1];
    for(let i=0;i<points.length;i++){
      const c=points[i],d=points[(i+1)%points.length],ex=d.x-c.x,ez=d.z-c.z,det=dx*ez-dz*ex;
      if(Math.abs(det)<1e-9)continue;
      const t=((c.x-a.x)*ez-(c.z-a.z)*ex)/det,u=((c.x-a.x)*dz-(c.z-a.z)*dx)/det;
      if(t>0&&t<1&&u>=-1e-7&&u<=1+1e-7)cuts.push(t);
    }
    cuts.sort((x,y)=>x-y);
    return inside(a,points)&&inside(b,points)&&cuts.slice(1).every((v,i)=>{const t=(v+cuts[i])/2;return inside({x:a.x+dx*t,z:a.z+dz*t},points);});
  }
  function validateOpeningBay(value,room,opening) {
    if(!['window','glazing'].includes(opening.type)||!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('飘窗台仅可用于窗或玻璃窗');
    const keys=Reflect.ownKeys(value);
    if(keys.length!==2||keys.some(key=>!['sill','depth'].includes(key)||!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')))throw Error('飘窗台字段无效');
    const result={sill:number(value.sill,.15,Math.min(1.2,room.height-.4),'飘窗台高度'),depth:number(value.depth,.15,1.2,'飘窗台进深')};
    const corners=openingBayFootprint(room,{...opening,bay:result});
    if(!corners.every((a,i)=>segmentInside(a,corners[(i+1)%corners.length],room.points)))throw Error('飘窗台超出空间轮廓，请减小进深或调整位置');
    return result;
  }
  function bayPlatformsOverlap(a,b) {
    for(const points of [a,b])for(let i=0;i<points.length;i++){
      const p=points[i],q=points[(i+1)%points.length],length=Math.hypot(q.x-p.x,q.z-p.z),nx=-(q.z-p.z)/length,nz=(q.x-p.x)/length;
      const x=a.map(v=>v.x*nx+v.z*nz),y=b.map(v=>v.x*nx+v.z*nz);
      if(Math.min(Math.max(...x),Math.max(...y))-Math.max(Math.min(...x),Math.min(...y))<=1e-6)return false;
    }
    return true;
  }
  function validateBayExteriorWalls(rooms) {
    const signed=room=>Math.sign(room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z;},0));
    for(const room of rooms){
      const platforms=room.openings.filter(o=>o.bay).map(o=>openingBayFootprint(room,o));
      for(let i=0;i<platforms.length;i++)for(let j=i+1;j<platforms.length;j++)if(bayPlatformsOverlap(platforms[i],platforms[j]))throw Error('飘窗台相互重叠，请减小进深或调整窗的位置');
    }
    for(const room of rooms)for(const opening of room.openings){
      if(!opening.bay)continue;
      const a=localToWorld(room,room.points[opening.wall]),b=localToWorld(room,room.points[(opening.wall+1)%room.points.length]),length=Math.hypot(b.x-a.x,b.z-a.z),ux=(b.x-a.x)/length,uz=(b.z-a.z)/length;
      const start=opening.offset*length-opening.width/2,end=start+opening.width;
      for(const peer of rooms){if(peer===room)continue;
        for(let i=0;i<peer.points.length;i++){
          const c=localToWorld(peer,peer.points[i]),d=localToWorld(peer,peer.points[(i+1)%peer.points.length]),span=Math.hypot(d.x-c.x,d.z-c.z),vx=(d.x-c.x)/span,vz=(d.z-c.z)/span;
          if((ux*vx+uz*vz)*signed(room)*signed(peer)>-.995)continue;
          const p0=(c.x-a.x)*ux+(c.z-a.z)*uz,p1=(d.x-a.x)*ux+(d.z-a.z)*uz,lo=Math.max(start,Math.min(p0,p1)),hi=Math.min(end,Math.max(p0,p1));
          if(hi-lo<=1e-6)continue;
          const gap=t=>Math.abs((a.x+ux*t-c.x)*vz-(a.z+uz*t-c.z)*vx);
          if(Math.max(gap(lo),gap(hi))<=.25+1e-7)throw Error('飘窗台仅支持外侧墙边；这面墙连接相邻空间，请选择外窗或移除飘窗台');
        }
      }
    }
  }
  // Reject inconsistent copies before a layout can be saved; no door is inferred
  // from a nearby wall alone. Only matching existing opening spans are checked.
  function validateSharedDoorAppearance(rooms){
    const signed=room=>Math.sign(room.points.reduce((sum,p,i)=>{const q=room.points[(i+1)%room.points.length];return sum+p.x*q.z-q.x*p.z;},0));
    const edge=(room,o)=>{const a=localToWorld(room,room.points[o.wall]),b=localToWorld(room,room.points[(o.wall+1)%room.points.length]),length=Math.hypot(b.x-a.x,b.z-a.z);return {a,ux:(b.x-a.x)/length,uz:(b.z-a.z)/length,length};};
    const effective=o=>({color:(o.doorAppearance?.color??'#a38a64').toLowerCase(),angle:o.doorAppearance?.angle??0});
    for(const room of rooms)for(const o of room.openings){
      if(!o.doorAppearance&&o.height===undefined)continue;const a=edge(room,o),center={x:a.a.x+a.ux*a.length*o.offset,z:a.a.z+a.uz*a.length*o.offset};
      for(const peer of rooms){if(peer===room)continue;for(const p of peer.openings){
        const b=edge(peer,p);if((a.ux*b.ux+a.uz*b.uz)*signed(room)*signed(peer)>-.995)continue;
        const c={x:b.a.x+b.ux*b.length*p.offset,z:b.a.z+b.uz*b.length*p.offset},dx=c.x-center.x,dz=c.z-center.z;
        if(Math.abs(dx*a.ux+dz*a.uz)>.012||Math.abs(dx*a.uz-dz*a.ux)>.25+1e-7||Math.abs(o.width-p.width)>.003)continue;
        const x=effective(o),y=effective(p);
        if(o.height!==undefined&&(p.type!==o.type||p.height!==o.height))throw Error('相邻空间门洞高度不一致，请同步两侧门的高度');
        if(o.doorAppearance&&(p.type!=='door'||p.finish!=='wood_uniform'||!p.doorAppearance||x.color!==y.color||x.angle!==y.angle))throw Error('相邻空间木门外观不一致，请同步两侧门的颜色和示意角度');
      }}
    }
  }
  function polygon(points) {
    if (!Array.isArray(points) || points.length < 3 || points.length > 32)
      throw Error("空间轮廓需 3–32 个顶点");
    const out = points.map((p) => ({
      x: number(p.x, -80, 80, "顶点 X"),
      z: number(p.z, -80, 80, "顶点 Z"),
    }));
    for (let i = 0; i < out.length; i++) {
      const a = out[i],
        b = out[(i + 1) % out.length];
      if (Math.hypot(a.x - b.x, a.z - b.z) < 0.15)
        throw Error("相邻顶点距离至少 0.15 米");
      for (let j = i + 1; j < out.length; j++) {
        if (j === i + 1 || (i === 0 && j === out.length - 1)) continue;
        const c = out[j],
          d = out[(j + 1) % out.length];
        if (
          (cross(a, b, c) * cross(a, b, d) < 0 &&
            cross(c, d, a) * cross(c, d, b) < 0) ||
          onSegment(a, c, d) ||
          onSegment(b, c, d) ||
          onSegment(c, a, b) ||
          onSegment(d, a, b)
        )
          throw Error("空间轮廓不能自交");
      }
    }
    if (area(out) < 0.25 || area(out) > 2500)
      throw Error("空间面积需在 0.25–2500 平方米之间");
    return out;
  }
  function localToWorld(room, p) {
    const a = (room.rotation * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a);
    return { x: room.x + p.x * c - p.z * s, z: room.z + p.x * s + p.z * c };
  }
  function worldToLocal(room, p) {
    const a = (-room.rotation * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a),
      x = p.x - room.x,
      z = p.z - room.z;
    return { x: x * c - z * s, z: x * s + z * c };
  }
  function interior(points) {
    const center = {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      z: points.reduce((s, p) => s + p.z, 0) / points.length,
    };
    if (inside(center, points)) return center;
    const xs = points.map((p) => p.x),
      zs = points.map((p) => p.z);
    for (let z = Math.min(...zs); z <= Math.max(...zs); z += 0.2)
      for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.2)
        if (inside({ x, z }, points)) return { x, z };
    return points[0];
  }
  const empty = () => ({
    version: 1,
    revision: 0,
    name: "我的家",
    rooms: [],
    devices: [],
    hiddenDevices: [],
    plan: null,
  });
  function navigationRecord(value,keys) {
    if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('导航点格式无效');
    for(const key of Reflect.ownKeys(value))if(typeof key!=='string'||!keys.includes(key)||!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value'))throw Error('导航点字段无效');
    return value;
  }
  function navigationList(value,max) {
    if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype||value.length>max)throw Error('导航点数量或列表无效');
    for(const key of Reflect.ownKeys(value))if(key!=='length'&&(!/^(0|[1-9][0-9]*)$/.test(String(key))||Number(key)>=value.length||!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')))throw Error('导航点列表字段无效');
    for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,i))throw Error('导航点列表不能为空项');
    return value;
  }
  function navigationPosition(value) {
    navigationRecord(value,['x','z']);const result={x:number(value.x,-80,80,'导航点 X'),z:number(value.z,-80,80,'导航点 Z')};
    return result;
  }
  function validateNavigation(value,room) {
    navigationRecord(value,['points','exclusions']);
    const points=navigationList(value.points,24).map(point=>{
      navigationRecord(point,['id','name','position','heading','pitch','fov','height','source']);
      const rawHeading=point.heading===undefined?0:point.heading;if(!finite(rawHeading)||Math.abs(rawHeading)>1e6)throw Error('导航点朝向无效');
      const heading=Math.max(-Math.PI,Math.min(Math.PI,Math.round((((rawHeading+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI)*1e6)/1e6));
      if(point.source!==undefined&&!['manual','auto-edit'].includes(point.source))throw Error('导航点来源无效');
      return {id:id(point.id),name:text(point.name===undefined?'导航点':point.name,40,'导航点名称'),position:navigationPosition(point.position,room),heading,
        pitch:number(point.pitch===undefined?0:point.pitch,-1.2,1.2,'导航点俯仰'),fov:number(point.fov===undefined?72:point.fov,45,90,'导航点视野'),height:number(point.height===undefined?Math.min(1.6,room.height-.2):point.height,.4,5.8,'导航点眼高'),source:point.source??'manual'};
    });
    if(new Set(points.map(p=>p.id)).size!==points.length)throw Error('导航点标识重复');
    const exclusions=navigationList(value.exclusions,32).map(value=>{navigationRecord(value,['x','z','radius']);const p=navigationPosition({x:value.x,z:value.z},room);return {...p,radius:number(value.radius===undefined ? .3 : value.radius,.1,2,'导航点排除半径')};});
    return {points,exclusions};
  }
  function navigationEdit(layout,roomId,edit) {
    const next=validate(layout),room=next.rooms.find(r=>r.id===roomId);if(!room)throw Error('导航点房间不存在');
    room.navigation=edit(room.navigation||{points:[],exclusions:[]});return validate(next);
  }
  function navigationUpsert(layout,roomId,point) {
    navigationRecord(point,['id','name','position','heading','pitch','fov','height','source']);id(point.id);
    if(Object.hasOwn(point,'position'))navigationRecord(point.position,['x','z']);
    return navigationEdit(layout,roomId,nav=>{const index=nav.points.findIndex(p=>p.id===point.id);if(index<0)nav.points.push({...point});else nav.points[index]={...nav.points[index],...point};return nav;});
  }
  function navigationDelete(layout,roomId,pointId) {
    id(pointId);return navigationEdit(layout,roomId,nav=>({...nav,points:nav.points.filter(p=>p.id!==pointId)}));
  }
  function navigationExclude(layout,roomId,position) {
    navigationRecord(position,['x','z','radius']);return navigationEdit(layout,roomId,nav=>({...nav,exclusions:[...nav.exclusions,{...position}]}));
  }
  function navigationRestoreAuto(layout,roomId) {
    return navigationEdit(layout,roomId,nav=>({...nav,exclusions:[]}));
  }
  function analyzeThickWallPairs(layout) {
    const signed=ps=>ps.reduce((v,p,i)=>{const q=ps[(i+1)%ps.length];return v+p.x*q.z-q.x*p.z;},0)/2;
    const edges=[];for(const r of layout.rooms||[]){const sign=Math.sign(signed(r.points));for(let wall=0;wall<r.points.length;wall++){const a=localToWorld(r,r.points[wall]),b=localToWorld(r,r.points[(wall+1)%r.points.length]),length=Math.hypot(b.x-a.x,b.z-a.z);if(length<.01)continue;const u={x:(b.x-a.x)/length,z:(b.z-a.z)/length};edges.push({roomId:r.id,wall,a,b,length,u,n:{x:-u.z*sign,z:u.x*sign},room:r});}}
    const dot=(a,b)=>a.x*b.x+a.z*b.z,at=(e,t)=>({x:e.a.x+e.u.x*t,z:e.a.z+e.u.z*t}),along=(e,p)=>dot({x:p.x-e.a.x,z:p.z-e.a.z},e.u),candidates=[];
    for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){const a=edges[i],b=edges[j];if(a.roomId===b.roomId||dot(a.u,b.u)**2<.995**2||dot(a.n,b.n)>-.995)continue;const start=Math.max(0,Math.min(along(a,b.a),along(a,b.b))),end=Math.min(a.length,Math.max(along(a,b.a),along(a,b.b)));if(end-start<.3)continue;const p0=at(a,start),p1=at(a,end),q0=at(b,Math.max(0,Math.min(b.length,along(b,p0)))),q1=at(b,Math.max(0,Math.min(b.length,along(b,p1)))),gaps=[p0,p1].map((p,k)=>-dot({x:[q0,q1][k].x-p.x,z:[q0,q1][k].z-p.z},a.n));if(gaps.some(g=>g<-.005||g>.450001))continue;
      const strip=[p0,p1,q1,q0],cross=(a,b,p)=>(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x),sign=Math.sign(signed(strip));
      const overlap=points=>{let out=points;for(let k=0;k<strip.length;k++){const x=strip[k],y=strip[(k+1)%strip.length],input=out;out=[];for(let n=0;n<input.length;n++){const p=input[n],q=input[(n+1)%input.length],sp=sign*cross(x,y,p),sq=sign*cross(x,y,q);if(sp>=-1e-7)out.push(p);if((sp>1e-7&&sq< -1e-7)||(sp< -1e-7&&sq>1e-7)){const t=sp/(sp-sq);out.push({x:p.x+(q.x-p.x)*t,z:p.z+(q.z-p.z)*t});}}}return Math.abs(area(out));};
      const blocked=(layout.rooms||[]).some(r=>r.id!==a.roomId&&r.id!==b.roomId&&overlap(r.points.map(p=>localToWorld(r,p)))>1e-4);
      const openings=[a,b].some(e=>(e.room.openings||[]).some(o=>{const t0=Math.min(along(e,p0),along(e,p1)),t1=Math.max(along(e,p0),along(e,p1));return o.wall===e.wall&&Math.min(o.offset*e.length+o.width/2,t1)-Math.max(o.offset*e.length-o.width/2,t0)>.001;}));
      const sides=[a,b].map(e=>({roomId:e.roomId,wall:e.wall})).sort((x,y)=>(x.roomId+'::'+x.wall).localeCompare(y.roomId+'::'+y.wall)),witness=JSON.stringify(sides.map(s=>{const e=[a,b].find(e=>e.roomId===s.roomId&&e.wall===s.wall);return[e.a,e.b,e.room.height]}));candidates.push({a:sides[0],b:sides[1],witness,thick:Math.max(...gaps)>.25,blocked:blocked||openings,start,end,edge:a,peer:b});
    }
    for(const c of candidates)for(const d of candidates)if(c!==d&&[c.a,c.b].some(s=>[d.a,d.b].some(t=>s.roomId===t.roomId&&s.wall===t.wall))){c.blocked=true;}
    return candidates.filter(c=>c.thick).map(({a,b,witness,blocked})=>({a,b,witness,blocked}));
  }

  function validate(input) {
    if (
      !input ||
      input.version !== 1 ||
      !Array.isArray(input.rooms) ||
      !Array.isArray(input.devices) ||
      input.rooms.length > 60 ||
      input.devices.length > 600
    )
      throw Error("布局格式或数量无效");
    const rooms = input.rooms.map((r) => {
      const points = polygon(r.points),
        room = {
          id: id(r.id),
          name: text(r.name, 60, "空间名称"),
          spaceId: r.spaceId === null ? null : text(r.spaceId, 160, "关联空间"),
          x: number(r.x, -80, 80, "空间 X"),
          z: number(r.z, -80, 80, "空间 Z"),
          rotation: number(r.rotation, -180, 180, "空间角度"),
          height: number(r.height, 1, 6, "层高"),
          color: /^#[a-f0-9]{6}$/i.test(r.color) ? r.color : "#394e5d",
          points,
          openings: [],
        };
      const navigationDescriptor=Object.getOwnPropertyDescriptor(r,'navigation');
      if(navigationDescriptor&&!Object.hasOwn(navigationDescriptor,'value')||!navigationDescriptor&&'navigation' in r)throw Error('导航点字段无效');
      if(navigationDescriptor)room.navigation=validateNavigation(navigationDescriptor.value,room);
      if (r.decor !== undefined) {
        const d = r.decor;
        if (
          !d ||
          typeof d !== "object" ||
          ![
            "auto",
            "none",
            "living",
            "bedroom",
            "study",
            "kitchen",
            "bath",
            "balcony",
          ].includes(d.kind || "auto")
        )
          throw Error("家具示意类型无效");
        if (
          !floorCatalog.some(option=>option.id===(
            d.floor || "auto"
          ))
        )
          throw Error("地板材质无效");
        if (d.wallColor !== undefined && !/^#[a-f0-9]{6}$/i.test(d.wallColor))
          throw Error("墙面颜色无效");
        if (d.floorColor !== undefined && d.floorColor !== null && !/^#[a-f0-9]{6}$/i.test(d.floorColor))
          throw Error("地板颜色无效");
        room.decor = {
          ...(d.floorColor ? {floorColor:d.floorColor.toLowerCase()} : {}),
          floor: d.floor || "auto",
          wallColor: d.wallColor || "#e5e1d6",
          kind: d.kind || "auto",
          rotation: number(d.rotation ?? 0, -180, 180, "家具方向"),
          x: number(d.x ?? 0, -0.3, 0.3, "家具横向偏移"),
          z: number(d.z ?? 0, -0.3, 0.3, "家具纵向偏移"),
          scale: number(d.scale ?? 1, 0.4, 1.2, "家具比例"),
        };
      }
      if (r.decor?.reconstruction !== undefined) {
        const source=r.decor.reconstruction;
        if(!Array.isArray(source.items)||source.items.length>50)throw Error("实景参考物品数量无效");
        room.decor.reconstruction={items:source.items.map(item=>{
          if(!reconstructionKinds.includes(item.kind))throw Error("实景参考物品类型无效");
          if(!/^#[a-f0-9]{6}$/i.test(item.color))throw Error("实景参考颜色无效");
          const out={kind:item.kind,name:text(item.name,60,"物品名称"),color:item.color,
            x:number(item.x,-80,80,"物品X"),z:number(item.z,-80,80,"物品Z"),y:number(item.y||0,0,room.height,"物品高度位置"),
            width:number(item.width,.05,12,"物品宽"),depth:number(item.depth,.03,12,"物品深"),height:number(item.height,.02,6,"物品高"),
            rotation:number(item.rotation||0,-180,180,"物品方向")};
          if(!inside(out,points))throw Error("参考物品中心需在空间内");
          return out;
        })};
      }
      if (r.decor?.items !== undefined) {
        if (!Array.isArray(r.decor.items) || r.decor.items.length > 40)
          throw Error("每个空间最多 40 件家具");
        room.decor.items = r.decor.items
          .map((item) => {
            if (!item || !/^[a-z0-9_]{1,60}$/.test(item.id || ""))
              throw Error("家具标识无效");
            const appearance=Appearance.normalizeFurniture(item);
            const out = { id: item.id, hidden: item.hidden === true };
            if (appearance) out.appearance = appearance;
            if(item.color!==undefined){if(!/^#[a-f0-9]{6}$/i.test(item.color))throw Error("家具颜色无效");out.color=item.color;}
            if (item.name !== undefined)
              out.name = text(item.name, 60, "家具名称");
            if(item.haDeviceId!==undefined&&item.haDeviceId!==''){
              if(typeof item.haDeviceId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(item.haDeviceId))throw Error('HA 设备关联无效');
              if(appearance?.type!=='fridge')throw Error('此家具不支持冰箱设备关联');
              out.haDeviceId=item.haDeviceId;
            }
            if(item.lightEntityId!==undefined&&item.lightEntityId!==''){
              if(typeof item.lightEntityId!=='string'||!/^(light|switch)\.[a-z0-9_]{1,173}$/.test(item.lightEntityId))throw Error('家具灯带关联无效');
              if(!supportsFurnitureLight({appearance}))throw Error('此家具不支持灯带关联');
              out.lightEntityId=item.lightEntityId;
            }
            if(item.builtInLightsEnabled!==undefined){if(typeof item.builtInLightsEnabled!=='boolean')throw Error('内置灯效设置无效');out.builtInLightsEnabled=item.builtInLightsEnabled;}
            if(item.decorativeLights!==undefined){
              if(!Array.isArray(item.decorativeLights)||item.decorativeLights.length>16)throw Error('每件家具最多16盏装饰灯');
              const ids=new Set();out.decorativeLights=item.decorativeLights.map(light=>{
                const keys=['id','name','style','x','y','z','rotation','tilt','width','height','depth','color','lightEntityId'];
                if(!light||typeof light!=='object'||Array.isArray(light)||Object.keys(light).some(k=>!keys.includes(k))||typeof light.id!=='string'||!/^[a-zA-Z0-9_-]{1,60}$/.test(light.id)||ids.has(light.id))throw Error('装饰灯标识或字段无效');ids.add(light.id);
                if(!['strip','panel','spot'].includes(light.style)||typeof light.color!=='string'||!/^#[a-f0-9]{6}$/i.test(light.color))throw Error('装饰灯样式或颜色无效');
                const value={id:light.id,name:text(light.name,60,'装饰灯名称'),style:light.style,color:light.color};
                for(const key of ['x','y','z','rotation','tilt','width','height','depth']){
                  if(typeof light[key]!=='number'||!Number.isFinite(light[key]))throw Error('装饰灯尺寸与位置需为有限数值');
                  value[key]=number(light[key],['width','height','depth'].includes(key)?.003:key==='y'?0:['rotation','tilt'].includes(key)?-180:-20,key==='width'?12:['height','depth','y'].includes(key)?6:['rotation','tilt'].includes(key)?180:20,'装饰灯尺寸与位置');
                }
                if(light.lightEntityId!==undefined&&light.lightEntityId!==''){if(typeof light.lightEntityId!=='string'||!/^(light|switch)\.[a-z0-9_]{1,173}$/.test(light.lightEntityId))throw Error('装饰灯关联无效');value.lightEntityId=light.lightEntityId;}
                return value;
              });
            }
            if(item.y!==undefined)out.y=number(item.y,0,room.height,"家具离地高度");
            for (const key of ["x", "z"])
              if (item[key] !== undefined)
                out[key] = number(item[key], -80, 80, "家具位置");
            if (item.rotation !== undefined)
              out.rotation = number(item.rotation, -180, 180, "家具方向");
            if (item.scale !== undefined)
              out.scale = number(item.scale, 0.3, 2, "家具比例");
            const axisScale=validateAxisScale(item.axisScale);if(axisScale)out.axisScale=axisScale;
            if (
              out.x !== undefined &&
              out.z !== undefined &&
              !out.hidden &&
              !inside(out, room.points)
            )
              throw Error("家具中心需在所属空间内");
            if (
              !out.appearance &&
              !out.hidden &&
              !out.name && !out.color && !out.axisScale &&
              ["x", "y", "z", "rotation", "scale"].every(
                (key) => out[key] === undefined,
              )
            )
              return null;
            return out;
          })
          .filter(Boolean);
        if (
          new Set(room.decor.items.map((item) => item.id)).size !==
          room.decor.items.length
        )
          throw Error("家具标识不能重复");
      }
      if (
        room.decor &&
        room.decor.kind === "auto" &&
        room.decor.floor === "auto" &&
        !room.decor.floorColor &&
        room.decor.wallColor === "#e5e1d6" &&
        room.decor.rotation === 0 &&
        room.decor.x === 0 &&
        room.decor.z === 0 &&
        room.decor.scale === 1 &&
        !room.decor.items?.length && !room.decor.reconstruction
      )
        delete room.decor;
      if (r.openings !== undefined && !Array.isArray(r.openings))
        throw Error("门窗数据无效");
      for (const o of r.openings || []) {
        if (
          room.openings.length >= 24 ||
          !Number.isInteger(o.wall) ||
          o.wall < 0 ||
          o.wall >= points.length ||
          !["door", "window", "glazing", "passage", "sliding"].includes(o.type)
        )
          throw Error("门窗位置无效");
        const a = points[o.wall],
          b = points[(o.wall + 1) % points.length],
          length = Math.hypot(a.x - b.x, a.z - b.z);
        const opening = {
          wall: o.wall,
          type: o.type,
          offset: number(o.offset, 0, 1, "门窗位置"),
          width: number(o.width, 0.3, o.type==='passage'?length:o.type==='glazing'?Math.min(40,length-.2):4, "门窗宽度"),
        };
        if(o.bay!==undefined)opening.bay=validateOpeningBay(o.bay,room,opening);
        if(o.edgeMargin!==undefined){if(!['door','sliding'].includes(o.type))throw Error('仅门支持自定义墙角留边');number(o.edgeMargin,0,.3,'墙角留边');opening.edgeMargin=o.edgeMargin;}
        if(o.sill!==undefined){if(o.type!=='window')throw Error('仅窗支持窗台高度');opening.sill=number(o.sill,0,room.height-.2,'窗台高度');}
        if(o.height!==undefined){if(!['door','sliding','window'].includes(o.type))throw Error('仅门或窗支持自定义洞口高度');opening.height=number(o.height,o.type==='window'?.2:.3,room.height,o.type==='window'?'窗高':'门洞高度');}
        if(o.type==='window'){const bottom=opening.sill??.8,top=opening.height!==undefined?bottom+opening.height:Math.min(room.height,2.05);if(top>room.height+1e-7||top-bottom<.2-1e-7||opening.bay&&top-opening.bay.sill<.2-1e-7)throw Error('窗台与窗高需要在房间高度内，并保留至少20厘米窗高');}
        if(o.casing!==undefined){
          const c=o.casing;if(!['door','sliding','passage'].includes(o.type)||!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).some(k=>!['style','width','depth','color'].includes(k))||c.style!=='dark_steel'||!/^#[a-f0-9]{6}$/i.test(c.color||''))throw Error('门套配置无效');
          opening.casing={style:c.style,width:number(c.width,.02,.4,'门套宽度'),depth:number(c.depth,.02,.5,'门套厚度'),color:c.color};
        }

        if(o.finish!==undefined){
          if(!(o.finish==='concealed'&&['door','sliding'].includes(o.type)||['bronze_entry','wood_uniform'].includes(o.finish)&&o.type==='door'))throw Error('门的饰面无效');
          opening.finish=o.finish;
        }
        if(o.doorAppearance!==undefined){
          const d=o.doorAppearance;if(o.type!=='door'||o.finish!=='wood_uniform'||!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).some(k=>!['color','angle'].includes(k))||!Object.keys(d).length||d.color!==undefined&&(typeof d.color!=='string'||!/^#[a-f0-9]{6}$/i.test(d.color))||d.angle!==undefined&&(typeof d.angle!=='number'||!Number.isFinite(d.angle)||Math.abs(d.angle)>110))throw Error('木门外观无效');
          opening.doorAppearance={...(d.color!==undefined?{color:d.color}:{}),...(d.angle!==undefined?{angle:d.angle}:{})};
        }
        if(o.faceFinish!==undefined){
          const f=o.faceFinish;if(o.type!=='door'||o.finish!=='wood_uniform'||!f||typeof f!=='object'||Array.isArray(f)||Object.keys(f).some(k=>!['style','color','offset','span'].includes(k))||f.style!=='concealed'||f.color!==undefined&&(typeof f.color!=='string'||!/^#[a-f0-9]{6}$/i.test(f.color))||(o.doorAppearance?.angle??0)!==0)throw Error('本侧隐形饰面仅支持闭合的同色木门');
          if(f.offset!==undefined)number(f.offset,0,.3,'本侧饰面偏移');
          if(f.span!==undefined){const v=f.span;if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==2||Object.keys(v).some(k=>!['start','end'].includes(k))||!finite(v.start)||!finite(v.end)||v.start<0||v.end>length||v.end<=v.start)throw Error('本侧饰面范围需在墙内并完整包含门洞');}
          opening.faceFinish={style:'concealed',...(f.span?{span:{start:f.span.start,end:f.span.end}}:{}),...(f.color!==undefined?{color:f.color}:{}),...(f.offset!==undefined?{offset:f.offset}:{})};
        }
        if(o.panels!==undefined){
          if(o.type!=='sliding'||![2,4].includes(o.panels))throw Error('推拉门扇数需为 2 或 4');
          opening.panels=o.panels;
        }
        // Shared full-edge passages need the exact geometric fraction. Rounding
        // a fraction to .001 can leave centimetre posts on a long wall.
        if(o.type==='passage'){opening.offset=o.offset;opening.width=o.width;}
        if(o.edgeMargin!==undefined){opening.offset=o.offset;opening.width=o.width;}
        if(opening.faceFinish?.span){const v=opening.faceFinish.span;if(v.start>opening.offset*length-opening.width/2+1e-7||v.end<opening.offset*length+opening.width/2-1e-7)throw Error('本侧饰面范围需完整包含规范化后的门洞');}
        const margin=o.type==='passage'?0:opening.edgeMargin??.1,tolerance=o.type==='passage'||o.edgeMargin!==undefined?1e-7:0;
        if (
          opening.offset * length - opening.width / 2 < margin-tolerance ||
          opening.offset * length + opening.width / 2 > length - margin+tolerance
        )
          throw Error("门窗不能超出墙边");
        if (
          room.openings.some(
            (v) =>
              v.wall === o.wall &&
              Math.abs(v.offset - opening.offset) * length <
                (v.width + opening.width) / 2 + (v.type==='passage'||opening.type==='passage'?-1e-7:0.1),
          )
        )
          throw Error("同一墙边的门窗不能重叠");
        room.openings.push(opening);
      }
      return room;
    });
    validateBayExteriorWalls(rooms);
    validateSharedDoorAppearance(rooms);
    for(const room of rooms){
      const faces=new Map();for(const o of room.openings){if(!o.faceFinish)continue;const value=JSON.stringify([(o.faceFinish.color??'#685b4c').toLowerCase(),o.faceFinish.offset??0,o.faceFinish.span??null]);if(faces.has(o.wall)&&faces.get(o.wall).value!==value)throw Error('同一墙面的隐形格栅颜色、偏移与范围需一致');faces.set(o.wall,{value,finish:o.faceFinish});}
      for(const [wall,{finish}]of faces){if(!finish.span)continue;const a=room.points[wall],b=room.points[(wall+1)%room.points.length],length=Math.hypot(b.x-a.x,b.z-a.z);for(const o of room.openings)if(o.wall===wall&&(o.finish==='concealed'||o.faceFinish)){if(finish.span.start>o.offset*length-o.width/2+1e-7||finish.span.end<o.offset*length+o.width/2-1e-7)throw Error('本侧饰面范围需包含本墙所有隐形门');}}
    }

    if (new Set(rooms.map((r) => r.id)).size !== rooms.length)
      throw Error("空间标识重复");
    const assigned = rooms.filter((r) => r.spaceId).map((r) => r.spaceId);
    if (new Set(assigned).size !== assigned.length)
      throw Error("同一 HA 空间只能关联一个布局空间");
    const devices = input.devices.map((d) => {
      if (
        typeof d.entityId !== "string" ||
        d.entityId.length > 180 ||
        !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(d.entityId)
      )
        throw Error("设备标识无效");
      const room = rooms.find((r) => r.id === d.roomId);
      if (!room) throw Error("设备所属空间不存在");
      const device = {
        entityId: d.entityId,
        ...(d.name !== undefined
          ? { name: text(d.name, 60, "设备展示名称") }
          : {}),
        ...(d.nameSource!==undefined?{nameSource:["ha","custom"].includes(d.nameSource)?d.nameSource:(()=>{throw Error("设备名称来源无效")})()}:{}),
        ...(typeof d.featured === "boolean" ? { featured: d.featured } : {}),
        ...(d.inferredPosition === true ? { inferredPosition: true } : {}),
        roomId: room.id,
        x: number(d.x, -80, 80, "设备 X"),
        z: number(d.z, -80, 80, "设备 Z"),
        y: number(d.y, 0, room.height, "设备高度"),
        rotation: number(d.rotation, -180, 180, "设备角度"),
      };
      if(d.vacuumMap!==undefined){
        const m=d.vacuumMap,c=m?.mapping,finite=Number.isFinite,str=v=>typeof v==='string'&&v.length>0&&v.length<=1024;
        if(!device.entityId.startsWith('vacuum.')||!m||m.version!==1||m.entityId!==device.entityId||!str(m.sourceKey)||!str(m.mapId)||!['position','robot_position','robot_location','current_position'].includes(m.field)||!['x,y','x,z'].includes(m.axes?.join(','))||!m.mapBounds||!['minX','minY','maxX','maxY'].every(k=>finite(m.mapBounds[k])&&Math.abs(m.mapBounds[k])<=1e9)||m.mapBounds.maxX<=m.mapBounds.minX||m.mapBounds.maxY<=m.mapBounds.minY||!Array.isArray(m.roomIds)||!m.roomIds.length||m.roomIds.length>12||!m.roomIds.every(str))throw Error('扫地机器人地图配置无效');
        const point=p=>p&&finite(p.x)&&finite(p.y)&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;
        if(!c||c.version!==1||c.cameraId!==device.entityId||typeof c.geometrySignature!=='string'||!/^[a-f0-9]{16}$/.test(c.geometrySignature)||!Array.isArray(c.homography)||c.homography.length!==9||!c.homography.every(n=>finite(n)&&Math.abs(n)<=1e9)||!Array.isArray(c.points)||c.points.length<4||c.points.length>12||!c.points.every(p=>point(p.image)&&p.floor&&finite(p.floor.x)&&finite(p.floor.z)&&Math.abs(p.floor.x)<=500&&Math.abs(p.floor.z)<=500)||!Array.isArray(c.imageHull)||c.imageHull.length<3||c.imageHull.length>12||!c.imageHull.every(point)||c.imageSize?.width!==1000||c.imageSize?.height!==1000||!finite(c.errorEstimate))throw Error('扫地机器人位置标定无效');
        device.vacuumMap={version:1,entityId:m.entityId,sourceKey:m.sourceKey,mapId:m.mapId,field:m.field,axes:[...m.axes],mapBounds:Object.fromEntries(['minX','minY','maxX','maxY'].map(k=>[k,m.mapBounds[k]])),roomIds:[...m.roomIds],mapping:{version:1,cameraId:c.cameraId,sourceRevision:null,geometrySignature:c.geometrySignature,imageSize:{width:1000,height:1000},roomIds:[...m.roomIds],points:c.points.map(p=>({image:{x:p.image.x,y:p.image.y},floor:{x:p.floor.x,z:p.floor.z}})),homography:[...c.homography],imageHull:c.imageHull.map(p=>({x:p.x,y:p.y})),errorEstimate:c.errorEstimate}};
      }
      if(d.appearance !== undefined) {
        const appearance=Appearance.normalizeDevice(d.appearance);
        if(appearance.type!=='auto'||appearance.color||appearance.axisScale||appearance.mount)device.appearance=appearance;
      }
      if(d.lighting !== undefined) {
        const lighting=validateLighting(d.lighting,d.entityId);
        if(Object.keys(lighting).length)device.lighting=lighting;
      }
      if(d.airer !== undefined) {
        if(!d.airer||typeof d.airer!=='object'||Array.isArray(d.airer)||!d.entityId.startsWith('cover.')||Object.keys(d.airer).some(k=>!['liftMapping','commandMapping','lightEntityId'].includes(k)))throw Error('晾衣架展示设置无效');
        const airer={};
        if(d.airer.liftMapping!==undefined){if(!['open_up','open_down'].includes(d.airer.liftMapping))throw Error('晾衣架升降方向无效');airer.liftMapping=d.airer.liftMapping;}
        if(d.airer.commandMapping!==undefined){if(!['open_up','open_down'].includes(d.airer.commandMapping))throw Error('晾衣架操作方向无效');airer.commandMapping=d.airer.commandMapping;}
        if(d.airer.lightEntityId!==undefined){if(typeof d.airer.lightEntityId!=='string'||!['auto','none'].includes(d.airer.lightEntityId)&&!/^light\.[a-z0-9_]{1,173}$/.test(d.airer.lightEntityId))throw Error('晾衣架照明关联无效');airer.lightEntityId=d.airer.lightEntityId;}
        device.airer=airer;
      }
      if (!inside(device, room.points)) throw Error("设备位置需在所属空间内");
      return device;
    });
    if (new Set(devices.map((d) => d.entityId)).size !== devices.length)
      throw Error("设备不能重复放置");
    const hiddenDevices =
      input.hiddenDevices === undefined ? [] : input.hiddenDevices;
    if (
      !Array.isArray(hiddenDevices) ||
      hiddenDevices.length > 1200 ||
      hiddenDevices.some(
        (v) =>
          typeof v !== "string" ||
          v.length > 180 ||
          !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(v),
      )
    )
      throw Error("隐藏设备清单无效");
    let plan = null;
    if (input.plan) {
      const p = input.plan;
      if (!uuid(p.imageId)) throw Error("户型图引用无效");
      plan = {
        imageId: p.imageId,
        x: number(p.x, -80, 80, "底图 X"),
        z: number(p.z, -80, 80, "底图 Z"),
        width: number(p.width, 1, 120, "底图宽度"),
        depth: number(p.depth, 1, 120, "底图长度"),
        rotation: number(p.rotation, -180, 180, "底图角度"),
        opacity: number(p.opacity, 0, 1, "底图透明度"),
      };
      if (p.calibration !== undefined) {
        const c = p.calibration, point = value => value && typeof value === "object" &&
          Number.isFinite(value.u) && Number.isFinite(value.v) && value.u >= 0 && value.u <= 1 && value.v >= 0 && value.v <= 1;
        if (!c || c.method !== "segment" || !point(c.start) || !point(c.end) ||
          !Number.isFinite(c.lengthMeters) || c.lengthMeters < .1 || c.lengthMeters > 120)
          throw Error("图纸尺寸标定无效");
        const distance = Math.hypot((c.end.u-c.start.u)*plan.width,(c.end.v-c.start.v)*plan.depth);
        if (distance / Math.max(plan.width,plan.depth) < .01 || Math.abs(distance-c.lengthMeters) > Math.max(1e-6,c.lengthMeters*1e-6) + .00051*Math.hypot(c.end.u-c.start.u,c.end.v-c.start.v))
          throw Error("图纸尺寸与标定线不一致，请重新校准");
        plan.calibration = {method:"segment",start:{u:c.start.u,v:c.start.v},end:{u:c.end.u,v:c.end.v},lengthMeters:c.lengthMeters};
      }
    }
    // Explicitly reviewed room connectivity is separate from drawn proximity.
    // Omission means unknown topology; an explicit empty graph means no listed routes.
    let connections;
    if (input.connections !== undefined) {
      if (!Array.isArray(input.connections) || input.connections.length > 500)
        throw Error("空间通路格式或数量无效");
      const roomIds = new Set(rooms.map(room => room.id)), pairs = new Set();
      connections = input.connections.map(edge => {
        if (!edge || typeof edge !== "object" || Array.isArray(edge) ||
            typeof edge.fromRoomId !== "string" || typeof edge.toRoomId !== "string" ||
            !roomIds.has(edge.fromRoomId) || !roomIds.has(edge.toRoomId) ||
            edge.fromRoomId === edge.toRoomId ||
            edge.passable !== undefined && typeof edge.passable !== "boolean")
          throw Error("空间通路需关联两个不同的已保存空间");
        const pair = JSON.stringify([edge.fromRoomId, edge.toRoomId].sort());
        if (pairs.has(pair)) throw Error("同一空间通路不能重复登记");
        pairs.add(pair);
        return {fromRoomId: edge.fromRoomId, toRoomId: edge.toRoomId,
          passable: edge.passable === undefined ? true : edge.passable};
      });
    }
    let sharedWallJoins;
    if(input.sharedWallJoins!==undefined){
      if(!Array.isArray(input.sharedWallJoins)||input.sharedWallJoins.length>64)throw Error('厚共墙确认数量无效');
      const candidates=analyzeThickWallPairs({rooms}),seen=new Set();
      sharedWallJoins=input.sharedWallJoins.map(join=>{if(!join||typeof join!=='object'||Array.isArray(join)||Object.keys(join).some(k=>!['a','b','witness'].includes(k)))throw Error('厚共墙确认字段无效');const match=candidates.find(c=>!c.blocked&&JSON.stringify(c.a)===JSON.stringify(join?.a)&&JSON.stringify(c.b)===JSON.stringify(join?.b)&&c.witness===join?.witness);if(!match)throw Error('已确认厚共墙的几何或开口已变化，请在墙体检查中解除后重新确认');const key=JSON.stringify([match.a,match.b]);if(seen.has(key))throw Error('厚共墙不能重复确认');seen.add(key);return {a:{...match.a},b:{...match.b},witness:match.witness};});
    }
    return {
      version: 1,
      revision:
        Number.isSafeInteger(input.revision) && input.revision >= 0
          ? input.revision
          : 0,
      name: text(input.name, 60, "家庭名称"),
      rooms,
      ...(sharedWallJoins!==undefined?{sharedWallJoins}:{}),
      devices,
      ...(connections !== undefined ? {connections} : {}),
      hiddenDevices: [...new Set(hiddenDevices)].filter(
        (v) => !devices.some((d) => d.entityId === v),
      ),
      plan,
    };
  }
  function setFurniture(layout, selectionId, patch) {
    if(Object.hasOwn(patch,'model')&&Object.hasOwn(patch,'appearance')&&patch.appearance!==null)Appearance.normalizeFurniture(patch);
    const next = JSON.parse(JSON.stringify(layout));
    const [roomId, itemId] = String(selectionId).split("::");
    const room = next.rooms.find((r) => r.id === roomId);
    if (!room) throw Error("家具所属空间不存在");
    room.decor = {
      kind: "auto",
      rotation: 0,
      x: 0,
      z: 0,
      scale: 1,
      ...room.decor,
    };
    room.decor.items ||= [];
    let item = room.decor.items.find((item) => item.id === itemId);
    if (!item) {
      item = { id: itemId };
      room.decor.items.push(item);
    }
    const existingAppearance=Appearance.normalizeFurniture(item);
    delete item.model;
    if(existingAppearance)item.appearance=existingAppearance;
    for(const [key,value] of Object.entries(patch)) {
      if(key==='model'){
        const appearance=Appearance.normalizeFurniture({model:value});
        if(appearance)item.appearance=appearance;else delete item.appearance;
      }else if(key==='appearance'&&value===null)delete item.appearance;
      else if(key==='appearance.type')item.appearance=Appearance.normalizeFurniture({appearance:{type:value}});
      else if(key.startsWith('appearance.')){
        const field=key.slice(11);
        if(!['style','material'].includes(field)||!item.appearance)throw Error('请先选择家具类型');
        item.appearance=Appearance.updateFurniture(item.appearance,field,value);
      }else if(key.startsWith('axisScale.')) {
        const axis=key.slice(10);if(!['x','y','z'].includes(axis))throw Error('三轴尺寸字段无效');
        item.axisScale={...item.axisScale,[axis]:value};
      }else item[key]=value;
    }
    if(patch.decorativeLights===null)delete item.decorativeLights;
    if(patch.builtInLightsEnabled===null)delete item.builtInLightsEnabled;
    if(patch.color===null)delete item.color;
    if(patch.lightEntityId===null)delete item.lightEntityId;
    if(patch.haDeviceId===null)delete item.haDeviceId;
    if(item.appearance?.type!=='fridge')delete item.haDeviceId;
    if(Object.keys(patch).some(key=>key==='model'||key==='appearance'||key.startsWith('appearance.'))&&!supportsFurnitureLight(item))delete item.lightEntityId;
    if(patch.axisScale===null)delete item.axisScale;
    return validate(next);
  }
  // A property form is one transaction: intermediate coordinates may lie outside
  // a concave room even though the final placement is valid.
  function updateProperties(layout, selection, patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error('属性修改无效');
    const entries=Object.entries(patch);
    if (!entries.length) return layout;
    if (entries.some(([key])=>['__proto__','prototype','constructor','entityId','id'].includes(key))) throw Error('不能修改对象标识或内部字段');
    if (selection.type === 'furniture') return setFurniture(layout, selection.id, patch);
    const next=JSON.parse(JSON.stringify(layout));
    // Choosing another room first establishes its safe default; explicit final
    // X/Z/height values then override it, independent of form field order.
    if (selection.type === 'device' && Object.hasOwn(patch,'roomId')) applyProperty(next,selection,'roomId',patch.roomId);
    for (const [key,value] of entries) {
      if (selection.type === 'device' && key === 'roomId') continue;
      applyProperty(next,selection,key,value);
    }
    return validate(next);
  }
  function updateProperty(layout, selection, key, value) {
    return updateProperties(layout,selection,{[key]:value});
  }
  function applyProperty(next, s, key, value) {
    if (s.type === "room") {
      const room = next.rooms.find((r) => r.id === s.id);
      if (key.startsWith("decor.")) {
        room.decor = {
          ...{ kind: "auto", rotation: 0, x: 0, z: 0, scale: 1 },
          ...room.decor,
          [key.slice(6)]: value,
        };
      } else if (["width", "depth"].includes(key)) {
        const axis = key === "width" ? "x" : "z",
          values = room.points.map((p) => p[axis]),
          size = Math.max(...values) - Math.min(...values),
          scale = value / size;
        room.points.forEach((p) => (p[axis] *= scale));
        next.devices
          .filter((d) => d.roomId === room.id)
          .forEach((d) => (d[axis] *= scale));
      } else if (key === "spaceId") {
        room.spaceId = value || null;
      } else room[key] = value;
      if (key === "height")
        next.devices
          .filter((d) => d.roomId === room.id)
          .forEach((d) => (d.y = Math.min(d.y, value)));
    } else if (s.type === "device") {
      let placement = next.devices.find((p) => p.entityId === s.id);
      if (key === "roomId") {
        const room = next.rooms.find((r) => r.id === value);
        if (!room) throw Error("请选择布局空间");
        next.hiddenDevices = (next.hiddenDevices || []).filter(
          (id) => id !== s.id,
        );
        const center = interior(room.points);
        if (placement)
          Object.assign(placement, {
            roomId: room.id,
            ...center,
            y: Math.min(placement.y, room.height),
          });
        else
          next.devices.push({
            entityId: s.id,
            featured: true,
            roomId: room.id,
            ...center,
            y: 0.35,
            rotation: 0,
          });
      } else if (placement) {
        if(key==='vacuumMap'&&value===null)delete placement.vacuumMap;
        else if(key.startsWith('airer.')){
          if(!['liftMapping','commandMapping','lightEntityId'].includes(key.slice(6)))throw Error('晾衣架展示字段无效');
          placement.airer={...placement.airer,[key.slice(6)]:value};
        }
        else if(key==='lighting' && value===null)delete placement.lighting;
        else if(key.startsWith('lighting.')) {
          if(!s.id.startsWith('light.'))throw Error('只有灯具可调整灯光展示');
          placement.lighting={...placement.lighting,[key.slice(9)]:value};
        }
        else if(key==="appearance" && value===null)delete placement.appearance;
        else if(key==='appearance.axisScale'&&value===null){if(placement.appearance)delete placement.appearance.axisScale;}
        else if(key.startsWith('appearance.axisScale.')){
          const axis=key.slice(21);if(!['x','y','z'].includes(axis))throw Error('三轴尺寸字段无效');
          placement.appearance={...Appearance.normalizeDevice(placement.appearance),axisScale:{...placement.appearance?.axisScale,[axis]:value}};
        }
        else if(key==='appearance.model'||key==='appearance.type'){
          placement.appearance=Appearance.updateDevice(placement.appearance,key.slice(11),value);
        }
        else if(key.startsWith("appearance."))placement.appearance=Appearance.updateDevice(placement.appearance,key.slice(11),value);
        else {placement[key] = value;if(key==='name')placement.nameSource='custom';}
      }
      placement = next.devices.find((p) => p.entityId === s.id);
      if (placement && ["roomId", "x", "z", "y", "rotation"].includes(key))
        delete placement.inferredPosition;
    } else if (s.type === "plan") {
      next.plan[key] = value;
      if (["width", "depth", "imageId"].includes(key)) delete next.plan.calibration;
    }
  }
  // Names recommend a purpose; they never authorize a furniture preset.
  function roomKind(room) {
    const kind = room.decor?.kind;
    if (kind && kind !== "auto") return kind;
    // Retain edited legacy presets from their stable object keys, independent
    // of room names. Floor-only settings and manual models create no preset.
    const legacy = new Set((room.decor?.items || [])
      .map(item => /^(living|bedroom|study|kitchen|bath|balcony)_/.exec(item.id || "")?.[1]).filter(Boolean));
    return legacy.size === 1 ? [...legacy][0] : "none";
  }
  function roomPurpose(room) {
    const kind = roomKind(room);
    if (kind !== "none") return kind;
    const name = room.name || "";
    if (/待确认|未知/.test(name)) return "none";
    if (/客|餐|living|dining/i.test(name))
      return /卫|bath/i.test(name) ? "bath" : "living";
    if (/卧|bedroom/i.test(name)) return "bedroom";
    if (/书|study|office/i.test(name)) return "study";
    if (/厨|kitchen/i.test(name)) return "kitchen";
    if (/卫|浴|bath|toilet/i.test(name)) return "bath";
    if (/阳台|露台|balcony|terrace/i.test(name)) return "balcony";
    return "none";
  }
  function furnishingZone(room) {
    const points = room.points,
      xs = points.map((p) => p.x),
      zs = points.map((p) => p.z);
    const minX = Math.min(...xs),
      minZ = Math.min(...zs),
      width = Math.max(...xs) - minX,
      depth = Math.max(...zs) - minZ;
    const n = 24,
      dx = width / n,
      dz = depth / n,
      heights = Array(n).fill(0);
    let best = null,
      bestArea = 0;
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        const x = minX + col * dx,
          z = minZ + row * dz;
        const fits = [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
          [0.5, 0.5],
        ].every(([a, b]) => inside({ x: x + a * dx, z: z + b * dz }, points));
        heights[col] = fits ? heights[col] + 1 : 0;
      }
      for (let end = 0; end < n; end++) {
        let h = heights[end];
        for (let start = end; start >= 0 && h; start--) {
          h = Math.min(h, heights[start]);
          const area = (end - start + 1) * h;
          if (area > bestArea) {
            bestArea = area;
            best = {
              x: minX + ((start + end + 1) * dx) / 2,
              z: minZ + (row + 1 - h / 2) * dz,
              width: (end - start + 1) * dx - 0.24,
              depth: h * dz - 0.24,
            };
          }
        }
      }
    }
    return best && best.width > 1 && best.depth > 1 ? best : null;
  }
  function displayRole(device) {
    const domain = String(device.entity_id || "").split(".")[0];
    const category =
      device.entity_category || device.attributes?.entity_category;
    if (["config", "diagnostic"].includes(category)) return "auxiliary";
    if (["fan", "climate"].includes(domain)) return "primary";
    const name =
      (device.attributes?.friendly_name || "") + " " + (device.entity_id || "");
    if (
      /指示灯|状态灯|背光|童锁|指示亮度|上电状态|断电记忆|indicator|status_led|backlight|child_lock|power_on_behavior|防闪烁|电机反向|接线方式|勿扰|提示音|自动息屏|自动屏幕亮度|麦克风|睡眠模式|静音|anti_flicker|reverse_direction|do_not_disturb/i.test(
        name,
      )
    )
      return "auxiliary";
    return [
      "light",
      "cover",
      "climate",
      "fan",
      "switch",
      "media_player",
      "camera",
      "vacuum",
    ].includes(domain)
      ? "primary"
      : "auxiliary";
  }
  function autoPlace(layout, catalog, {primaryIds=[]} = {}) {
    const presentationIds=new Set(primaryIds);
    const next = JSON.parse(JSON.stringify(layout));
    let added = 0;
    for (const device of catalog.devices) {
      if (
        (displayRole(device) !== "primary" && !presentationIds.has(device.entity_id)) ||
        next.hiddenDevices?.includes(device.entity_id) ||
        next.devices.some((d) => d.entityId === device.entity_id) ||
        !device.space ||
        device.space.provenance === "name-inference"
      )
        continue;
      const room = next.rooms.find(
        (r) =>
          r.spaceId === device.space.id ||
          r.spaceId === device.space.registryId || device.space.sourceAreaIds?.includes(r.spaceId),
      );
      if (!room) continue;
      const count = next.devices.filter((d) => d.roomId === room.id).length,
        c = interior(room.points),
        a = (count * 137.5 * Math.PI) / 180;
      let pos = {
        x: c.x + Math.cos(a) * (0.35 + (count % 4) * 0.28),
        z: c.z + Math.sin(a) * (0.35 + (count % 4) * 0.28),
      };
      if (!inside(pos, room.points)) pos = c;
      const domain = device.entity_id.split(".")[0];
      let y =
        domain === "light"
          ? Math.min(2.3, room.height)
          : ["climate", "camera"].includes(domain)
            ? Math.min(1.8, room.height)
            : 0.35;
      if (domain === "cover") {
        let best = null;
        for (let i = 0; i < room.points.length; i++) {
          const p = room.points[i],
            q = room.points[(i + 1) % room.points.length],
            mid = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
          const v = {
            x: mid.x * 0.95 + c.x * 0.05,
            z: mid.z * 0.95 + c.z * 0.05,
          };
          if (inside(v, room.points)) {
            best = {
              ...v,
              rotation: (-Math.atan2(q.z - p.z, q.x - p.x) * 180) / Math.PI,
            };
            break;
          }
        }
        if (best) {
          pos = best;
          y = Math.min(1.3, room.height);
        }
      }
      next.devices.push({
        entityId: device.entity_id,
        roomId: room.id,
        ...pos,
        y,
        rotation: pos.rotation || 0,
        inferredPosition: true,
      });
      added++;
    }
    return { layout: validate(next), added };
  }
  function schematic(spaces) {
    const result = empty();
    result.name = "待校准的空间示意";
    const columns = Math.max(
      1,
      Math.ceil(Math.sqrt(Math.min(spaces.length, 30))),
    );
    spaces.slice(0, 30).forEach((s, i) =>
      result.rooms.push({
        id: "space-" + i,
        name: s.name,
        spaceId: s.id,
        x: (i % columns) * 5.2,
        z: Math.floor(i / columns) * 4.5,
        rotation: 0,
        height: 2.7,
        color: ["#40586b", "#465e59", "#645950", "#514e68"][i % 4],
        points: [
          { x: -2.3, z: -1.9 },
          { x: 2.3, z: -1.9 },
          { x: 2.3, z: 1.9 },
          { x: -2.3, z: 1.9 },
        ],
        openings: [],
      }),
    );
    return validate(result);
  }
  function validateRoomCandidates(candidates) {
    if (!Array.isArray(candidates) || candidates.length > 60)
      throw Error("候选空间数量无效");
    const rooms = [];
    let rejected = 0;
    for (const candidate of candidates) {
      try {
        const room = validate({ ...empty(), rooms: [candidate] }).rooms[0];
        if (rooms.some((r) => r.id === room.id)) throw Error("重复轮廓");
        rooms.push(room);
      } catch {
        rejected++;
      }
    }
    return { rooms, rejected };
  }
  function mergeRoomCandidates(layout, candidates) {
    const next = validate(layout);
    let added = 0,
      overlapping = 0,
      capacitySkipped = 0;
    const worldPoints = (r) => r.points.map((p) => localToWorld(r, p));
    function overlaps(a, b) {
      const points = worldPoints(a),
        xs = points.map((p) => p.x),
        zs = points.map((p) => p.z),
        minX = Math.min(...xs),
        maxX = Math.max(...xs),
        minZ = Math.min(...zs),
        maxZ = Math.max(...zs);
      let hits = 0;
      for (let z = 0; z < 24; z++)
        for (let x = 0; x < 24; x++) {
          const p = {
            x: minX + ((x + 0.5) / 24) * (maxX - minX),
            z: minZ + ((z + 0.5) / 24) * (maxZ - minZ),
          };
          if (
            inside(worldToLocal(a, p), a.points) &&
            inside(worldToLocal(b, p), b.points)
          )
            hits++;
        }
      return (
        (hits / 576) * (maxX - minX) * (maxZ - minZ) >
        Math.min(area(a.points), area(b.points)) * 0.15
      );
    }
    for (const room of candidates) {
      if (next.rooms.some((r) => r.id === room.id || overlaps(room, r))) {
        overlapping++;
        continue;
      }
      if (next.rooms.length >= 60) {
        capacitySkipped++;
        continue;
      }
      next.rooms.push(room);
      added++;
    }
    return { layout: validate(next), added, overlapping, capacitySkipped };
  }
  function rebuildRoomLayout(layout, candidates, spaces = []) {
    const current = validate(layout),
      accepted = validateRoomCandidates(candidates);
    if (!accepted.rooms.length) throw Error("请至少选择一个有效空间");
    const next = { ...current, rooms: accepted.rooms, devices: [] };
    const used = new Set();
    let parkedFurniture = 0;
    for (const room of next.rooms) {
      const sameId=current.rooms.find(old=>old.id===room.id);
      const sameName=current.rooms.filter(old=>old.name===room.name);
      const old=sameId || (sameName.length===1?sameName[0]:null);
      if(old?.decor) {
        room.decor=JSON.parse(JSON.stringify(old.decor));
        for(const item of room.decor.items || []) {
          if(item.x===undefined || item.z===undefined)continue;
          Object.assign(item,worldToLocal(room,localToWorld(old,item)));
          if(item.rotation!==undefined)item.rotation=((item.rotation+old.rotation-room.rotation+540)%360)-180;
          if(!inside(item,room.points)){if(!item.hidden)parkedFurniture++;item.hidden=true;}
        }
      }
      if (!room.spaceId) {
        const previous = current.rooms.filter(
            (r) => r.name === room.name && r.spaceId,
          ),
          matches = spaces.filter((s) => s.name === room.name);
        room.spaceId =
          previous.length === 1
            ? previous[0].spaceId
            : matches.length === 1
              ? matches[0].id
              : null;
      }
      if (room.spaceId) {
        if (used.has(room.spaceId)) room.spaceId = null;
        else used.add(room.spaceId);
      }
    }
    for (const device of current.devices) {
      const old = current.rooms.find((r) => r.id === device.roomId),
        world = localToWorld(old, device);
      const matches = next.rooms
        .filter((r) => inside(worldToLocal(r, world), r.points))
        .sort((a, b) => area(a.points) - area(b.points));
      const room = matches[0];
      if (!room) continue;
      const p = worldToLocal(room, world);
      next.devices.push({
        ...device,
        roomId: room.id,
        ...p,
        y: Math.min(room.height, device.y),
        rotation:
          ((device.rotation + old.rotation - room.rotation + 540) % 360) - 180,
      });
    }
    return {
      layout: validate(next),
      unplaced: current.devices.length - next.devices.length,
      parkedFurniture,
      rejected: accepted.rejected,
    };
  }
  return {
    Appearance,
    supportsFurnitureLight,
    navigationUpsert,navigationDelete,navigationExclude,navigationRestoreAuto,
    furnitureModel:Appearance.furnitureModel,
    deviceAppearanceModel:Appearance.deviceModel,
    exportLegacyAppearance:Appearance.toLegacyLayout,
    reconstructionKinds,
    lightingTypes,
    furnitureCatalog,
    deviceAppearanceCatalog,
    floorCatalog,
    floorAppearance,
    openingBayFootprint,
    empty,
    validate,
    polygon,
    inside,
    area,
    interior,
    localToWorld,
    worldToLocal,
    setFurniture,
    roomKind,
    roomPurpose,
    furnishingZone,
    updateProperty,
    updateProperties,
    analyzeThickWallPairs,
    displayRole,
    autoPlace,
    schematic,
    validateRoomCandidates,
    mergeRoomCandidates,
    rebuildRoomLayout,
  };
});
