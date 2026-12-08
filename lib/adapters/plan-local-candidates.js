const Layout = require('../../home-layout-model');
const { decodeReviewPng } = require('./plan-review-png');
function sample(image,maxEdge){
  const factor=Math.min(1,maxEdge/Math.max(image.width,image.height));
  const width=Math.round(image.width*factor),height=Math.round(image.height*factor);
  if(factor===1)return {width,height,data:image.rgba};
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const px=Math.max(0,Math.min(image.width-1,(x+.5)*image.width/width-.5));
    const py=Math.max(0,Math.min(image.height-1,(y+.5)*image.height/height-.5));
    const x0=Math.floor(px),y0=Math.floor(py),x1=Math.min(image.width-1,x0+1),y1=Math.min(image.height-1,y0+1),fx=px-x0,fy=py-y0;
    for(let k=0;k<4;k++)data[(y*width+x)*4+k]=Math.round(image.rgba[(y0*image.width+x0)*4+k]*(1-fx)*(1-fy)+image.rgba[(y0*image.width+x1)*4+k]*fx*(1-fy)+image.rgba[(y1*image.width+x0)*4+k]*(1-fx)*fy+image.rgba[(y1*image.width+x1)*4+k]*fx*fy);
  }
  return {width,height,data};
}
// The same pure wall detector supplies image-space evidence, never HA identity.
async function createPlanLocalCandidates(bytes, plan) {
  if(plan&&![plan.width,plan.depth].every(value=>typeof value==='number'&&Number.isFinite(value)&&value>=1&&value<=120))return null;
  const image=decodeReviewPng(bytes);
  if(!image||Math.min(image.width,image.height)<16)return null;
  const {detectPlan,cleanContour}=await import('../../home3d/plan-recognition.mjs');
  const detect=(maxEdge,profile='structural')=>{
    const sampled=sample(image,maxEdge),{width,height}=sampled;
    const result=detectPlan({...sampled,widthMeters:20,profile});
    const metricWidth=plan?.width??20,metricDepth=plan?.depth??20*image.height/image.width,candidates=[];
    for(const room of result.rawRegions||[]){
      if(!room.recommended||room.reason||room.conflictsWith?.length)continue;
      const points=cleanContour(room.points.map(point=>({x:point.x/width*metricWidth,z:point.z/height*metricDepth})));
      const cx=points.reduce((sum,p)=>sum+p.x,0)/points.length,cz=points.reduce((sum,p)=>sum+p.z,0)/points.length;
      try{Layout.validate({...Layout.empty(),rooms:[{id:'candidate',name:'待核对空间',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#40586b',points:points.map(p=>({x:p.x-cx,z:p.z-cz})),openings:[]}]});}
      catch{continue;}
      candidates.push({id:String(candidates.length+1),polygon:points.map(point=>[point.x/metricWidth*1000,point.z/metricDepth*1000])});
    }
    return candidates;
  };
  try{
    const baseline=detect(1280);
    if(baseline.length>40)return null;
    const {mergePlanCandidates,extendPlanCandidates}=await import('../../home3d/plan-multiresolution.mjs');
    const {contourOverlap}=await import('../../home3d/plan-recognition.mjs');
    const points=item=>item.polygon.map(([x,z])=>({x,z}));
    let preferred=baseline;
    const archived=[],merges=[];
    const archive=item=>{
      const childIds=item.replacementIds;
      if(!archived.some(other=>other.childIds.join(',')===childIds.join(',')))archived.push({candidate:item.candidate,childIds,reason:item.reason});
    };
    if(Math.max(image.width,image.height)>1280){
      const higher=detect(1536);
      if(higher.length<=40){
        const merged=mergePlanCandidates(baseline,higher);preferred=merged.candidates;
        merged.alternatives.filter(item=>item.reason==='subdivision-parent').forEach(archive);
      }
    }
    // White door leaves and windows are complementary evidence on colored
    // drawings. They never replace the default local wall detector or shrink a
    // trusted contour; only bounded, deep, noncompeting extensions can prefer them.
    for(const profile of ['door-symbols-2','door-symbols-3','structural-topology']){
      let auxiliary;
      try{auxiliary=detect(profile==='structural-topology'?1280:1536,profile);}catch{continue;}
      if(auxiliary.length>40)continue;
      if(profile==='structural-topology'){
        const {protectedPlanExpansions,validateProtectedExpansion}=await import('../../home3d/plan-protected-expansion.mjs');
        const factor=Math.min(1,1280/Math.max(image.width,image.height));
        const grid={width:Math.round(image.width*factor),height:Math.round(image.height*factor)};
        const protectedResult=protectedPlanExpansions({baseline:preferred,auxiliary,...grid}),safe=[];
        const metricWidth=plan?.width??20,metricDepth=plan?.depth??20*image.height/image.width;
        for(const item of protectedResult.candidates){
          const trace=protectedResult.diagnostics.sources.find(source=>source.id===item.id);
          if(!trace)continue;
          const cleaned=cleanContour(item.polygon.map(([x,z])=>({x:x/1000*metricWidth,z:z/1000*metricDepth})));
          const cx=cleaned.reduce((n,p)=>n+p.x,0)/cleaned.length,cz=cleaned.reduce((n,p)=>n+p.z,0)/cleaned.length;
          try{Layout.validate({...Layout.empty(),rooms:[{id:'candidate',name:'待核对空间',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#40586b',points:cleaned.map(p=>({x:p.x-cx,z:p.z-cz})),openings:[]}]});}catch{continue;}
          const candidate={id:item.id,polygon:cleaned.map(p=>[p.x/metricWidth*1000,p.z/metricDepth*1000])};
          if(validateProtectedExpansion({baseline:preferred,auxiliary,candidate,targetId:trace.targetId,sourceId:trace.sourceId,...grid}).safe)safe.push(candidate);
        }
        auxiliary=[...auxiliary,...safe];
      }
      const extended=extendPlanCandidates(preferred,auxiliary);preferred=extended.candidates;
      for(const item of extended.alternatives){
        if(item.reason==='expansion-original')archive(item);
        if(item.reason==='multi-room-merge'){
          const duplicate=merges.some(other=>other.childIds.join(',')===item.replacementIds.join(',')&&
            (contourOverlap(points(other.candidate),points(item.candidate))?.iou||0)>=.82);
          if(!duplicate)merges.push({candidate:item.candidate,childIds:item.replacementIds,reason:item.reason});
        }
      }
    }
    // Over-budget evidence falls back as a complete set, never truncating the
    // originals or silently discarding a room's alternate interpretation.
    if(preferred.length+merges.length+archived.length>40)return baseline.length?{candidates:baseline,alternatives:[],alternativeGroups:[],conflictGroups:[],width:image.width,height:image.height}:null;
    const candidates=[...preferred],alternatives=[],alternativeGroups=[];
    for(const item of [...archived,...merges]){const id=String(candidates.length+alternatives.length+1);alternatives.push({...item.candidate,id,reason:item.reason});alternativeGroups.push({parentId:id,childIds:item.childIds});}
    const all=[...candidates,...alternatives],conflictGroups=[];
    for(let j=1;j<all.length;j++){
      const childIds=all.slice(0,j).filter(other=>(contourOverlap(points(other),points(all[j]))?.local||0)>1e-9).map(other=>other.id);
      if(childIds.length)conflictGroups.push({parentId:all[j].id,childIds});
    }
    return candidates.length?{candidates,alternativeGroups,alternatives,conflictGroups,width:image.width,height:image.height}:null;
  }catch{return null;}
}
module.exports={createPlanLocalCandidates};
