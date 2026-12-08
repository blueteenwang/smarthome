// Pure room-local edits. Validation never repairs, hides, or relocates attachments.
const cross = (a, b) => a.x * b.z - a.z * b.x;
const delta = (a, b) => ({ x: b.x - a.x, z: b.z - a.z });
const length = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);

function section(points, z) {
  const xs = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if ((a.z > z) !== (b.z > z)) xs.push(a.x + (z - a.z) * (b.x - a.x) / (b.z - a.z));
  }
  return xs.sort((a, b) => a - b);
}

// Between vertex/edge-intersection heights, every section endpoint is linear.
// Midpoint integration on those bands is exact, including concave polygons.
export function intersectionArea(a, b) {
  const bounds = points => ({ minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
    minZ: Math.min(...points.map(p => p.z)), maxZ: Math.max(...points.map(p => p.z)) });
  const ab = bounds(a), bb = bounds(b);
  if (ab.maxX <= bb.minX || bb.maxX <= ab.minX || ab.maxZ <= bb.minZ || bb.maxZ <= ab.minZ) return 0;
  const heights = [...a.map(p => p.z), ...b.map(p => p.z)];
  for (let i = 0; i < a.length; i++) {
    const p = a[i], r = delta(p, a[(i + 1) % a.length]);
    for (let j = 0; j < b.length; j++) {
      const q = b[j], s = delta(q, b[(j + 1) % b.length]), denominator = cross(r, s);
      if (denominator === 0) continue;
      const pq = delta(p, q), t = cross(pq, s) / denominator, u = cross(pq, r) / denominator;
      if (t > 0 && t < 1 && u > 0 && u < 1) heights.push(p.z + t * r.z);
    }
  }
  heights.sort((x, y) => x - y);
  let area = 0;
  for (let k = 1; k < heights.length; k++) {
    const low = heights[k - 1], high = heights[k];
    if (high <= low) continue;
    const ax = section(a, (low + high) / 2), bx = section(b, (low + high) / 2);
    let i = 0, j = 0, width = 0;
    while (i + 1 < ax.length && j + 1 < bx.length) {
      width += Math.max(0, Math.min(ax[i + 1], bx[j + 1]) - Math.max(ax[i], bx[j]));
      if (ax[i + 1] < bx[j + 1]) i += 2;
      else j += 2;
    }
    area += width * (high - low);
  }
  return area;
}

