import {recoverSingleRegionClosure} from './plan-closure-recovery.mjs';
import {recoverClosedRegions} from './plan-closed-regions.mjs';
import {extractPlanWindowEvidence} from './plan-window-evidence.mjs';
import {extractPlanOpenRegionEvidence} from './plan-open-region-evidence.mjs';
import {extractPlanExteriorGapEvidence} from './plan-exterior-gap-evidence.mjs';
// Local image processing only. Does not infer HA identities or execute devices.
function morph(mask, width, height, radius, expand) {
  if (!radius) return mask;
  let source = mask;
  for (const vertical of [false, true]) {
    const length = vertical ? height : width,
      lines = vertical ? width : height;
    const target = new Uint8Array(mask.length),
      sums = new Int32Array(length + 1);
    for (let line = 0; line < lines; line++) {
      sums[0] = 0;
      for (let i = 0; i < length; i++)
        sums[i + 1] =
          sums[i] + source[vertical ? i * width + line : line * width + i];
      for (let i = 0; i < length; i++) {
        const lo = Math.max(0, i - radius),
          hi = Math.min(length, i + radius + 1),
          sum = sums[hi] - sums[lo];
        target[vertical ? i * width + line : line * width + i] = expand
          ? Number(sum > 0)
          // Outside the raster is unknown, not evidence that a wall is open.
          // Erode only the observed window so a tightly cropped, still closed
          // exterior wall survives the closing operation at image boundaries.
          : Number(sum === hi - lo);
      }
    }
    source = target;
  }
  return source;
}
function area(points) {
  return (
    Math.abs(
      points.reduce((n, p, i) => {
        const q = points[(i + 1) % points.length];
        return n + p.x * q.z - q.x * p.z;
      }, 0),
    ) / 2
  );
}
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const a = points[0],
    b = points.at(-1),
    dx = b.x - a.x,
    dz = b.z - a.z,
    den = dx * dx + dz * dz;
  let largest = 0,
    index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i],
      t = den
        ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / den))
        : 0;
    const distance = Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
    if (distance > largest) {
      largest = distance;
      index = i;
    }
  }
  return largest > tolerance
    ? [
        ...simplify(points.slice(0, index + 1), tolerance).slice(0, -1),
        ...simplify(points.slice(index), tolerance),
      ]
    : [a, b];
}
function outline(indices, labels, label, width, height, scale, linear = false) {
  const stride = width + 1,
    edges = new Map();
  const edge = (x, y, nx, ny) => {
    const from = y * stride + x,
      to = ny * stride + nx;
    if (!edges.has(from)) edges.set(from, []);
    edges.get(from).push(to);
  };
  for (const p of indices) {
    const x = p % width,
      y = Math.floor(p / width);
    if (!y || labels[p - width] !== label) edge(x, y, x + 1, y);
    if (x === width - 1 || labels[p + 1] !== label)
      edge(x + 1, y, x + 1, y + 1);
    if (y === height - 1 || labels[p + width] !== label)
      edge(x + 1, y + 1, x, y + 1);
    if (!x || labels[p - 1] !== label) edge(x, y + 1, x, y);
  }
  let best = [];
  while (edges.size) {
    const start = edges.keys().next().value;
    let current = start,
      loop = [],
      closed = false;
    for (let i = 0; i <= indices.length * 4; i++) {
      loop.push({ x: current % stride, z: Math.floor(current / stride) });
      const next = edges.get(current);
      if (!next?.length) break;
      const to = next.pop();
      if (!next.length) edges.delete(current);
      current = to;
      if (current === start) {
        closed = true;
        break;
      }
    }
    if (closed && area(loop) > area(best)) best = loop;
  }
  if (best.length < 3) return [];
  // Split a closed loop at a distant vertex before applying RDP.
  let split = 1;
  for (let i = 2; i < best.length; i++)
    if (
      Math.hypot(best[i].x - best[0].x, best[i].z - best[0].z) >
      Math.hypot(best[split].x - best[0].x, best[split].z - best[0].z)
    )
      split = i;
  let result = [];
  for (
    let tolerance = linear ? Math.max(0.8, Math.min(width,height)*.001) : Math.max(0.8, 0.065 / scale);
    tolerance < Math.max(width, height);
    tolerance *= 1.5
  ) {
    result = [
      ...simplify(best.slice(0, split + 1), tolerance).slice(0, -1),
      ...simplify([...best.slice(split), best[0]], tolerance).slice(0, -1),
    ];
    if (result.length <= 32) break;
  }
  return result;
}
const GEOMETRY_EPSILON = 1e-7;
const turn = (a,b,c) => (b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
function onEdge(point,a,b){
  return Math.abs(turn(a,b,point))<=GEOMETRY_EPSILON&&point.x>=Math.min(a.x,b.x)-GEOMETRY_EPSILON&&point.x<=Math.max(a.x,b.x)+GEOMETRY_EPSILON&&point.z>=Math.min(a.z,b.z)-GEOMETRY_EPSILON&&point.z<=Math.max(a.z,b.z)+GEOMETRY_EPSILON;
}
function strictlyInside(point,polygon){
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[j],b=polygon[i];
    if(onEdge(point,a,b))return false;
    if((a.z>point.z)!==(b.z>point.z)&&point.x<(b.x-a.x)*(point.z-a.z)/(b.z-a.z)+a.x)inside=!inside;
  }
  return inside;
}
function intersects(a,b,c,d){
  const first=turn(a,b,c),second=turn(a,b,d),third=turn(c,d,a),fourth=turn(c,d,b);
  return (first>GEOMETRY_EPSILON&&second<-GEOMETRY_EPSILON||first<-GEOMETRY_EPSILON&&second>GEOMETRY_EPSILON)&&
    (third>GEOMETRY_EPSILON&&fourth<-GEOMETRY_EPSILON||third<-GEOMETRY_EPSILON&&fourth>GEOMETRY_EPSILON)||
    onEdge(c,a,b)||onEdge(d,a,b)||onEdge(a,c,d)||onEdge(b,c,d);
}
function scanIntervals(polygon,z){
  const crossings=[];
  for(const [index,a] of polygon.entries()){
    const b=polygon[(index+1)%polygon.length];
    if((a.z>z)!==(b.z>z))crossings.push(a.x+(z-a.z)*(b.x-a.x)/(b.z-a.z));
  }
  crossings.sort((a,b)=>a-b);return crossings;
}
function overlapsContours(first,second){
  if(first.some(point=>strictlyInside(point,second))||second.some(point=>strictlyInside(point,first)))return true;
  const properCrossing=first.some((a,index)=>second.some((c,other)=>{
    const b=first[(index+1)%first.length],d=second[(other+1)%second.length];
    const abC=turn(a,b,c),abD=turn(a,b,d),cdA=turn(c,d,a),cdB=turn(c,d,b);
    return (abC>GEOMETRY_EPSILON&&abD<-GEOMETRY_EPSILON||abC<-GEOMETRY_EPSILON&&abD>GEOMETRY_EPSILON)&&
      (cdA>GEOMETRY_EPSILON&&cdB<-GEOMETRY_EPSILON||cdA<-GEOMETRY_EPSILON&&cdB>GEOMETRY_EPSILON);
  }));
  if(properCrossing)return true;
  // Collinear boundaries and identical contours can have positive-area
  // overlap without a strictly interior vertex or proper edge crossing.
  // With crossings excluded, endpoint order is fixed between vertex heights;
  // test the exact open horizontal intervals in each such band, not a bbox.
  const heights=[...new Set([...first,...second].map(point=>point.z))].sort((a,b)=>a-b);
  for(let band=1;band<heights.length;band++){
    if(heights[band]-heights[band-1]<=GEOMETRY_EPSILON)continue;
    const z=(heights[band]+heights[band-1])/2,left=scanIntervals(first,z),right=scanIntervals(second,z);
    for(let a=0,b=0;a+1<left.length&&b+1<right.length;){
      if(Math.min(left[a+1],right[b+1])-Math.max(left[a],right[b])>GEOMETRY_EPSILON)return true;
      if(left[a+1]<right[b+1])a+=2;else b+=2;
    }
  }
  return false;
}
function containsContour(parent,child){
  if(!child.every(point=>strictlyInside(point,parent)))return false;
  // All child edges must stay strictly inside, including in concave parents.
  // Vertex checks alone can miss an edge crossing an exterior notch.
  return child.every((a,index)=>!parent.some((c,other)=>intersects(a,child[(index+1)%child.length],c,parent[(other+1)%parent.length])));
}
function classifyRegions(regions){
  const raw=regions.map((region,index)=>({id:'region-'+(index+1),points:region.points.map(point=>({...point})),area:region.area}));
  const parents=raw.map((region,index)=>raw.map((candidate,other)=>other!==index&&containsContour(candidate.points,region.points)?other:-1).filter(other=>other>=0));
  const classified=raw.map((region,index)=>{
    const containers=parents[index],nearest=[...containers].sort((a,b)=>area(raw[a].points)-area(raw[b].points)||a-b)[0];
    return {...region,recommended:!containers.length,reason:containers.length?'nested-outline':null,parentId:nearest===undefined?null:raw[nearest].id,
      conflictsWith:raw.filter((candidate,other)=>other!==index&&overlapsContours(candidate.points,region.points)).map(candidate=>candidate.id)};
  });
  return {rawRegions:classified,regions:classified.filter(region=>region.recommended),ambiguousRegions:classified.filter(region=>!region.recommended),
    candidateCount:classified.length,recommendedCount:classified.filter(region=>region.recommended).length,ambiguousCount:classified.filter(region=>!region.recommended).length};
}
function collectRegions(walls,width,height,scale,settings,profile,maximumFraction=.8){
  const labels = new Int32Array(walls.length),
    queue = new Int32Array(walls.length),
    regions = [];
  let label = 0;
  for (let seed = 0; seed < labels.length; seed++) {
    if (walls[seed] || labels[seed]) continue;
    label++;
    let head = 0,
      tail = 1,
      touches = false;
    queue[0] = seed;
    labels[seed] = label;
    let minX = width,
      maxX = 0,
      minY = height,
      maxY = 0;
    while (head < tail) {
      const p = queue[head++],
        x = p % width,
        y = Math.floor(p / width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      if (!x || !y || x === width - 1 || y === height - 1) touches = true;
      for (const n of [
        x ? p - 1 : -1,
        x < width - 1 ? p + 1 : -1,
        y ? p - width : -1,
        y < height - 1 ? p + width : -1,
      ])
        if (n >= 0 && !walls[n] && !labels[n]) {
          labels[n] = label;
          queue[tail++] = n;
        }
    }
    if (
      touches ||
      tail * scale * scale < settings.minArea ||
      tail > width * height * maximumFraction ||
      (maxX - minX) * scale < (settings.minSpan ?? (profile === "small" ? 0.4 : 0.6)) ||
      (maxY - minY) * scale < (settings.minSpan ?? (profile === "small" ? 0.4 : 0.6))
    )
      continue;
    const points = outline(
      queue.subarray(0, tail),
      labels,
      label,
      width,
      height,
      scale,
      settings.linear,
    );
    if (
      points.length >= 3 &&
      points.length <= 32 &&
      area(points) * scale * scale >= settings.minArea
    )
      regions.push({ points, area: area(points) * scale * scale, label, seed });
  }
  return {regions,labels};
}
// Keep long wall strokes before closing door openings. Short typography and
// furniture marks must not become partitions merely because closing joins them.
// Four scan directions retain orthogonal and diagonal drawings; unsupported
// angles can still be reviewed through the existing unfiltered profiles.
function structuralStrokes(mask, width, height) {
  const result = new Uint8Array(mask.length);
  for (const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]) {
    const minimum = Math.max(8, Math.ceil(Math.min(width,height) * 0.03 / Math.hypot(dx,dy)));
    for (let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const px=x-dx, py=y-dy;
      if(px>=0&&px<width&&py>=0&&py<height) continue;
      let start=0, length=0;
      const stride=dy*width+dx;
      const flush=()=>{
        if(length>=minimum)for(let i=0,p=start;i<length;i++,p+=stride)result[p]=1;
        length=0;
      };
      for(let xx=x,yy=y;xx>=0&&xx<width&&yy>=0&&yy<height;xx+=dx,yy+=dy) {
        const p=yy*width+xx;
        if(mask[p]){if(!length)start=p;length++;}else if(length)flush();
      }
      if(length)flush();
    }
  }
  return result;
}
export function detectPlan({
  data,
  width,
  height,
  widthMeters,
  profile = "structural",
}) {
  const settings = {
    structural: { threshold: 200, gap: 0.48, minArea: 0.65, linear: true },
    'structural-topology': { threshold: 200, gap: 0.48, minArea: 0.65, linear: true, closureRecovery: true },
    // Auxiliary evidence only: retain thin neutral/white door leaves instead of
    // long-stroke filtering. These profiles never replace the default detector.
    'door-symbols-2': { threshold: 200, minArea: 0.65, linear: true, doorSymbols: true, radius: 2 },
    'door-symbols-3': { threshold: 200, minArea: 0.65, linear: true, doorSymbols: true, radius: 3 },
    standard: { threshold: 115, gap: 0.48, minArea: 0.65 },
    light: { threshold: 180, gap: 0.48, minArea: 0.65 },
    small: { threshold: 155, gap: 0.2, minArea: 0.3 },
    wide: { threshold: 155, gap: 0.85, minArea: 0.65 },
  }[profile];
  if (!settings) throw Error("识别模式无效");
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 16 ||
    height < 16 ||
    width > 1536 ||
    height > 1536 ||
    !Number.isFinite(widthMeters) ||
    widthMeters < 1 ||
    widthMeters > 120 ||
    data.length !== width * height * 4
  )
    throw Error("识别图片尺寸无效");
  const scale = widthMeters / width,
    mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const j = i * 4,
      a = data[j + 3] / 255;
    const luminance =
      (data[j] * 0.2126 + data[j + 1] * 0.7152 + data[j + 2] * 0.0722) * a +
      255 * (1 - a);
    // Colored floor textures and decorative ink are not evidence of walls.
    // Keep near-neutral gray strokes (including light walls), plus near-black
    // ink. This remains conservative: colored walls need manual review.
    const maximum = Math.max(data[j], data[j + 1], data[j + 2]),
      chroma = maximum - Math.min(data[j], data[j + 1], data[j + 2]),
      wallTone = chroma <= 20 || maximum <= 60;
    const visibleMinimum = Math.min(data[j],data[j+1],data[j+2])*a+255*(1-a),
      visibleChroma = chroma*a;
    mask[i] = Number(luminance < settings.threshold && wallTone ||
      settings.doorSymbols && visibleMinimum > 235 && visibleChroma < 12);
  }
  if(settings.linear) {
    // Structural segmentation depends on image proportions, not a user's later
    // metre calibration. Resizing or changing the ruler must not create rooms.
    settings.minArea = width * height * 0.0008 * scale * scale;
    settings.minSpan = Math.min(width,height) * 0.015 * scale;
    if(!settings.doorSymbols)mask.set(structuralStrokes(mask,width,height));
  }
  // Close typical doorway gaps. Geometry remains an editable approximation.
  const radius = settings.radius ?? Math.min(64, Math.max(1, Math.round(settings.linear ? Math.min(width,height) * 0.034 : settings.gap / scale)));
  const walls = morph(
    morph(mask, width, height, radius, true),
    width,
    height,
    radius,
    false,
  );
  let original=collectRegions(mask,width,height,scale,settings,profile,1);
  if(original.regions.length>60)throw Error("原始候选轮廓过多，请裁剪清晰户型图后重试");
  let closed = collectRegions(walls,width,height,scale,settings,profile);
  if(closed.regions.length>60)throw Error("候选轮廓过多，请使用清晰、裁剪后的户型图，或手动描绘");
  let recovery=settings.linear?recoverClosedRegions(original.regions,closed.regions,{width,height,scale,mask,radius,contains:containsContour,overlaps:overlapsContours}):{regions:closed.regions,restoredCount:0};
  if(settings.linear&&!settings.doorSymbols){
    const protectedRooms=classifyRegions(recovery.regions).regions;
    const acceptSegment=segment=>{
      const {a,b,axis,halfWidth}=segment,vx=-axis.z,vz=axis.x,half=halfWidth+.5*(Math.abs(axis.x)+Math.abs(axis.z));
      const band=[{x:a.x+vx*half,z:a.z+vz*half},{x:b.x+vx*half,z:b.z+vz*half},
        {x:b.x-vx*half,z:b.z-vz*half},{x:a.x-vx*half,z:a.z-vz*half}];
      return !protectedRooms.some(room=>overlapsContours(room.points,band));
    };
    // A leaked exterior window may already belong to a wrong morph-closed room.
    // Only this exterior-specific evidence uses independently closed originals;
    // existing window/interior evidence keeps the stricter recovered-room guard.
    const originalProtected=classifyRegions(original.regions).regions;
    const acceptExteriorSegment=segment=>{
      const {a,b,axis,halfWidth}=segment,vx=-axis.z,vz=axis.x,half=halfWidth+.5*(Math.abs(axis.x)+Math.abs(axis.z));
      const band=[{x:a.x+vx*half,z:a.z+vz*half},{x:b.x+vx*half,z:b.z+vz*half},
        {x:b.x-vx*half,z:b.z-vz*half},{x:a.x-vx*half,z:a.z-vz*half}];
      return !originalProtected.some(room=>overlapsContours(room.points,band));
    };
    const evidence=[extractPlanWindowEvidence({data,width,height,acceptSegment}),extractPlanOpenRegionEvidence({data,width,height,acceptSegment}),
      extractPlanExteriorGapEvidence({data,width,height,acceptSegment:acceptExteriorSegment})];
    if(evidence.some(item=>item.stats.addedPixels)){
      for(const item of evidence)for(let i=0;i<mask.length;i++)if(item.mask[i])mask[i]=1;
      mask.set(structuralStrokes(mask,width,height));
      original=collectRegions(mask,width,height,scale,settings,profile,1);
      if(original.regions.length>60)throw Error("原始候选轮廓过多，请裁剪清晰户型图后重试");
      closed=collectRegions(morph(morph(mask,width,height,radius,true),width,height,radius,false),width,height,scale,settings,profile);
      recovery=recoverClosedRegions(original.regions,closed.regions,{width,height,scale,mask,radius,contains:containsContour,overlaps:overlapsContours});
    }
  }
  if(settings.closureRecovery){
    const finalClosed=morph(morph(mask,width,height,radius,true),width,height,radius,false);
    const restored=recoverSingleRegionClosure({originalMask:mask,closedMask:finalClosed,width,height});
    const auxiliary=collectRegions(restored.mask,width,height,scale,settings,profile);
    recovery={regions:auxiliary.regions,restoredCount:restored.stats.restoredComponents||0};
  }
  const regions=recovery.regions;
  regions.sort(
    (a, b) =>
      Math.min(...a.points.map((p) => p.z)) -
        Math.min(...b.points.map((p) => p.z)) ||
      Math.min(...a.points.map((p) => p.x)) -
        Math.min(...b.points.map((p) => p.x)),
  );
  if (regions.length > 60)
    throw Error("候选轮廓过多，请使用清晰、裁剪后的户型图，或手动描绘");
  const classified=classifyRegions(regions);
  // Keep evidence from independent closed outlines before doorway closing.
  // Closing can bridge a nearby inner frame to an exterior wall, making the
  // final outer contour concave; its raw free-region origin still remains known.

  const sourceParents=original.regions.map((region,index)=>original.regions.map((parent,other)=>other!==index&&containsContour(parent.points,region.points)?other:-1).filter(other=>other>=0));
  const sourceFor=regions.map(region=>original.labels[region.seed]);
  for(const [index,region] of classified.rawRegions.entries()){
    const sourceIndex=original.regions.findIndex(source=>source.label===sourceFor[index]);
    const containers=sourceParents[sourceIndex]||[];
    if(!containers.length)continue;
    const nearest=[...containers].sort((a,b)=>area(original.regions[a].points)-area(original.regions[b].points)||a-b)[0];
    const matches=regions.map((_,other)=>sourceFor[other]===original.regions[nearest].label?other:-1).filter(other=>other>=0);
    region.recommended=false;region.reason='nested-outline';
    region.parentId=matches.length===1?classified.rawRegions[matches[0]].id:null;
    region.nestingEvidence={stage:'pre-closing',sourceId:'raw-region-'+(sourceIndex+1),parentSourceId:'raw-region-'+(nearest+1)};
  }
  return {regions:classified.rawRegions.filter(region=>region.recommended),ambiguousRegions:classified.rawRegions.filter(region=>!region.recommended),rawRegions:classified.rawRegions,
    candidateCount:classified.rawRegions.length,recommendedCount:classified.rawRegions.filter(region=>region.recommended).length,ambiguousCount:classified.rawRegions.filter(region=>!region.recommended).length,
    preClosingRegions:original.regions.map((region,index)=>({id:'raw-region-'+(index+1),points:region.points,area:region.area})),width,height,recoveredClosedCount:recovery.restoredCount,method:settings.doorSymbols?'auxiliary-door-symbols':settings.closureRecovery?'auxiliary-closure-recovery':'local-wall-segmentation',...((settings.doorSymbols||settings.closureRecovery)?{evidenceOnly:true,profile}:{})};
}
// Remove tiny raster stair steps without relaxing the shared geometry rules.
export function cleanContour(input, minEdge = 0.17) {
  const points = input.map((p) => ({ ...p }));
  let changed = true;
  while (changed && points.length > 3) {
    changed = false;
    for (let i = 0; i < points.length; i++) {
      const next = (i + 1) % points.length;
      if (
        Math.hypot(points[i].x - points[next].x, points[i].z - points[next].z) <
        minEdge
      ) {
        points.splice(next, 1);
        changed = true;
        break;
      }
    }
  }
  changed = true;
  while (changed && points.length > 3) {
    changed = false;
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length],
        p = points[i],
        b = points[(i + 1) % points.length],
        dx = b.x - a.x,
        dz = b.z - a.z,
        length = Math.hypot(dx, dz);
      if (
        length &&
        Math.abs(dx * (p.z - a.z) - dz * (p.x - a.x)) / length < 0.01 &&
        (p.x - a.x) * (p.x - b.x) + (p.z - a.z) * (p.z - b.z) <= 0
      ) {
        points.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return points;
}
export function reviewCandidates(result, plan, prefix = "detected") {
  const scale = plan.width / result.width,
    depthScale = plan.depth / result.height,
    a = (plan.rotation * Math.PI) / 180;
  const source=result.rawRegions||[...result.regions,...(result.ambiguousRegions||[])];
  const classified=result.rawRegions?.every(region=>typeof region.id==='string'&&typeof region.recommended==='boolean')?structuredClone(result.rawRegions):classifyRegions(source).rawRegions;
  return classified.map((region, i) => {
    const coordinates = cleanContour(
      region.points.map((p) => ({
        x: p.x * scale - plan.width / 2,
        z: p.z * depthScale - plan.depth / 2,
      })),
    );
    const center = {
      x: coordinates.reduce((n, p) => n + p.x, 0) / coordinates.length,
      z: coordinates.reduce((n, p) => n + p.z, 0) / coordinates.length,
    };
    const room = {
      id: prefix + "-" + i,
      name: "识别空间 " + (i + 1),
      spaceId: null,
      x: plan.x + center.x * Math.cos(a) - center.z * Math.sin(a),
      z: plan.z + center.x * Math.sin(a) + center.z * Math.cos(a),
      rotation: plan.rotation,
      height: 2.7,
      color: ["#40586b", "#465e59", "#645950", "#514e68"][i % 4],
      points: coordinates.map((p) => ({
        x: p.x - center.x,
        z: p.z - center.z,
      })),
      openings: [],
    };
    return {...region,room};
  });
}
export function roomsFromDetection(result, plan, prefix = "detected") {
  return reviewCandidates(result,plan,prefix).filter(candidate=>candidate.recommended).map(candidate=>candidate.room);
}
// Model geometry is an explicit draft, never measured truth. Local contours
// refine it only when a unique complete boundary agrees; fragments cannot
// replace one semantic room with several unrelated closed furniture frames.
export function hybridPlan(result, plan, semantic) {
  const reviewed=reviewCandidates(result,plan,'hybrid');
  const byId=new Map(reviewed.map(candidate=>[candidate.id,candidate]));
  const candidates=reviewed.filter(candidate=>candidate.recommended===true&&!candidate.reason&&!(candidate.conflictsWith||[]).some(id=>{
    const other=byId.get(id);
    return !other||other.reason!=='nested-outline'||other.recommended!==false||!containsContour(candidate.points,other.points);
  }));
  const excludedLocal=reviewed.length-candidates.length;
  const rotate=(p,a)=>({x:p.x*Math.cos(a)-p.z*Math.sin(a),z:p.x*Math.sin(a)+p.z*Math.cos(a)});
  const project=room=>room.points.map(p=>{
    const w=rotate(p,(room.rotation||0)*Math.PI/180);
    const q=rotate({x:w.x+room.x-plan.x,z:w.z+room.z-plan.z},-(plan.rotation||0)*Math.PI/180);
    return {x:(q.x/plan.width+.5)*result.width,z:(q.z/plan.depth+.5)*result.height};
  });
  // HomeLayout rounds each room center and local vertex to millimetres.
  // Compare shared model edges in metres so that independent rounding cannot
  // invent a conflict, regardless of image dimensions or plan aspect ratio.
  const metric=points=>points.map(p=>({x:p.x*plan.width/result.width,z:p.z*plan.depth/result.height}));
  const semanticOverlap=(first,second)=>overlapBeyondCanonicalPrecision(metric(first),metric(second));
  const rejectedCandidates=structuredClone(semantic.rejectedCandidates||[]),projected=[];
  for(const room of (semantic.rooms||[]).slice(0,40)){
    try {
      if(!room||typeof room.id!=='string'||!Array.isArray(room.points)||room.points.length<3||room.points.length>32||
          ![room.x,room.z,room.rotation??0,...room.points.flatMap(p=>[p.x,p.z])].every(Number.isFinite))throw Error();
      const points=project(room);
      if(points.some(p=>p.x<-.001||p.z<-.001||p.x>result.width+.001||p.z>result.height+.001)||area(points)<1e-6)throw Error();
      for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
        if(j===i+1||i===0&&j===points.length-1)continue;
        if(intersects(points[i],points[(i+1)%points.length],points[j],points[(j+1)%points.length]))throw Error();
      }
      projected.push({room,points});
    }catch{rejectedCandidates.push({name:room?.name||'待确认空间',reason:'模型轮廓无效或超出底图，需要重新核对'});}
  }
  // Reject all competing semantic regions symmetrically, never let order or a
  // model's self-reported confidence decide which overlapping room is true.
  const conflicts=new Set();
  for(let i=0;i<projected.length;i++)for(let j=i+1;j<projected.length;j++)if(projected[i].room.id===projected[j].room.id||semanticOverlap(projected[i].points,projected[j].points)){conflicts.add(i);conflicts.add(j);}
  const models=projected.filter((item,i)=>{
    if(!conflicts.has(i))return true;
    rejectedCandidates.push({name:item.room.name||'待确认空间',reason:'模型房间互相重叠或重复，未按输入顺序采用，请重新核对'});return false;
  });
  const scores=candidates.map(c=>models.map(m=>contourOverlap(c.points,m.points)));
  const strong=[];
  for(let i=0;i<candidates.length;i++)for(let j=0;j<models.length;j++){
    const score=scores[i][j];
    if(score&&score.iou>=.82&&score.local>=.9&&score.semantic>=.9&&
        boundaryDistance(candidates[i].points,models[j].points)<=Math.max(1.5,Math.hypot(result.width,result.height)*.025))strong.push({i,j,...score});
  }
  const matches=new Map();
  for(const pair of strong)if(strong.filter(p=>p.i===pair.i).length===1&&strong.filter(p=>p.j===pair.j).length===1)matches.set(pair.j,pair);
  const assessment=[],rooms=[],used=new Set();let coverage=0,fragmentCount=0;
  for(const [j,model]of models.entries()){
    const pair=matches.get(j),sourceAssessment=(semantic.assessment||[]).find(a=>a.id===model.room.id);
    // A contour replacement would invalidate wall-indexed door/window data.
    const local=pair&&!model.room.openings?.length?candidates[pair.i]:null;
    const support=scores.filter(row=>row[j]?.local>=.8).length;
    if(support>1)fragmentCount+=support;
    let room={...structuredClone(model.room),spaceId:null};
    if(local){room={...room,x:local.room.x,z:local.room.z,rotation:local.room.rotation,points:structuredClone(local.room.points),openings:[]};used.add(pair.i);coverage+=pair.iou;}
    // Refinement may move a shared edge: keep the model if it would overlap
    // any other semantic room rather than silently changing topology.
    if(local&&models.some((other,k)=>k!==j&&semanticOverlap(project(room),other.points))){room={...structuredClone(model.room),spaceId:null};used.delete(pair.i);coverage-=pair.iou;}
    const refined=used.has(pair?.i),geometrySource=refined?'local-refined':'model';
    assessment.push({id:room.id,kind:sourceAssessment?.kind||'unknown',confidence:null,geometrySource,semanticMatched:Boolean(pair),requiresReview:true,
      localSupportCount:support,note:refined?'模型识别完整空间，本机完整墙线吻合后校正边界；仍需对照原图核对':support>1?'模型完整空间保留；本机检测到多个内部轮廓，未据此拆分房间':'模型推断边界，尚无完整本机墙线佐证；请核对边界、尺寸和遗漏'});
    rooms.push(room);
  }
  let additionalLocal=0;
  for(const [i,candidate]of candidates.entries()){
    if(used.has(i)||models.some(model=>semanticOverlap(candidate.points,model.points))||rooms.some((room,index)=>assessment[index].geometrySource==='model'?semanticOverlap(candidate.points,project(room)):overlapsContours(candidate.points,project(room))))continue;
    if(rooms.length>=40)break;
    const room={...structuredClone(candidate.room),name:'待确认空间 '+(rooms.length+1),spaceId:null};rooms.push(room);additionalLocal++;
    assessment.push({id:room.id,kind:'unknown',confidence:null,geometrySource:'local',semanticMatched:false,requiresReview:true,note:'模型未覆盖的本机完整轮廓，请确认是否为遗漏房间'});
  }
  const refinedCount=assessment.filter(item=>item.geometrySource==='local-refined').length,modelOnlyCount=models.length-refinedCount;
  return {...semantic,rooms,assessment,hybrid:{version:2,localCount:refinedCount+additionalLocal,matchedNames:matches.size,unmatchedSemantic:modelOnlyCount,
    semanticCount:models.length,modelOnlyCount,refinedCount,additionalLocal,fragmentCount,conflictCount:conflicts.size,boundaryAgreement:coverage},
    warnings:['模型理解房间结构，本机墙线辅助校正；模型边界是待核对草稿，全部候选需明确勾选。',...(semantic.warnings||[]),
      ...(modelOnlyCount?['有 '+modelOnlyCount+' 个空间保留模型推断边界，未由本机完整墙线确认。']:[]),
      ...(fragmentCount?['同一语义空间内的多个本机轮廓未直接拆成多个房间。']:[]),
      ...(excludedLocal?['有 '+excludedLocal+' 个内嵌或冲突轮廓未作为房间，请在本机轮廓核对中检查。']:[]),
      ...(conflicts.size?['有 '+conflicts.size+' 个互相重叠的模型候选未采用。']:[])],rejectedCandidates};
}
// The canonical schema rounds both center and vertex by at most .5 mm
// per axis. Two independently normalized rooms can therefore move a shared
// edge by at most 2*sqrt(2) mm. This is not an overlap-area allowance: every
// intersecting part must fit inside that bounded edge-uncertainty tube.
function overlapBeyondCanonicalPrecision(first,second) {
  if(!overlapsContours(first,second))return false;
  const tolerance=2*Math.SQRT2*.001,heights=[...first,...second].map(p=>p.z),edges=[];
  for(const polygon of [first,second])for(const [i,a]of polygon.entries())edges.push([a,polygon[(i+1)%polygon.length]]);
  for(const [i,a]of first.entries())for(const [j,c]of second.entries()){
    const b=first[(i+1)%first.length],d=second[(j+1)%second.length],dx=b.x-a.x,dz=b.z-a.z,ex=d.x-c.x,ez=d.z-c.z,den=dx*ez-dz*ex;
    if(Math.abs(den)<GEOMETRY_EPSILON)continue;
    const t=((c.x-a.x)*ez-(c.z-a.z)*ex)/den,u=((c.x-a.x)*dz-(c.z-a.z)*dx)/den;
    if(t>0&&t<1&&u>0&&u<1)heights.push(a.z+t*dz);
  }
  const intervals=z=>{
    const left=scanIntervals(first,z),right=scanIntervals(second,z),result=[];
    for(let i=0,j=0;i+1<left.length&&j+1<right.length;){
      const lo=Math.max(left[i],right[j]),hi=Math.min(left[i+1],right[j+1]);
      if(hi-lo>GEOMETRY_EPSILON)result.push([lo,hi]);
      if(left[i+1]<right[j+1])i+=2;else j+=2;
    }
    return result;
  };
  const edgeDistance=(p,[a,b])=>{
    const dx=b.x-a.x,dz=b.z-a.z,den=dx*dx+dz*dz,t=den?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/den)):0;
    return Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz);
  };
  heights.sort((a,b)=>a-b);
  for(let i=1;i<heights.length;i++){
    const low=heights[i-1],span=heights[i]-low;if(span<=GEOMETRY_EPSILON)continue;
    const a=intervals(low+span*.25),b=intervals(low+span*.75);
    if(a.length!==b.length)return true; // Numerical ambiguity never licenses overlap.
    for(let j=0;j<a.length;j++){
      // Between all vertex/crossing heights the overlap is a convex trapezoid.
      // A segment's uncertainty capsule is convex: checking its four corners
      // proves the whole overlap part remains within canonical uncertainty.
      const part=[{x:1.5*a[j][0]-.5*b[j][0],z:low},{x:1.5*a[j][1]-.5*b[j][1],z:low},
        {x:1.5*b[j][1]-.5*a[j][1],z:low+span},{x:1.5*b[j][0]-.5*a[j][0],z:low+span}];
      if(!edges.some(edge=>part.every(p=>edgeDistance(p,edge)<=tolerance+GEOMETRY_EPSILON)))return true;
    }
  }
  return false;
}
function boundaryDistance(a,b){
  const directed=(from,to)=>Math.max(...from.map(p=>Math.min(...to.map((q,i)=>{
    const r=to[(i+1)%to.length],dx=r.x-q.x,dz=r.z-q.z,den=dx*dx+dz*dz,t=den?Math.max(0,Math.min(1,((p.x-q.x)*dx+(p.z-q.z)*dz)/den)):0;
    return Math.hypot(p.x-q.x-t*dx,p.z-q.z-t*dz);
  }))));
  return Math.max(directed(a,b),directed(b,a));
}
// Integrate polygon intersection across every vertex/crossing-height band.
// Within a band endpoint order is fixed and interval width is linear, so two
// interior samples integrate it exactly; thin/concave spaces do not disappear
// because a coarse 32x32 sampling grid happened to miss them.
function contourOverlap(a,b){
  if(!overlapsContours(a,b))return null;
  const heights=[...a,...b].map(p=>p.z);
  for(const [i,p]of a.entries())for(const [j,q]of b.entries()){
    const r=a[(i+1)%a.length],s=b[(j+1)%b.length],dx=r.x-p.x,dz=r.z-p.z,ex=s.x-q.x,ez=s.z-q.z,den=dx*ez-dz*ex;
    if(Math.abs(den)<GEOMETRY_EPSILON)continue;
    const t=((q.x-p.x)*ez-(q.z-p.z)*ex)/den,u=((q.x-p.x)*dz-(q.z-p.z)*dx)/den;
    if(t>0&&t<1&&u>0&&u<1)heights.push(p.z+t*dz);
  }
  heights.sort((x,y)=>x-y);let intersection=0;
  const width=z=>{const left=scanIntervals(a,z),right=scanIntervals(b,z);let total=0;for(let i=0,j=0;i+1<left.length&&j+1<right.length;){total+=Math.max(0,Math.min(left[i+1],right[j+1])-Math.max(left[i],right[j]));if(left[i+1]<right[j+1])i+=2;else j+=2;}return total;};
  for(let i=1;i<heights.length;i++){const low=heights[i-1],span=heights[i]-low;if(span>GEOMETRY_EPSILON)intersection+=span*(width(low+span*.25)+width(low+span*.75))/2;}
  const aa=area(a),bb=area(b);return aa>0&&bb>0?{iou:Math.max(0,Math.min(1,intersection/(aa+bb-intersection))),local:Math.min(1,intersection/aa),semantic:Math.min(1,intersection/bb)}:null;
}

