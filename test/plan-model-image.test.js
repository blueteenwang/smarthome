const test=require('node:test'),assert=require('node:assert/strict');
const {sanitizePlanModelImage:sanitize}=require('../lib/adapters/plan-model-image');
const {encodeReviewPng:encode,decodeReviewPng:decode}=require('../lib/adapters/plan-review-png');
function chunk(type,data){const name=Buffer.from(type),out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);name.copy(out,4);data.copy(out,8);let crc=0xffffffff;for(const byte of Buffer.concat([name,data])){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;}out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);return out;}
test('model PNG re-encoding strips metadata and composites visible pixels without mutating original bytes',()=>{
 const rgba=Buffer.alloc(130*91*4);for(let i=0;i<rgba.length;i++)rgba[i]=i%256;
 const plain=encode({width:130,height:91,rgba}),privateText='synthetic-private-household-context',source=Buffer.concat([plain.subarray(0,33),chunk('tEXt',Buffer.from('Comment\0'+privateText)),chunk('eXIf',Buffer.from(privateText)),plain.subarray(33)]),before=Buffer.from(source);
 const clean=sanitize(source);assert.equal(clean.width,130);assert.equal(clean.height,91);const expected=Buffer.from(rgba);for(let offset=0;offset<expected.length;offset+=4){const alpha=rgba[offset+3]/255;for(let channel=0;channel<3;channel++)expected[offset+channel]=Math.round(rgba[offset+channel]*alpha+255*(1-alpha));expected[offset+3]=255;}assert.deepEqual(decode(clean.bytes).rgba,expected);assert.deepEqual(source,before);assert.equal(clean.bytes.includes(Buffer.from(privateText)),false);
 const types=[];for(let offset=8;offset<clean.bytes.length;){types.push(clean.bytes.toString('ascii',offset+4,offset+8));offset+=clean.bytes.readUInt32BE(offset)+12;}assert.deepEqual(types,['IHDR','IDAT','IEND']);
});
test('unsupported, over-budget, trailing data and corrupt PNG fail explicitly before provider dispatch',()=>{
 const plain=encode({width:64,height:64,rgba:Buffer.alloc(64*64*4,255)}),bad=Buffer.from(plain);bad[16]^=1;
 for(const input of [Buffer.alloc(32),Buffer.alloc(8*1024*1024+1),Buffer.concat([plain,Buffer.from('synthetic-private-trailer')]),bad])assert.throws(()=>sanitize(input),error=>error.status===400&&/重新导入/.test(error.message));
});

test('hidden transparent RGB is removed and partial alpha is correctly flattened against white',()=>{
 const first=Buffer.from([19,72,142,0, 20,80,140,128, 33,66,99,255]);
 const second=Buffer.from(first);second[0]=250;second[1]=1;second[2]=17;
 const a=encode({width:3,height:1,rgba:first}),b=encode({width:3,height:1,rgba:second});
 const clean=sanitize(a),pixels=decode(clean.bytes).rgba;
 assert.deepEqual([...pixels],[255,255,255,255,137,167,197,255,33,66,99,255]);
 assert.deepEqual(sanitize(b).bytes,clean.bytes);assert.equal(first[0],19);assert.equal(first[3],0);
});
