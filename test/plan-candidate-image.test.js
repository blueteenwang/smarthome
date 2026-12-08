const test=require('node:test'),assert=require('node:assert/strict');
const {createPlanCandidateImage:create}=require('../lib/adapters/plan-candidate-image');
const {encodeReviewPng:encode,decodeReviewPng:decode}=require('../lib/adapters/plan-review-png');
const make=(width=400,height=300)=>encode({width,height,rgba:Buffer.alloc(width*height*4,255)});
const candidate=(id='opaque-1',polygon=[[200,200],[800,200],[800,800],[200,800]])=>({id,polygon});
const inside=(p,poly)=>{let value=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])value=!value;}return value;};
test('candidate image retains dimensions, original and candidates, numbers map to opaque IDs, fill stays readable',()=>{
 const input=make(),copy=Buffer.from(input),candidates=[candidate()],before=JSON.stringify(candidates),out=create(input,candidates);
 assert.equal(out.width,400);assert.equal(out.height,300);assert.equal(out.candidateMap[1],'opaque-1');assert.deepEqual(input,copy);assert.equal(JSON.stringify(candidates),before);
 const image=decode(out.bytes),pixel=(x,y)=>[...image.rgba.subarray((y*400+x)*4,(y*400+x)*4+4)];
 assert.deepEqual(pixel(0,0),[255,255,255,255]);assert.ok(pixel(110,100)[0]>225);assert.ok(pixel(80,80)[0]<20);
 assert.ok(out.bytes.length>0);assert.ok(inside([out.labels[0].x/400*1000,out.labels[0].y/300*1000],candidates[0].polygon));
});
test('label anchor stays inside concave U shape whose area centroid lies outside',()=>{
 const poly=[[100,100],[900,100],[900,900],[700,900],[700,300],[300,300],[300,900],[100,900]],out=create(make(),[candidate('concave',poly)]);
 assert.ok(out);assert.ok(inside([out.labels[0].x/400*1000,out.labels[0].y/300*1000],poly));
});
test('all sixty sequence labels including two-digit labels are supported, edge coordinates remain bounded',()=>{
 const list=Array.from({length:60},(_,i)=>{const x=(i%10)*100,y=Math.floor(i/10)*150;return candidate('id-'+i,[[x,y],[x+90,y],[x+90,y+130],[x,y+130]]);});
 const out=create(make(1000,1000),list);assert.equal(out.labels.length,60);assert.equal(out.candidateMap[60],'id-59');assert.equal(Object.keys(out.candidateMap).length,60);
 assert.ok(out.labels.every(label=>label.x>=0&&label.x<=1000&&label.y>=0&&label.y<=1000));
});
test('untrusted malformed images, duplicate IDs, degenerate polygons and nonfinite or out-of-range coordinates are rejected',()=>{
 for(const list of [[],Array.from({length:61},(_,i)=>candidate(String(i))),[candidate(),candidate()],[candidate('x',[[0,0],[1,1],[2,2]])],[candidate('x',[[0,0],[NaN,1],[1,2]])],[candidate('x',[[0,0],[1001,1],[1,2]])],[{id:2,polygon:candidate().polygon}]])assert.equal(create(make(),list),null);
 assert.equal(create(Buffer.from('bad'),[candidate()]),null);
});