export function chooseHybridGeometry(attempts) {
  if(!attempts.some(attempt=>attempt?.hybrid?.semanticCount>0))return attempts.find(attempt=>attempt?.hybrid?.localCount>0)||attempts[0];
  // Local room count is not quality: prefer complete, unambiguous boundary
  // agreement, then fewer conflicting/extra local candidates. Stable ties
  // preserve the first (structural) profile rather than selecting fragments.
  const score=attempt=>{const h=attempt?.hybrid||{};return [h.refinedCount||0,h.boundaryAgreement||0,-(h.conflictCount||0),-(h.additionalLocal||0)];};
  return attempts.reduce((best,next)=>{if(!best)return next;const a=score(best),b=score(next);for(let i=0;i<a.length;i++){if(b[i]>a[i]+1e-7)return next;if(b[i]<a[i]-1e-7)return best;}return best;},null);
}

if (
  typeof WorkerGlobalScope !== "undefined" &&
  globalThis instanceof WorkerGlobalScope
) {
  globalThis.onmessage = (event) => {
    try {
      const input=event.data;
      if(input.semanticProposal){
        const attempts=['structural','light','small'].map(profile=>hybridPlan(detectPlan({...input,profile}),input.plan,input.semanticProposal));
        globalThis.postMessage({result:chooseHybridGeometry(attempts)});
      }else globalThis.postMessage({ result: detectPlan(input) });
    } catch (e) {
      globalThis.postMessage({ error: e.message || "本机识别失败" });
    }
  };
}

// Shared exact polygon measures for local multi-resolution evidence only.
export {contourOverlap,overlapsContours,outline as outlinePlanMask};
