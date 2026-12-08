const Model = require("../home-layout-model");
const key = (value) =>
  String(value || "")
    .replace(/\s+/g, "")
    .toLowerCase();
function polygons(input) {
  if (!Array.isArray(input) || input.length > 60)
    throw Error("评测空间数量无效");
  return input.map((r, i) => {
    const points = r.polygon;
    if (
      typeof r.name !== "string" ||
      !Array.isArray(points) ||
      points.length < 3 ||
      points.length > 64 ||
      points.some(
        (p) =>
          !Array.isArray(p) ||
          p.length !== 2 ||
          p.some(
            (n) =>
              typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 1000,
          ),
      )
    )
      throw Error("评测轮廓坐标无效");
    return { ...r, id: r.id || "region-" + i, polygon: points };
  });
}
function raster(region, size) {
  const points = region.polygon.map((p) => ({ x: p[0], z: p[1] })),
    mask = new Uint8Array(size * size);
  let area = 0;
  const minX = Math.max(
      0,
      Math.floor((Math.min(...points.map((p) => p.x)) / 1000) * size),
    ),
    maxX = Math.min(
      size - 1,
      Math.ceil((Math.max(...points.map((p) => p.x)) / 1000) * size),
    ),
    minY = Math.max(
      0,
      Math.floor((Math.min(...points.map((p) => p.z)) / 1000) * size),
    ),
    maxY = Math.min(
      size - 1,
      Math.ceil((Math.max(...points.map((p) => p.z)) / 1000) * size),
    );
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++)
      if (
        Model.inside(
          { x: ((x + 0.5) / size) * 1000, z: ((y + 0.5) / size) * 1000 },
          points,
        )
      ) {
        mask[y * size + x] = 1;
        area++;
      }
  return { mask, area };
}
function stableRegionKey(region){
  return key(region.name)+"|"+JSON.stringify(region.polygon)+"|"+region.id;
}
// Rectangular Hungarian assignment, including one dummy column per reference.
// The cardinality bonus exceeds every possible total IoU improvement, so one
// candidate can never stand in for two same-name reference regions.
function matchRegions(refs,preds,compatible,overlaps,stableKey=stableRegionKey){
  const rows=refs.map((_,i)=>i).sort((a,b)=>stableKey(refs[a]).localeCompare(stableKey(refs[b])));
  const columns=preds.map((_,i)=>i).sort((a,b)=>stableKey(preds[a]).localeCompare(stableKey(preds[b])));
  const n=rows.length,m=columns.length+n,bonus=n+1;
  const u=new Float64Array(n+1),v=new Float64Array(m+1),owner=new Int32Array(m+1),way=new Int32Array(m+1);
  const cost=(i,j)=>j>=columns.length?0:compatible[rows[i]][columns[j]]?-(bonus+overlaps[rows[i]][columns[j]].iou):bonus;
  for(let row=1;row<=n;row++){
    owner[0]=row;
    const distance=new Float64Array(m+1).fill(Infinity),used=new Uint8Array(m+1);
    let column=0;
    do{
      used[column]=1;
      const current=owner[column];let delta=Infinity,next=0;
      for(let j=1;j<=m;j++)if(!used[j]){
        const reduced=cost(current-1,j-1)-u[current]-v[j];
        if(reduced<distance[j]){distance[j]=reduced;way[j]=column}
        if(distance[j]<delta){delta=distance[j];next=j}
      }
      for(let j=0;j<=m;j++){
        if(used[j]){u[owner[j]]+=delta;v[j]-=delta}else distance[j]-=delta;
      }
      column=next;
    }while(owner[column]!==0);
    do{const previous=way[column];owner[column]=owner[previous];column=previous}while(column!==0);
  }
  const assignment=new Int32Array(n).fill(-1);
  for(let j=1;j<=columns.length;j++)if(owner[j]){
    const ref=rows[owner[j]-1],pred=columns[j-1];
    if(compatible[ref][pred])assignment[ref]=pred;
  }
  return assignment;
}
function evaluateHomePlan(
  reference,
  predictions,
  { size = 512, minIoU = 0.6, meanIoU = 0.8 } = {},
) {
  if (!Number.isInteger(size) || size < 32 || size > 1024)
    throw Error("评测精度无效");
  if (typeof minIoU !== "number" || !Number.isFinite(minIoU) || minIoU <= 0 || minIoU > 1 ||
      typeof meanIoU !== "number" || !Number.isFinite(meanIoU) || meanIoU < 0 || meanIoU > 1)
    throw Error("评测阈值无效");
  const refs = polygons(reference.regions),
    preds = polygons(predictions),
    a = refs.map((r) => raster(r, size)),
    b = preds.map((r) => raster(r, size));
  const overlaps = a.map((left) =>
    b.map((right) => {
      let intersection = 0;
      for (let i = 0; i < left.mask.length; i++)
        if (left.mask[i] && right.mask[i]) intersection++;
      const union = left.area + right.area - intersection;
      return {
        iou: union ? intersection / union : 0,
        referenceCoverage: left.area ? intersection / left.area : 0,
        predictionPurity: right.area ? intersection / right.area : 0,
      };
    }),
  );
  const compatible=refs.map(r=>{
    const aliases=new Set([r.name,...(r.aliases||[])].map(key));
    return preds.map(p=>aliases.has(key(p.name)));
  });
  const assignment=matchRegions(refs,preds,compatible,overlaps),used=new Set([...assignment].filter(j=>j>=0)),duplicateOwners=new Int32Array(refs.length);
  for(let j=0;j<preds.length;j++)if(!used.has(j)){
    const choices=refs.map((_,i)=>i).filter(i=>compatible[i][j]).sort((a,b)=>overlaps[b][j].iou-overlaps[a][j].iou||stableRegionKey(refs[a]).localeCompare(stableRegionKey(refs[b])));
    if(choices.length)duplicateOwners[choices[0]]++;
  }
  const details = refs.map((r, i) => {
    const j=assignment[i],best=j>=0?{p:preds[j],...overlaps[i][j]}:null;
    const fragments = preds
      .filter(
        (p, j) =>
          overlaps[i][j].referenceCoverage > 0.15 &&
          overlaps[i][j].predictionPurity > 0.5,
      )
      .map((p) => p.name);
    return {
      name: r.name,
      referenceId:r.id,
      predictionId:best?.p.id||null,
      printedArea: r.printedArea ?? null,
      found: j >= 0,
      duplicates: duplicateOwners[i],
      iou: best?.iou || 0,
      predictedName: best?.p.name || null,
      referenceCoverage: best?.referenceCoverage || 0,
      fragments: fragments.length > 1 ? fragments : [],
    };
  });
  const known = new Set(
      refs.flatMap((r) => [r.name, ...(r.aliases || [])]).map(key),
    ),
    unexpected = preds
      .filter((p) => !known.has(key(p.name)))
      .map((p) => p.name);
  const merged = preds
    .map((p, j) => ({
      name: p.name,
      regions: refs
        .filter((r, i) => overlaps[i][j].referenceCoverage > 0.5)
        .map((r) => r.name),
    }))
    .filter((r) => r.regions.length > 1);
  const found = details.filter((d) => d.found).length,
    average = details.length
      ? details.reduce((n, d) => n + d.iou, 0) / details.length
      : 0,
    missing = details.filter((d) => !d.found).map((d) => d.name),
    duplicateCount = details.reduce((n, d) => n + d.duplicates, 0),
    fragmented = details
      .filter((d) => d.fragments.length)
      .map((d) => ({ name: d.name, parts: d.fragments }));
  const printedAreaSum = refs.reduce((n, r) => n + (r.printedArea || 0), 0),
    areaConsistent = Number.isFinite(reference.printedTotalArea)
      ? Math.abs(printedAreaSum - reference.printedTotalArea) < 0.11
      : null;
  // Geometry is audited independently of naming. Reuse the same bounded
  // cardinality-first assignment with only above-threshold IoU edges eligible.
  const geometryKey = region => JSON.stringify(region.polygon) + "|" + region.id;
  const geometricAssignment = matchRegions(refs, preds,
    overlaps.map(row => row.map(pair => pair.iou >= minIoU)), overlaps, geometryKey);
  const uncertain = new Set(Array.isArray(reference.uncertain) ? reference.uncertain : []);
  const geometryPairs = [...geometricAssignment].flatMap((j, i) => j < 0 ? [] : [{
    referenceId: refs[i].id, predictionId: preds[j].id,
    referenceIndex: i, predictionIndex: j,
    iou: overlaps[i][j].iou, uncertain: uncertain.has(refs[i].id),
  }]);
  const geometricPredictions = new Set([...geometricAssignment].filter(j => j >= 0));
  const tp = geometryPairs.length, fp = preds.length - tp, fn = refs.length - tp;
  const geometryMetrics = {
    minIoU, tp, fp, fn,
    precision: preds.length ? tp / preds.length : null,
    recall: refs.length ? tp / refs.length : null,
    f1: 2 * tp + fp + fn ? 2 * tp / (2 * tp + fp + fn) : null,
    pairs: geometryPairs,
    unmatchedReferenceIds: refs.filter((_, i) => geometricAssignment[i] < 0).map(r => r.id),
    unmatchedPredictionIds: preds.filter((_, j) => !geometricPredictions.has(j)).map(p => p.id),
    unmatchedReferenceIndices: refs.flatMap((_, i) => geometricAssignment[i] < 0 ? [i] : []),
    unmatchedPredictionIndices: preds.flatMap((_, j) => !geometricPredictions.has(j) ? [j] : []),
    uncertainReferenceIds: refs.filter(r => uncertain.has(r.id)).map(r => r.id),
  };
  return {
    version: 1,
    referenceCount: refs.length,
    predictedCount: preds.length,
    matchedNames: found,
    nameRecall: refs.length ? found / refs.length : 0,
    missing,
    unexpected,
    duplicateCount,
    meanIoU: average,
    minimumIoU: details.length ? Math.min(...details.map((d) => d.iou)) : 0,
    geometryPassed: details.filter((d) => d.iou >= minIoU).length,
    geometryMetrics,
    fragmented,
    merged,
    details,
    printedAreaSum: Math.round(printedAreaSum * 100) / 100,
    areaConsistent,
    passed:
      found === refs.length &&
      !unexpected.length &&
      !duplicateCount &&
      average >= meanIoU &&
      details.every((d) => d.iou >= minIoU) &&
      !fragmented.length &&
      !merged.length,
    thresholds: { minimumIoU: minIoU, meanIoU },
    note: "人工轮廓为近似参考，IoU 是固定栅格上的近似值；模型自评不作为准确率，单张图结果不能代表其他户型。",
  };
}
function normalizeLayoutRooms(rooms, plan) {
  return rooms.map((r) => ({
    id: r.id,
    name: r.name,
    polygon: r.points.map((p) => {
      const w = Model.localToWorld(r, p),
        local = Model.worldToLocal(
          { x: plan.x, z: plan.z, rotation: plan.rotation },
          w,
        );
      return [
        (local.x / plan.width + 0.5) * 1000,
        (local.z / plan.depth + 0.5) * 1000,
      ];
    }),
  }));
}
module.exports = { evaluateHomePlan, normalizeLayoutRooms };
