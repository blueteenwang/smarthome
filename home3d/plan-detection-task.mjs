/** One cancellable local image-to-worker task. Importing this module performs no IO. */
export function createPlanDetectionTask(deps={}) {
 const fetchImage=deps.fetch??globalThis.fetch,decode=deps.createImageBitmap??globalThis.createImageBitmap;
 const canvasFactory=deps.createCanvas??(()=>document.createElement('canvas'));
 const workerFactory=deps.createWorker??(()=>new Worker('/home3d/plan-recognition.mjs',{type:'module'}));
 const later=deps.setTimeout??globalThis.setTimeout,clear=deps.clearTimeout??globalThis.clearTimeout;
 const Controller=deps.AbortController??globalThis.AbortController;
 let current=null,generation=0;
 const aborted=()=>new DOMException('本机识别已取消','AbortError');
 function cancel(){generation++;if(current)current.finish(aborted());}
 function run({plan,profile='structural',semanticProposal}){
  cancel();const id=generation,controller=new Controller();let worker=null,timer=null,bitmap=null,settled=false;
  let resolveTask,rejectTask;const result=new Promise((resolve,reject)=>{resolveTask=resolve;rejectTask=reject;});
  const job={finish(error,value){if(settled)return;settled=true;controller.abort();if(timer!==null)clear(timer);if(worker){worker.onmessage=null;worker.onerror=null;worker.terminate();worker=null;}if(bitmap){bitmap.close();bitmap=null;}if(current===job)current=null;error?rejectTask(error):resolveTask(value);}};
  current=job;const valid=()=>!settled&&current===job&&generation===id;
  (async()=>{try{
   const response=await fetchImage('/api/home3d/image/'+encodeURIComponent(plan.imageId),{signal:controller.signal});if(!valid())return;if(!response.ok)throw Error('无法读取已导入的底图，请重新导入');
   const blob=await response.blob();if(!valid())return;
   const decoded=await decode(blob);if(!valid()){decoded.close();return;}bitmap=decoded;
   const ratio=Math.min(1,1280/Math.max(bitmap.width,bitmap.height)),canvas=canvasFactory();canvas.width=Math.round(bitmap.width*ratio);canvas.height=Math.round(bitmap.height*ratio);
   const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);const image=ctx.getImageData(0,0,canvas.width,canvas.height);bitmap.close();bitmap=null;
   if(!valid())return;worker=workerFactory();timer=later(()=>job.finish(Error('识别超时，请裁剪为清晰户型图后重试，或手动描绘')),30000);
   worker.onmessage=event=>{if(valid())job.finish(event.data.error?Error(event.data.error):null,event.data.result);};worker.onerror=()=>{if(valid())job.finish(Error('本机识别不可用，请重试或手动描绘'));};
   worker.postMessage({data:image.data,width:image.width,height:image.height,widthMeters:plan.width,profile,...(semanticProposal?{semanticProposal,plan}:{})},[image.data.buffer]);
  }catch(error){if(valid())job.finish(error);}})();return result;
 }
 return {run,cancel,get active(){return Boolean(current)}};
}
