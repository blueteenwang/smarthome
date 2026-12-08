// Wholly generated room chart. No photographs, credentials or household data.
function syntheticRoomPng(lit,phase){
 const zlib=require('zlib'),width=960,height=540,raw=Buffer.alloc((width*3+1)*height);
 const crc=b=>{let c=0xffffffff;for(const n of b){c^=n;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0;};
 const chunk=(kind,bytes)=>{const type=Buffer.from(kind),out=Buffer.alloc(bytes.length+12);out.writeUInt32BE(bytes.length);type.copy(out,4);bytes.copy(out,8);out.writeUInt32BE(crc(Buffer.concat([type,bytes])),bytes.length+8);return out;};
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){let color=y<340?[130+(x%40<2?12:0),155,160]:[125+(Math.floor(x/48)+Math.floor(y/32))%2*18,106,86];
 if(x>80&&x<360&&y>365&&y<485)color=[55,97+(y%17),105];
 if(x>660&&x<920&&y>75&&y<290)color=[70+(y%28),107+(x%23),131];
 const lamp=Math.hypot(x-269,y-162);if(lamp<45)color=lit?[244,211,133]:[87,92,96];
 const dx=x-691,dy=y-270,r=Math.hypot(dx,dy),a=Math.atan2(dy,dx)+phase*Math.PI/4;if(r<65)color=Math.sin(a*3)>.1?[73,91,108]:[179,190,184];
 const at=y*(width*3+1)+1+x*3;color.forEach((v,i)=>raw[at+i]=v);}
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

function transformPng(input,{dx=0,dy=0,angle=0,zoom=1,mirror=false,black=false}={}){
 const zlib=require('node:zlib'),width=input.readUInt32BE(16),height=input.readUInt32BE(20),stride=width*3+1;
 let offset=8,data=[];while(offset<input.length){const n=input.readUInt32BE(offset);if(input.toString('ascii',offset+4,offset+8)==='IDAT')data.push(input.subarray(offset+8,offset+8+n));offset+=n+12;}
 const source=zlib.inflateSync(Buffer.concat(data)),raw=Buffer.alloc(stride*height),cos=Math.cos(angle*Math.PI/180),sin=Math.sin(angle*Math.PI/180);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const xx=(x-width/2-dx)/zoom,yy=(y-height/2-dy)/zoom;
  let sx=Math.round(xx*cos+yy*sin+width/2),sy=Math.round(-xx*sin+yy*cos+height/2);if(mirror)sx=width-1-sx;
  if(black||sx<0||sy<0||sx>=width||sy>=height)continue;
  const from=sy*stride+1+sx*3,to=y*stride+1+x*3;source.copy(raw,to,from,from+3);
 }
 const crc=b=>{let c=0xffffffff;for(const n of b){c^=n;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0;};
 const chunk=(kind,bytes)=>{const type=Buffer.from(kind),out=Buffer.alloc(bytes.length+12);out.writeUInt32BE(bytes.length);type.copy(out,4);bytes.copy(out,8);out.writeUInt32BE(crc(Buffer.concat([type,bytes])),bytes.length+8);return out;};
 return Buffer.concat([input.subarray(0,33),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
module.exports={syntheticRoomPng,transformPng};
