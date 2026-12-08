// Synthetic raster evidence only; no household images or semantic room labels.
export const boundaryColors=Object.freeze({blue:[45,135,220],red:[215,70,80],green:[45,170,105],gold:[210,155,45]});
export function boundaryDrawing({factor=1,topColor=null,topGap=0,dashed=false,neutral=90}={}){
 const width=400*factor,height=300*factor,data=new Uint8ClampedArray(width*height*4).fill(255);
 const rect=(x,z,r,b,color=[neutral,neutral,neutral],alpha=255)=>{
  for(let y=Math.round(z*factor);y<Math.round(b*factor);y++)for(let xx=Math.round(x*factor);xx<Math.round(r*factor);xx++)data.set([...color,alpha],(y*width+xx)*4);
 };
 const frame=(x,z,r,b,color=[neutral,neutral,neutral],thickness=4)=>{
  rect(x,z,r,z+thickness,color);rect(x,b-thickness,r,b,color);rect(x,z,x+thickness,b,color);rect(r-thickness,z,r,b,color);
 };
 frame(40,40,360,260);
 if(topGap){
  const start=200-topGap/2,end=200+topGap/2;rect(start,40,end,44,[255,255,255]);
  if(topColor){if(dashed){for(let x=start;x<end;x+=24)rect(x,40,Math.min(x+12,end),44,topColor);}else rect(start,40,end,44,topColor);}
 }
 return{data,width,height,widthMeters:width/(20*factor),profile:'structural',rect,frame};
}
