// Read-only local evidence view. A rectangle inside a room is not proof that a
// photograph has been aligned with that room; no location is inferred here.
const NS='http://www.w3.org/2000/svg';
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const point=p=>p&&finite(p.x)&&finite(p.z)&&Math.abs(p.x)<=80&&Math.abs(p.z)<=80;
const text=value=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,60);
function geometry(value,room){
  if(!value||!point(value)||!['y','width','depth','height','rotation'].every(k=>finite(value[k]))||
    value.y<0||value.width<.05||value.width>12||value.depth<.03||value.depth>12||
    value.height<.02||value.height>6||value.y+value.height>(room.height??6)||Math.abs(value.rotation)>180)return null;
  const angle=value.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>({x:value.x+x*value.width/2*c-z*value.depth/2*s,z:value.z+x*value.width/2*s+z*value.depth/2*c}));
}
export function renderFurniturePlacementPreview({room,rows,selected=new Set(),source='photo'}={}){
  if(!room||!Array.isArray(room.points)||room.points.length<3||room.points.length>32||!room.points.every(point)||
    !Array.isArray(rows)||rows.length>40||typeof document==='undefined'||typeof document.createElementNS!=='function')return null;
  const section=document.createElement('section');section.className='h3-furniture-placement-preview';
  section.setAttribute('aria-label','家具候选位置核对');
  const heading=document.createElement('h4');heading.textContent='核对家具位置';
  const note=document.createElement('p');note.textContent=source==='default'?'本机布置预览；已有家具与设备保持，编号对应下方新增清单。':'仅示意待核对位置；不代表照片与户型方向已对齐。编号对应下方家具清单，勾选前请核对所在位置与朝向。';
  section.append(heading,note);
  const candidates=rows.map((row,index)=>({row,index,corners:geometry(row?.geometry,room)})).filter(row=>row.corners);
  if(!candidates.length){const message=document.createElement('p');message.textContent='旧任务没有可核对坐标，不能据此确认家具位置。';section.append(message);return section;}
  const all=[...room.points,...candidates.flatMap(row=>row.corners)],xs=all.map(p=>p.x),zs=all.map(p=>p.z);
  const minX=Math.min(...xs),minZ=Math.min(...zs),width=Math.max(...xs)-minX,depth=Math.max(...zs)-minZ;
  if(width<.01||depth<.01)return null;
  const pad=Math.max(width,depth)*.08,svg=document.createElementNS(NS,'svg');
  svg.setAttribute('viewBox',`${minX-pad} ${minZ-pad} ${width+pad*2} ${depth+pad*2}`);
  svg.setAttribute('role','img');svg.setAttribute('aria-label','房间轮廓与家具估计占位，编号对应家具清单');
  svg.style.width='100%';svg.style.height='220px';svg.style.maxHeight='220px';
  const make=(tag,attrs,parent=svg)=>{const node=document.createElementNS(NS,tag);for(const [key,value]of Object.entries(attrs))node.setAttribute(key,String(value));parent.append(node);return node;};
  make('polygon',{points:room.points.map(p=>`${p.x},${p.z}`).join(' '),fill:'#344a4633',stroke:'#81918d','stroke-width':2,'vector-effect':'non-scaling-stroke'});
  const legend=document.createElement('ul');legend.className='h3-furniture-placement-legend';
  for(const {row,index,corners}of candidates){
    const checked=selected instanceof Set&&selected.has(row.id),group=make('g',{'aria-label':`${index+1} ${text(row.label)} · ${checked?'已勾选':'待核对'}`});
    make('polygon',{points:corners.map(p=>`${p.x},${p.z}`).join(' '),fill:checked?'#56ddb344':'#b2baba16',stroke:checked?'#56ddb3':'#9faeaa','stroke-width':2,'stroke-dasharray':checked?'none':'5 4','vector-effect':'non-scaling-stroke'},group);
    const label=make('text',{x:row.geometry.x,y:row.geometry.z,'font-size':Math.max(width,depth)*.045,'text-anchor':'middle','dominant-baseline':'central',fill:checked?'#56ddb3':'#d8e3df'},group);label.textContent=String(index+1);
    const item=document.createElement('li');item.textContent=`${index+1} · ${text(row.label)}${row.kind==='tvwall'?' · 照片电视墙示意，不会移动 HA 电视点位':''}`;legend.append(item);
  }
  section.append(svg,legend);
  const invalid=rows.length-candidates.length;
  if(invalid){const message=document.createElement('p');message.textContent=`另有 ${invalid} 件建议没有有效位置坐标，未在图上补造位置。`;section.append(message);}
  return section;
}
