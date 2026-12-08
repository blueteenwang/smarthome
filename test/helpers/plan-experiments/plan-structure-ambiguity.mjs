// Synthetic evidence probes only; no production segmentation or repair policy.
export function structureAmbiguityFixture({partition=false,duplicate=false}={}){
 const width=400,height=240,data=new Uint8ClampedArray(width*height*4);data.fill(255);
 const fill=(x,y,w,h,color)=>{for(let z=y;z<y+h;z++)for(let a=x;a<x+w;a++)data.set([...color,255],(z*width+a)*4)};
 const box=(x,y,w,h,t=4)=>{fill(x,y,w,t,[90,90,90]);fill(x,y+h-t,w,t,[90,90,90]);fill(x,y,t,h,[90,90,90]);fill(x+w-t,y,t,h,[90,90,90]);};
 if(duplicate){box(20,40,150,160);box(230,40,150,160);}else{box(40,30,320,180,6);fill(46,36,154,168,[240,230,180]);fill(200,36,154,168,[200,220,240]);if(partition)fill(197,30,6,180,[90,90,90]);}
 return{data,width,height,widthMeters:16,profile:'structural'};
}
