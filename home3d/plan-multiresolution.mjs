import {contourOverlap,overlapsContours} from './plan-recognition.mjs';
const EPSILON=1e-7;
const points=candidate=>candidate.polygon.map(([x,z])=>({x,z}));
function copyCandidates(input){
 if(!Array.isArray(input)||input.length>40)throw Error('候选轮廓数量无效');
 return input.map((candidate,index)=>{
  const polygon=candidate?.polygon;
  if(!Array.isArray(polygon)||polygon.length<3||polygon.length>32||polygon.some(point=>!Array.isArray(point)||point.length!==2||point.some(value=>!Number.isFinite(value)||value<0||value>1000)))throw Error('候选轮廓坐标无效');
  return {id:String(candidate.id??index+1),polygon:polygon.map(point=>[...point])};
 });
}
// Fuse independent raster evidence before visual naming. Geometry agreement is
// never confirmation that a contour is a real room; all output still needs the
// model's numbered-contour review. Calibration and household state are absent.
export function mergePlanCandidates(baselineInput,higherInput){
 const baseline=copyCandidates(baselineInput),higher=copyCandidates(higherInput),basePoints=baseline.map(points),highPoints=higher.map(points);
 const scores=higher.map(p=>basePoints.map(base=>contourOverlap(points(p),base)));
 const duplicates=new Set(),used=new Set(),output=[],alternatives=[],sources=[];
 const diagnostics={baselineCount:baseline.length,higherCount:higher.length,duplicateCount:0,replacementCount:0,replacedBaselineCount:0,supplementedCount:0,sources};
 for(let i=0;i<higher.length;i++)if(scores[i].some(score=>score&&score.iou>=.82&&score.local>=.9&&score.semantic>=.9))duplicates.add(i);
 diagnostics.duplicateCount=duplicates.size;
 const alternative=(candidate,source,reason,conflictsWith=[],replacementIds=[])=>alternatives.push({candidate:{...structuredClone(candidate),id:'alternative-'+(alternatives.length+1)},source,sourceId:candidate.id,reason,conflictsWith,replacementIds});
 const append=(candidate,source,sourceIndex,replaces=null)=>{
  const id=String(output.length+1);output.push({id,polygon:candidate.polygon.map(point=>[...point])});sources.push({id,source,sourceId:candidate.id,sourceIndex,...(replaces===null?{}:{replaces})});
 };
 for(let j=0;j<baseline.length;j++){
  const peers=higher.map((_,i)=>i).filter(i=>!duplicates.has(i)&&!used.has(i)&&scores[i][j]?.local>=.9);
  const independent=peers.every((i,k)=>peers.slice(k+1).every(other=>!overlapsContours(highPoints[i],highPoints[other])));
  const contained=peers.every(i=>basePoints.every((base,other)=>other===j||!overlapsContours(highPoints[i],base)));
  // Pairwise disjoint intersections make the sum an exact union coverage.
  // Sparse furniture fragments cannot replace a room merely by adding count.
  const coverage=peers.reduce((sum,i)=>sum+scores[i][j].semantic,0);
  const budget=output.length+peers.length+(baseline.length-j-1)<=40;
  if(peers.length>=2&&independent&&contained&&coverage>=.85-EPSILON&&budget){
   const start=output.length;
   for(const i of peers){append(higher[i],'higher',i,baseline[j].id);used.add(i);}
   const replacementIds=output.slice(start).map(candidate=>candidate.id);
   alternative(baseline[j],'baseline','subdivision-parent',replacementIds,replacementIds);
   diagnostics.replacementCount+=peers.length;diagnostics.replacedBaselineCount++;
  }else append(baseline[j],'baseline',j);
 }
 for(let i=0;i<higher.length;i++){
  if(used.has(i)||duplicates.has(i))continue;
  const conflicts=output.filter(candidate=>overlapsContours(highPoints[i],points(candidate)));
  if(conflicts.length||output.length>=40){alternative(higher[i],'higher',conflicts.length?'geometry-conflict':'candidate-budget',conflicts.map(candidate=>candidate.id));continue;}
  append(higher[i],'higher',i);diagnostics.supplementedCount++;
 }
 return {candidates:output,alternatives,diagnostics};
}

