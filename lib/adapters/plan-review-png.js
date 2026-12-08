const zlib = require('node:zlib');
const SIGNATURE = Buffer.from([137,80,78,71,13,10,26,10]);
const MAX_SIDE = 2048, MAX_PIXELS = MAX_SIDE * MAX_SIDE, MAX_FILE = 8 * 1024 * 1024;
const table = Uint32Array.from({length:256}, (_,n) => {
  let value=n;for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^(value>>>1):value>>>1;
  return value>>>0;
});
function crc(bytes) {
  let value=0xffffffff;for(const byte of bytes)value=table[(value^byte)&255]^(value>>>8);
  return (value^0xffffffff)>>>0;
}
function chunk(kind,data) {
  const name=Buffer.from(kind),result=Buffer.alloc(12+data.length);
  result.writeUInt32BE(data.length,0);name.copy(result,4);data.copy(result,8);
  result.writeUInt32BE(crc(result.subarray(4,8+data.length)),8+data.length);return result;
}
function paeth(a,b,c) {
  const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
  return pa<=pb&&pa<=pc?a:pb<=pc?b:c;
}
/** Decode only bounded, noninterlaced 8-bit PNG inputs produced by browser canvas.
 * Metadata is deliberately not returned to the encoder. Unsupported input is null. */
function decodeReviewPng(bytes) {
  try {
    if(!Buffer.isBuffer(bytes)||bytes.length<45||bytes.length>MAX_FILE||!bytes.subarray(0,8).equals(SIGNATURE))return null;
    let width,height,type,channels,palette,alpha,ended=false,offset=8,idatBytes=0;
    const compressed=[];let count=0;
    while(offset<bytes.length){
      if(++count>4096||offset+12>bytes.length)return null;
      const length=bytes.readUInt32BE(offset),end=offset+12+length;
      if(end>bytes.length)return null;
      const kind=bytes.toString('ascii',offset+4,offset+8),data=bytes.subarray(offset+8,offset+8+length);
      if(!/^[A-Za-z]{4}$/.test(kind)||bytes.readUInt32BE(offset+8+length)!==crc(bytes.subarray(offset+4,offset+8+length)))return null;
      if(kind==='IHDR'){
        if(offset!==8||length!==13||width!==undefined)return null;
        width=data.readUInt32BE(0);height=data.readUInt32BE(4);type=data[9];channels={0:1,2:3,3:1,4:2,6:4}[type];
        if(!width||!height||width>MAX_SIDE||height>MAX_SIDE||width*height>MAX_PIXELS||data[8]!==8||!channels||data[10]||data[11]||data[12])return null;
      }else if(width===undefined)return null;
      else if(kind==='PLTE'){
        if(palette||!length||length>768||length%3||idatBytes)return null;palette=Buffer.from(data);
      }else if(kind==='tRNS'){
        if(alpha||idatBytes)return null;
        if(type===3){if(!palette||length>palette.length/3)return null;alpha=Buffer.from(data);}
        else if(type===0&&length===2)alpha=Buffer.from(data);
        else if(type===2&&length===6)alpha=Buffer.from(data);
        else return null;
      }else if(kind==='IDAT'){
        idatBytes+=length;if(idatBytes>MAX_FILE)return null;compressed.push(data);
      }else if(kind==='IEND'){
        if(length||!compressed.length||end!==bytes.length)return null;ended=true;break;
      }else if(kind[0]===kind[0].toUpperCase())return null;
      offset=end;
    }
    if(!ended||!compressed.length||type===3&&!palette)return null;
    const stride=width*channels,expected=height*(stride+1);
    const raw=zlib.inflateSync(Buffer.concat(compressed),{maxOutputLength:expected});
    if(raw.length!==expected)return null;
    const pixels=Buffer.alloc(width*height*channels);
    for(let y=0;y<height;y++){
      const filter=raw[y*(stride+1)];if(filter>4)return null;
      for(let x=0;x<stride;x++){
        const a=x>=channels?pixels[y*stride+x-channels]:0,b=y?pixels[(y-1)*stride+x]:0,c=y&&x>=channels?pixels[(y-1)*stride+x-channels]:0;
        const prediction=filter===0?0:filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):paeth(a,b,c);
        pixels[y*stride+x]=(raw[y*(stride+1)+1+x]+prediction)&255;
      }
    }
    const rgba=Buffer.alloc(width*height*4);
    for(let i=0;i<width*height;i++){
      const source=i*channels,target=i*4;
      if(type===3){const index=pixels[source];if(index*3+2>=palette.length)return null;palette.copy(rgba,target,index*3,index*3+3);rgba[target+3]=alpha&&index<alpha.length?alpha[index]:255;}
      else if(type===0||type===4){const value=pixels[source];rgba.fill(value,target,target+3);rgba[target+3]=type===4?pixels[source+1]:alpha&&value===alpha.readUInt16BE(0)?0:255;}
      else {pixels.copy(rgba,target,source,source+3);rgba[target+3]=type===6?pixels[source+3]:alpha&&pixels[source]===alpha.readUInt16BE(0)&&pixels[source+1]===alpha.readUInt16BE(2)&&pixels[source+2]===alpha.readUInt16BE(4)?0:255;}
    }
    return {width,height,rgba};
  } catch {return null;}
}
function encodeReviewPng({width,height,rgba}) {
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>MAX_SIDE||height>MAX_SIDE||
      !Buffer.isBuffer(rgba)||rgba.length!==width*height*4)throw Error('图纸像素无效');
  const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
  const stride=width*4,scanlines=Buffer.alloc(height*(stride+1));
  for(let y=0;y<height;y++)rgba.copy(scanlines,y*(stride+1)+1,y*stride,(y+1)*stride);
  return Buffer.concat([SIGNATURE,chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(scanlines)),chunk('IEND',Buffer.alloc(0))]);
}
module.exports={decodeReviewPng,encodeReviewPng};
