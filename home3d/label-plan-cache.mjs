// One screen-space arrangement per workspace. Projection remains live; only an
// exactly unchanged layout problem may reuse its prior deterministic solution.
const fields=['id','node','x','y','width','height','visible','type','selected','busy'];
const statuses=['attention','running','lightOn','unknown','offline','needsSync','stale'];
const edges=['left','top','right','bottom','width','height'];
const valuesEqual=(a,b,keys)=>keys.every(key=>a?.[key]===b?.[key]);
const snapshot=(row,keys)=>Object.fromEntries(keys.map(key=>[key,row?.[key]]));
export class LabelPlanCache {
  get({rooms,pins,blockedRects,width,height,overview,edit,showAll,selectedId},build) {
    const flags=[width,height,overview,edit,showAll,selectedId],prior=this.prior;
    const sameRows=(rows,saved)=>rows.length===saved.length&&rows.every((row,i)=>valuesEqual(row,saved[i],fields)&&valuesEqual(row.summary,saved[i].summary,statuses));
    if(prior&&flags.every((value,i)=>value===prior.flags[i])&&sameRows(rooms,prior.rooms)&&sameRows(pins,prior.pins)&&blockedRects.length===prior.blockedRects.length&&blockedRects.every((rect,i)=>valuesEqual(rect,prior.blockedRects[i],edges)))return prior.result;
    const result=build();
    const saveRows=rows=>rows.map(row=>({...snapshot(row,fields),summary:snapshot(row.summary,statuses)}));
    this.prior={flags,rooms:saveRows(rooms),pins:saveRows(pins),blockedRects:blockedRects.map(rect=>snapshot(rect,edges)),result};
    return result;
  }
  clear(){this.prior=null;}
}