function boundaryDepth(outline,baseline){
 const distance=(p,a,b)=>{const dx=b.x-a.x,dz=b.z-a.z,den=dx*dx+dz*dz,t=den?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/den)):0;return Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz);};
 const inside=p=>{let found=false;for(let i=0,j=baseline.length-1;i<baseline.length;j=i++){const a=baseline[i],b=baseline[j];if((a.z>p.z)!==(b.z>p.z)&&p.x<(b.x-a.x)*(p.z-a.z)/(b.z-a.z)+a.x)found=!found;}return found;};
 return Math.max(0,...outline.filter(p=>!inside(p)).map(p=>Math.min(...baseline.map((a,i)=>distance(p,a,baseline[(i+1)%baseline.length])))));
}
function minimumSpan(polygon){
 return Math.min(...polygon.map((a,i)=>{const b=polygon[(i+1)%polygon.length],length=Math.hypot(b.x-a.x,b.z-a.z);if(length<=EPSILON)return Infinity;const values=polygon.map(p=>(p.x*(a.z-b.z)+p.z*(b.x-a.x))/length);return Math.max(...values)-Math.min(...values);}));
}
// A complementary raster profile can preserve a concave arm that broad
// doorway closing removed. Prefer only a unique, bounded, non-shrinking
// expansion; retain the original as a mutually exclusive visual-review option.
export function extendPlanCandidates(baselineInput,auxiliaryInput){
 const baseline=copyCandidates(baselineInput),auxiliary=copyCandidates(auxiliaryInput),basePoints=baseline.map(points),auxPoints=auxiliary.map(points);
 const scores=auxPoints.map(aux=>basePoints.map(base=>contourOverlap(aux,base)));
 const plausible=baseline.map((_,j)=>auxiliary.map((_,i)=>i).filter(i=>{
  const score=scores[i][j],ratio=score?score.semantic/score.local:0;
  return score?.semantic>=.92&&ratio>=1.04-EPSILON&&ratio<=1.6+EPSILON;
 }));
 const proposals=plausible.map((peers,j)=>peers.filter(i=>boundaryDepth(auxPoints[i],basePoints[j])>=minimumSpan(basePoints[j])*.1&&basePoints.every((base,k)=>k===j||!overlapsContours(auxPoints[i],base))));
 const unique=proposals.map((peers,j)=>peers.length===1?{j,i:peers[0]}:null).filter(Boolean),conflicting=new Set();
 // Two individually plausible extensions can compete for the same open gap.
 // Reject both automatic preferences rather than letting input order decide.
 for(let a=0;a<unique.length;a++)for(let b=a+1;b<unique.length;b++)if(overlapsContours(auxPoints[unique[a].i],auxPoints[unique[b].i])){conflicting.add(unique[a].j);conflicting.add(unique[b].j);}
 const candidates=[],alternatives=[],sources=[],used=new Set(),diagnostics={baselineCount:baseline.length,auxiliaryCount:auxiliary.length,expandedCount:0,ambiguousCount:0,mergeAlternativeCount:0,duplicateMergeCount:0,shallowAlternativeCount:0,sources};
 const alternative=(candidate,source,reason,conflictsWith,replacementIds=[])=>{const item={candidate:{...structuredClone(candidate),id:'alternative-'+(alternatives.length+1)},source,sourceId:candidate.id,reason,conflictsWith,replacementIds,additionalSources:[]};alternatives.push(item);return item;};
 for(let j=0;j<baseline.length;j++){
  const id=baseline[j].id,proposal=unique.find(item=>item.j===j);
  if(proposal&&!conflicting.has(j)){
   const aux=auxiliary[proposal.i];candidates.push({id,polygon:aux.polygon.map(point=>[...point])});used.add(proposal.i);diagnostics.expandedCount++;
   sources.push({id,source:'auxiliary',sourceId:aux.id,sourceIndex:proposal.i,replaces:baseline[j].id});alternative(baseline[j],'baseline','expansion-original',[id],[id]);
  }else{
   candidates.push({id,polygon:baseline[j].polygon.map(point=>[...point])});sources.push({id,source:'baseline',sourceId:baseline[j].id,sourceIndex:j});
   if(proposals[j].length>1||conflicting.has(j))diagnostics.ambiguousCount++;
  }
 }
 for(let i=0;i<auxiliary.length;i++){
  if(used.has(i))continue;
  const covered=scores[i].map((score,j)=>score?.semantic>=.92?j:-1).filter(j=>j>=0),crossed=basePoints.map((base,j)=>overlapsContours(auxPoints[i],base)?j:-1).filter(j=>j>=0);
  const mergeRatio=1/covered.reduce((sum,j)=>sum+scores[i][j].local/scores[i][j].semantic,0);
  if(covered.length>=2&&mergeRatio<=1.6+EPSILON){
   const coveredIds=covered.map(j=>baseline[j].id),crossedIds=crossed.map(j=>baseline[j].id);
   const duplicate=alternatives.find(item=>item.reason==='multi-room-merge'&&JSON.stringify(item.replacementIds)===JSON.stringify(coveredIds)&&(()=>{const score=contourOverlap(points(item.candidate),auxPoints[i]);return score?.iou>=.82&&score.local>=.9&&score.semantic>=.9;})());
   if(duplicate){duplicate.additionalSources.push({source:'auxiliary',sourceId:auxiliary[i].id,sourceIndex:i});diagnostics.duplicateMergeCount++;continue;}
   alternative(auxiliary[i],'auxiliary','multi-room-merge',crossedIds,coveredIds);diagnostics.mergeAlternativeCount++;
  }else{
   const matches=plausible.map((peers,j)=>peers.includes(i)?j:-1).filter(j=>j>=0);
   if(!matches.length)continue;
   const shallow=matches.every(j=>boundaryDepth(auxPoints[i],basePoints[j])<minimumSpan(basePoints[j])*.1);
   alternative(auxiliary[i],'auxiliary',shallow?'shallow-expansion':'expansion-conflict',crossed.map(j=>baseline[j].id),matches.map(j=>baseline[j].id));
   if(shallow)diagnostics.shallowAlternativeCount++;
  }
 }
 return {candidates,alternatives,diagnostics};
}