export function createRoomOutlineModel({ Model }) {
  if (!Model || typeof Model.validate !== 'function' || typeof Model.localToWorld !== 'function')
    throw Error('缺少布局几何校验依赖');

  function begin(layout, roomId, index) {
    const base = Model.validate(layout), room = base.rooms.find(candidate => candidate.id === roomId);
    if (!room) throw Error('空间不存在');
    if (!Number.isInteger(index) || index < 0 || index >= room.points.length) throw Error('轮廓顶点或墙边无效');
    const next = Model.validate(base), target = next.rooms.find(candidate => candidate.id === roomId);
    return { base, room, next, target };
  }

  function finish({ base, room, next }) {
    const validated = Model.validate(next), changed = validated.rooms.find(candidate => candidate.id === room.id);
    const world = candidate => candidate.points.map(point => Model.localToWorld(candidate, point));
    const oldPoints = world(room), newPoints = world(changed);
    for (const neighbor of base.rooms) {
      if (neighbor.id === room.id) continue;
      const points = world(neighbor);
      if (intersectionArea(newPoints, points) > intersectionArea(oldPoints, points) + 1e-7)
        throw Error('轮廓修改不能增加与其他空间的重叠面积');
    }
    return validated;
  }

  function remapOpening(opening, wall, distance, wallLength) {
    const margin=opening.type==='passage'?0:opening.edgeMargin??.1;
    if (distance - opening.width / 2 < margin - 1e-9 || distance + opening.width / 2 > wallLength - margin + 1e-9)
      throw Error('门窗跨过新顶点或距离墙边不足设定留边');
    return { ...opening, wall, offset: distance / wallLength };
  }

  function preserveOpeningCenters(before, after) {
    const center = (room, opening) => {
      const a = room.points[opening.wall], b = room.points[(opening.wall + 1) % room.points.length];
      return { x: a.x + (b.x - a.x) * opening.offset, z: a.z + (b.z - a.z) * opening.offset };
    };
    for (let i = 0; i < before.openings.length; i++) {
      if (length(center(before, before.openings[i]), center(after, after.openings[i])) > 1e-7)
        throw Error('当前布局精度无法保持原门窗位置，请调整顶点位置');
    }
  }

  function insert(layout, roomId, edgeIndex, t = .5) {
    if (!Number.isFinite(t) || t <= 0 || t >= 1) throw Error('插入点必须位于墙边内部');
    const edit = begin(layout, roomId, edgeIndex), { room, target } = edit, n = room.points.length;
    if (n >= 32) throw Error('空间轮廓最多 32 个顶点');
    const a = room.points[edgeIndex], b = room.points[(edgeIndex + 1) % n], oldLength = length(a, b);
    const point = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    target.points.splice(edgeIndex + 1, 0, point);
    target.openings = room.openings.map(opening => {
      if (opening.wall !== edgeIndex) return { ...opening, wall: opening.wall > edgeIndex ? opening.wall + 1 : opening.wall };
      const distance = opening.offset * oldLength, split = oldLength * t;
      return distance <= split
        ? remapOpening(opening, edgeIndex, distance, split)
        : remapOpening(opening, edgeIndex + 1, distance - split, oldLength - split);
    });
    const result = finish(edit), actual = result.rooms.find(candidate => candidate.id === roomId).points[edgeIndex + 1];
    if (Math.abs(cross(delta(a, b), delta(a, actual))) / oldLength > 1e-7)
      throw Error('当前布局精度无法将新顶点保持在原墙边上');
    preserveOpeningCenters(room, result.rooms.find(candidate => candidate.id === roomId));
    return result;
  }

  function remove(layout, roomId, vertexIndex) {
    const edit = begin(layout, roomId, vertexIndex), { room, target } = edit, n = room.points.length;
    if (n <= 3) throw Error('空间轮廓至少需要 3 个顶点');
    const incoming = (vertexIndex + n - 1) % n, outgoing = vertexIndex;
    const a = room.points[incoming], b = room.points[(vertexIndex + 1) % n];
    const mergedDirection = delta(a, b), mergedLength = length(a, b);
    target.points.splice(vertexIndex, 1);
    const mergedWall = vertexIndex === 0 ? n - 2 : vertexIndex - 1;
    target.openings = room.openings.map(opening => {
      if (opening.wall !== incoming && opening.wall !== outgoing)
        return { ...opening, wall: opening.wall > vertexIndex ? opening.wall - 1 : opening.wall };
      const start = room.points[opening.wall], end = room.points[(opening.wall + 1) % n];
      const direction = delta(start, end), oldLength = length(start, end);
      const center = { x: start.x + direction.x * opening.offset, z: start.z + direction.z * opening.offset };
      const relative = delta(a, center);
      if (!mergedLength || Math.abs(cross(direction, mergedDirection)) / oldLength / mergedLength > 1e-9 ||
          Math.abs(cross(relative, mergedDirection)) / mergedLength > 1e-7 ||
          direction.x * mergedDirection.x + direction.z * mergedDirection.z <= 0)
        throw Error('带门窗的墙边不能通过删除拐角改变方向或位置');
      const distance = (relative.x * mergedDirection.x + relative.z * mergedDirection.z) / mergedLength;
      return remapOpening(opening, mergedWall, distance, mergedLength);
    });
    const result = finish(edit);
    preserveOpeningCenters(room, result.rooms.find(candidate => candidate.id === roomId));
    return result;
  }

  function move(layout, roomId, vertexIndex, point) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) throw Error('顶点坐标无效');
    const edit = begin(layout, roomId, vertexIndex);
    edit.target.points[vertexIndex] = { x: point.x, z: point.z };
    // A corner edit must not silently slide a physical opening with its offset.
    // Only extend/shorten the same supporting line; retain the entire opening.
    edit.target.openings = edit.room.openings.map(opening => {
      const a = edit.room.points[opening.wall], b = edit.room.points[(opening.wall + 1) % edit.room.points.length];
      const na = edit.target.points[opening.wall], nb = edit.target.points[(opening.wall + 1) % edit.target.points.length];
      if (a.x === na.x && a.z === na.z && b.x === nb.x && b.z === nb.z) return opening;
      const oldDirection = delta(a, b), direction = delta(na, nb), oldLength = length(a, b), newLength = length(na, nb);
      if (!newLength || Math.abs(cross(oldDirection, direction)) / oldLength / newLength > 1e-9 ||
          Math.abs(cross(delta(na, a), direction)) / newLength > 1e-7 ||
          oldDirection.x * direction.x + oldDirection.z * direction.z <= 0)
        throw Error('带门窗的墙边不能改变方向或横移；请先调整门窗，再校正墙边');
      const center = {x:a.x + oldDirection.x * opening.offset, z:a.z + oldDirection.z * opening.offset};
      const relative = delta(na, center), distance = (relative.x * direction.x + relative.z * direction.z) / newLength;
      return remapOpening(opening, opening.wall, distance, newLength);
    });
    const result = finish(edit);
    preserveOpeningCenters(edit.room, result.rooms.find(candidate => candidate.id === roomId));
    return result;
  }
  function align(layout, roomId, wallIndex, axis) {
    if (!['horizontal','vertical'].includes(axis)) throw Error('请选择水平或竖直墙线');
    const edit = begin(layout, roomId, wallIndex), {room,target} = edit, n=room.points.length;
    const end=(wallIndex+1)%n, a=room.points[wallIndex], b=room.points[end], doors=room.openings.filter(o=>o.wall===wallIndex);
    const anchor=doors.length ? {x:a.x+(b.x-a.x)*doors[0].offset,z:a.z+(b.z-a.z)*doors[0].offset} : {x:(a.x+b.x)/2,z:(a.z+b.z)/2};
    const coordinate=axis==='vertical'?'x':'z', value=Math.round(anchor[coordinate]*1000)/1000;
    target.points[wallIndex]={...a,[coordinate]:value};target.points[end]={...b,[coordinate]:value};
    target.openings=room.openings.map(opening=>{
      const oa=room.points[opening.wall],ob=room.points[(opening.wall+1)%n],na=target.points[opening.wall],nb=target.points[(opening.wall+1)%n];
      if(oa.x===na.x&&oa.z===na.z&&ob.x===nb.x&&ob.z===nb.z)return opening;
      const oldDirection=delta(oa,ob),direction=delta(na,nb),oldLength=length(oa,ob),newLength=length(na,nb);
      const center={x:oa.x+oldDirection.x*opening.offset,z:oa.z+oldDirection.z*opening.offset};
      if(opening.wall!==wallIndex&&(Math.abs(cross(oldDirection,direction))/oldLength/newLength>1e-9||Math.abs(cross(delta(na,oa),direction))/newLength>1e-7))
        throw Error('相邻墙边带有门窗，无法同时改变其方向；请分别核对门窗');
      if(!newLength||oldDirection.x*direction.x+oldDirection.z*direction.z<=0)throw Error('对齐后墙边方向无效');
      const relative=delta(na,center),distance=(relative.x*direction.x+relative.z*direction.z)/newLength;
      return remapOpening(opening,opening.wall,distance,newLength);
    });
    const result=finish(edit),actual=result.rooms.find(r=>r.id===roomId);
    let maxOpeningShift=0;
    for(let i=0;i<room.openings.length;i++){
      const center=(r,o)=>{const a=r.points[o.wall],b=r.points[(o.wall+1)%r.points.length];return{x:a.x+(b.x-a.x)*o.offset,z:a.z+(b.z-a.z)*o.offset};};
      const shift=length(center(room,room.openings[i]),center(actual,actual.openings[i]));
      if(shift>(room.openings[i].wall === wallIndex ? .001 : 1e-7)+1e-9)throw Error('对齐后门窗位移超过 1 毫米，请先核对门窗');
      maxOpeningShift=Math.max(maxOpeningShift,shift);
    }
    // Preserve every already-corresponding doorway on the other side. This is
    // a geometry check, not an invitation to create or widen a peer opening.
    const passage=o=>['door','sliding','passage'].includes(o.type);
    const worldOpening=(r,o)=>{const a=Model.localToWorld(r,r.points[o.wall]),b=Model.localToWorld(r,r.points[(o.wall+1)%r.points.length]),d=delta(a,b),len=length(a,b);return{center:{x:a.x+d.x*o.offset,z:a.z+d.z*o.offset},unit:{x:d.x/len,z:d.z/len},width:o.width};};
    const connected=(a,b)=>{const d=delta(a.center,b.center);return Math.abs(a.unit.x*b.unit.x+a.unit.z*b.unit.z)>.995&&Math.abs(cross(d,a.unit))<=.45&&Math.abs(d.x*a.unit.x+d.z*a.unit.z)<=.05&&Math.abs(a.width-b.width)<=.05;};
    for(let i=0;i<room.openings.length;i++){
      const opening=room.openings[i];if(opening.wall!==wallIndex||!passage(opening))continue;
      const old=worldOpening(room,opening),peers=[];
      for(const neighbor of edit.base.rooms)if(neighbor.id!==roomId)for(const peer of neighbor.openings||[])if(passage(peer)&&connected(old,worldOpening(neighbor,peer)))peers.push({neighbor,peer});
      if(peers.length>1)throw Error('门洞有多个对侧候选，请先确认对应关系');
      if(peers.some(({neighbor,peer})=>!connected(worldOpening(actual,actual.openings[i]),worldOpening(neighbor,peer))))throw Error('对齐后无法保持对侧门洞贯通，请先校正两侧门洞');
    }
    return {layout:result,report:{wallIndex,axis,openingDirectionsAdjusted:doors.length,maxOpeningShift}};
  }
  return { insert, remove, move, align };
}
