const test=require('node:test'),assert=require('node:assert/strict');
const {createPlanCandidateSheet:create}=require('../lib/adapters/plan-candidate-sheet');
const {encodeReviewPng:encode,decodeReviewPng:decode}=require('../lib/adapters/plan-review-png');
function fixture(){const width=200,height=160,rgba=Buffer.alloc(width*height*4,255);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const p=(y*width+x)*4;rgba[p]=x;rgba[p+1]=y;rgba[p+2]=100;}return encode({width,height,rgba});}
const candidate=(id='opaque',polygon=[[100,100],[900,100],[900,900],[100,900]])=>({id,polygon});
const pixel=(image,x,y)=>[...image.rgba.subarray((y*image.width+x)*4,(y*image.width+x)*4+3)];
test('individual candidate tile preserves aspect ratio, large header number, mapping and original input',()=>{
 const bytes=fixture(),copy=Buffer.from(bytes),list=[candidate()],before=JSON.stringify(list),out=create(bytes,list),image=decode(out.bytes),tile=out.sheets[0].tiles[0];
 assert.equal(out.width,512);assert.equal(out.height,512);assert.equal(out.candidateMap[1],'opaque');assert.equal(out.sheetBytes,out.bytes);assert.deepEqual(bytes,copy);assert.equal(JSON.stringify(list),before);
 assert.ok(Math.abs(tile.draw.width/tile.draw.height-tile.rect.width/tile.rect.height)<.01);assert.deepEqual(pixel(image,0,0),[13,54,69]);assert.ok(tile.draw.y>=64);assert.ok(image.rgba.includes(100));
});
test('concave polygon masks adjoining room pixels within its bounding box, retains four-pixel wall edge',()=>{
 const list=[candidate('L',[[100,100],[900,100],[900,400],[400,400],[400,900],[100,900]])],out=create(fixture(),list),image=decode(out.bytes),tile=out.sheets[0].tiles[0];
 const at=(sx,sy)=>pixel(image,Math.floor(tile.draw.x+(sx-tile.rect.x)/tile.rect.width*tile.draw.width),Math.floor(tile.draw.y+(sy-tile.rect.y)/tile.rect.height*tile.draw.height));
 assert.deepEqual(at(150,120),[255,255,255]);assert.notDeepEqual(at(50,100),[255,255,255]);assert.notDeepEqual(at(82,100),[255,255,255]);
});
test('sixty tiles are paged without exceeding 2048 dimensions and sequence remains stable',()=>{
 const list=Array.from({length:60},(_,i)=>candidate('id-'+i)),out=create(fixture(),list);
 assert.equal(out.sheets.length,4);assert.deepEqual(out.sheets.map(s=>s.tiles.length),[16,16,16,12]);assert.equal(out.sheets[1].candidateMap[17],'id-16');assert.equal(out.sheets[3].candidateMap[49],'id-48');assert.equal(out.candidateMap[60],'id-59');
 assert.ok(out.sheets.every(s=>s.width<=2048&&s.height<=2048&&decode(s.bytes)));
});
test('invalid PNG, duplicate IDs, nonfinite coordinates, zero area and excessive candidates fail closed',()=>{
 assert.equal(create(Buffer.alloc(40),[candidate()]),null);for(const list of [[],[candidate(),candidate()],[candidate('x',[[0,0],[1,1],[2,2]])],[candidate('x',[[0,0],[1,NaN],[2,0]])],Array.from({length:61},(_,i)=>candidate('x'+i))])assert.equal(create(fixture(),list),null);
});
test('a neighbouring room colour outside the candidate polygon never appears in the candidate tile',()=>{
 const width=200,height=160,rgba=Buffer.alloc(width*height*4,255);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const offset=(y*width+x)*4;
  if(x>100&&y>85){rgba[offset]=250;rgba[offset+1]=7;rgba[offset+2]=11;}
  else if(x>25&&x<65&&y>30&&y<130){rgba[offset]=9;rgba[offset+1]=70;rgba[offset+2]=240;}
 }
 const out=create(encode({width,height,rgba}),[candidate('L',[[100,100],[900,100],[900,400],[400,400],[400,900],[100,900]])]);
 const image=decode(out.bytes);let retained=false;
 for(let p=0;p<image.rgba.length;p+=4){const rgb=[...image.rgba.subarray(p,p+3)];assert.notDeepEqual(rgb,[250,7,11]);if(rgb[0]===9&&rgb[1]===70&&rgb[2]===240)retained=true;}
 assert.equal(retained,true);
});
