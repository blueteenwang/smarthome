// Pure modelling assistance; no saved geometry, rendering or device operations.
const EPS = 1e-8;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const point = p => {
  if (!p || !finite(p.x) || !finite(p.z) || Math.abs(p.x)>512 || Math.abs(p.z)>512) throw Error('无效的建模坐标');
  return {x:p.x,z:p.z};
};
function options({enabled=true,tolerance=.15,grid=.1}={}) {
  if (typeof enabled!=='boolean' || !finite(tolerance) || tolerance<0 || tolerance>1 || !finite(grid) || grid<0 || grid>1 || grid>0&&grid<.001) throw Error('无效的吸附设置');
  return {enabled,tolerance,grid};
}
const result = (p,kind='none',guides=[]) => ({point:point(p),kind,guides});
const cross = (a,b,c) => (b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
function onSegment(p,a,b) {
  return Math.abs(cross(a,b,p))<EPS && p.x>=Math.min(a.x,b.x)-EPS && p.x<=Math.max(a.x,b.x)+EPS && p.z>=Math.min(a.z,b.z)-EPS && p.z<=Math.max(a.z,b.z)+EPS;
}
function intersects(a,b,c,d) {
  return cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0 ||
    onSegment(a,c,d)||onSegment(b,c,d)||onSegment(c,a,b)||onSegment(d,a,b);
}
// These bounds match the canonical polygon's safety checks. Its final validation
// still belongs to HomeLayout, after all other room and device constraints.
function validPolygon(points) {
  if (points.length<3||points.length>32||points.some(p=>Math.abs(p.x)>80||Math.abs(p.z)>80)) return false;
  let sum=0;
  for(let i=0;i<points.length;i++) {
    const a=points[i],b=points[(i+1)%points.length];
    if(distance(a,b)<.15-EPS)return false;
    sum+=a.x*b.z-b.x*a.z;
    for(let j=i+1;j<points.length;j++) {
      if(j===i+1||i===0&&j===points.length-1)continue;
      if(intersects(a,b,points[j],points[(j+1)%points.length]))return false;
    }
  }
  return Math.abs(sum)/2>=.25 && Math.abs(sum)/2<=2500;
}
function transform(room,p,inverse=false) {
  const angle=(inverse?-1:1)*room.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  const x=inverse?p.x-room.x:p.x,z=inverse?p.z-room.z:p.z;
  return {x:x*c-z*s+(inverse?0:room.x),z:x*s+z*c+(inverse?0:room.z)};
}
function roomPoints(room) {
  if(!room || !finite(room.x)||!finite(room.z)||!finite(room.rotation)||!Array.isArray(room.points)||room.points.length<3||room.points.length>32)throw Error('无效的空间轮廓');
  return room.points.map(point);
}
function gridPoint(p,grid) {
  return grid ? {x:Math.round(p.x/grid)*grid,z:Math.round(p.z/grid)*grid} : p;
}
function axisSnap(local,anchors,tolerance,toWorld) {
  const at={...local},guides=[];
  for(const axis of ['x','z']) {
    const anchor=anchors.filter(p=>Math.abs(p[axis]-local[axis])<=tolerance+EPS)
      .sort((a,b)=>Math.abs(a[axis]-local[axis])-Math.abs(b[axis]-local[axis]))[0];
    if(anchor){at[axis]=anchor[axis];guides.push({anchor,axis});}
  }
  return result(toWorld(at),'axis',guides.map(({anchor,axis})=>({from:toWorld(anchor),to:toWorld(at),axis})));
}

/** World coordinates in/out. Adjacent axes follow the edited room's rotation. */
export function snapVertex(layout,roomId,index,worldPoint,settings) {
  const raw=point(worldPoint),opts=options(settings);
  if(!opts.enabled)return result(raw);
  if(!layout||!Array.isArray(layout.rooms)||layout.rooms.length>60)throw Error('无效的家庭布局');
  const room=layout.rooms.find(r=>r.id===roomId),vertices=roomPoints(room);
  if(!Number.isInteger(index)||index<0||index>=vertices.length)throw Error('无效的轮廓顶点');
  const acceptable=world=>{
    const polygon=vertices.map(p=>({...p}));polygon[index]=transform(room,world,true);
    return validPolygon(polygon);
  };
  const corners=[];
  for(const other of layout.rooms)if(other.id!==roomId) {
    for(const vertex of roomPoints(other)) {
      const world=transform(other,vertex);
      if(distance(raw,world)<=opts.tolerance+EPS)corners.push(world);
    }
  }
  corners.sort((a,b)=>distance(raw,a)-distance(raw,b));
  for(const corner of corners)if(acceptable(corner))return result(corner,'corner',[{from:raw,to:point(corner),axis:'corner'}]);
  const local=transform(room,raw,true),anchors=[vertices[(index+vertices.length-1)%vertices.length],vertices[(index+1)%vertices.length]];
  const aligned=axisSnap(local,anchors,opts.tolerance,p=>transform(room,p));
  if(aligned.guides.length && acceptable(aligned.point))return aligned;
  const gridded=transform(room,gridPoint(local,opts.grid));
  if(acceptable(gridded))return result(gridded,opts.grid?'grid':'none');
  if(acceptable(raw))return result(raw);
  return result(transform(room,vertices[index]));
}

/** Drawing remains an explicit click/Enter operation; snapping never adds points. */
export function snapDrawPoint(points,worldPoint,settings) {
  const raw=point(worldPoint),opts=options(settings);
  if(!opts.enabled)return result(raw);
  if(!Array.isArray(points)||points.length>32)throw Error('无效的描绘轮廓');
  const vertices=points.map(point);
  if(!vertices.length)return result(gridPoint(raw,opts.grid),opts.grid?'grid':'none');
  // Closing onto the first vertex is offered only for an already valid polygon.
  if(vertices.length>=3 && distance(raw,vertices[0])<=opts.tolerance+EPS && validPolygon(vertices))
    return result(vertices[0],'corner',[{from:raw,to:point(vertices[0]),axis:'corner'}]);
  const last=vertices[vertices.length-1];
  const acceptable=p=>distance(p,last)>=.15-EPS && !vertices.slice(0,-1).some((a,i)=>i<vertices.length-2 && intersects(last,p,a,vertices[i+1]));
  const aligned=axisSnap(raw,[last],opts.tolerance,p=>p);
  if(aligned.guides.length && acceptable(aligned.point))return aligned;
  const gridded=gridPoint(raw,opts.grid);
  if(acceptable(gridded))return result(gridded,opts.grid?'grid':'none');
  return acceptable(raw)?result(raw):result(last);
}
