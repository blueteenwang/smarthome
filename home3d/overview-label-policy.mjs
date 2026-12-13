// Read-only overview presentation. Hidden markers remain in the original catalog
// and scene; this policy never edits observations, placements or search targets.
const finite=Number.isFinite;
const count=value=>finite(value)&&value>0?value:0;
export function overviewLabelBudget(width,height){
  if(!finite(width)||!finite(height)||width<=0||height<=0)return 0;
  const widthCap=width<=600?4:width<1100?7:10;
  return Math.min(widthCap,height<360?3:height<520?5:10);
}
function status(item){
  const s=item.summary||{};
  if(item.selected)return 'selected';
  if(item.busy)return 'busy';
  if(count(s.attention)||count(s.offline))return 'attention';
  if(count(s.running))return 'running';
  if(count(s.lightOn))return 'lit';
  if(count(s.unknown)||count(s.needsSync)||count(s.stale)||item.known===false)return 'unknown';
  return 'ordinary';
}
const ranks={selected:1000,busy:900,attention:800,unknown:400,running:600,lit:500,ordinary:100};
const rect=item=>({left:item.x-item.width/2,right:item.x+item.width/2,top:item.y-item.height/2,bottom:item.y+item.height/2});
const overlaps=(a,b,gap=6)=>a.left<b.right+gap&&a.right>b.left-gap&&a.top<b.bottom+gap&&a.bottom>b.top-gap;
const offsets=[[0,0],[0,-28],[0,28],[-36,0],[36,0],[0,-56],[0,56],[-64,-28],[64,-28],[-64,28],[64,28],[0,-84],[0,84],[-88,0],[88,0],[0,-112],[0,112],[-128,0],[128,0],[-128,-56],[128,-56],[-128,56],[128,56]];
/** Items use center x/y and measured width/height; blockedRects use edge bounds.
 * type is room/device; summary uses existing room-device counts. Selected and
 * busy markers outrank status, while one fitting room name is always reserved.
 * Explicit show-all bypasses this optional overview filter and placement policy.
 */
export function planOverviewLabels(items,{width,height,selectedId=null,blockedRects=[],showAllDeviceMarkers=false}={}){
  const rows=(Array.isArray(items)?items:[]).map((item,index)=>{
    const selected=item.selected===true||item.id===selectedId;
    const level=status({...item,selected});
    return {...item,selected,emphasis:level==='ordinary'?'muted':level,_order:index};
  });
  const visibleIds=new Set(),deemphasizedIds=new Set(),focusRequiredIds=new Set(),budget=overviewLabelBudget(width,height);
  const eligible=rows.filter(item=>item.visible!==false&&[item.x,item.y,item.width,item.height].every(finite)&&item.width>0&&item.height>0);
  if(showAllDeviceMarkers){
    for(const item of rows){if(item.visible!==false){visibleIds.add(item.id);if(item.emphasis==='muted')deemphasizedIds.add(item.id);}else if(item.selected)focusRequiredIds.add(item.id);}
    return {items:rows.map(({_order,...item})=>item),visibleIds,deemphasizedIds,focusRequiredIds,budget:eligible.length,bypass:true};
  }
  const blocked=(Array.isArray(blockedRects)?blockedRects:[]).filter(r=>r&&[r.left,r.top,r.right,r.bottom].every(finite)&&r.right>r.left&&r.bottom>r.top);
  const candidates=eligible.filter(item=>item.type==='room'||item.selected||item.busy||item.emphasis!=='muted');
  candidates.sort((a,b)=>(ranks[b.emphasis==='muted'?'ordinary':b.emphasis]||0)-(ranks[a.emphasis==='muted'?'ordinary':a.emphasis]||0)||a._order-b._order);
  const room=candidates.find(item=>item.type==='room');
  if(room){const index=candidates.indexOf(room),protectedPrefix=candidates.findIndex(item=>!item.selected&&!item.busy);const target=Math.min(protectedPrefix<0?candidates.length:protectedPrefix,Math.max(0,budget-1));if(index>target){candidates.splice(index,1);candidates.splice(target,0,room);}}
  const occupied=[],placed=new Map();
  for(const item of candidates){
    if(placed.size>=budget)break;
    if(item.width>width-16||item.height>height-16)continue;
    for(const [dx,dy]of item.type==='device'?[[0,0]]:offsets){
      const point=item.type==='device'?{...item}:{...item,x:Math.max(8+item.width/2,Math.min(width-8-item.width/2,item.x+dx)),y:Math.max(8+item.height/2,Math.min(height-8-item.height/2,item.y+dy))},box=rect(point);
      if(box.left<8||box.top<8||box.right>width-8||box.bottom>height-8)continue;
      if(blocked.some(r=>overlaps(box,r))||occupied.some(r=>overlaps(box,r)))continue;
      placed.set(item.id,point);occupied.push(box);break;
    }
  }
  const result=rows.map(item=>{
    const position=placed.get(item.id),{_order,...clean}=position||item;
    if(position){visibleIds.add(item.id);if(item.emphasis==='muted')deemphasizedIds.add(item.id);}
    else if(item.selected)focusRequiredIds.add(item.id);
    return {...clean,visible:Boolean(position)};
  });
  return {items:result,visibleIds,deemphasizedIds,focusRequiredIds,budget,bypass:false};
}
