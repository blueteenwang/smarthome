const {spawn}=require('node:child_process');

// A low-resolution luminance signature detects a changed viewpoint without
// invoking a model for every frame. It is deliberately not an object tracker.
function describeView(jpeg,{timeoutMs=2500}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-err_detect','explode','-f','image2pipe','-i','pipe:0','-frames:v','1','-vf','scale=32:24','-pix_fmt','gray','-f','rawvideo','pipe:1'],{stdio:['pipe','pipe','pipe']});
    let chunks=[],size=0,errors='',finished=false;
    const finish=(error)=>{if(finished)return;finished=true;clearTimeout(timer);if(error){child.kill('SIGKILL');reject(Error('无法校验摄像头视角'))}else resolve(Array.from(Buffer.concat(chunks)))};
    const timer=setTimeout(()=>finish(true),timeoutMs);
    child.on('error',()=>finish(true));child.stdin.on('error',()=>{});
    child.stdout.on('data',b=>{size+=b.length;if(size<=768)chunks.push(b)});
    child.stderr.on('data',b=>{errors=(errors+b).slice(-500)});
    child.on('close',code=>finish(code!==0||size!==768||Boolean(errors.trim())));
    child.stdin.end(jpeg);
  });
}
function viewSimilarity(a,b) {
  if(!Array.isArray(a)||!Array.isArray(b)||a.length!==768||b.length!==768)return 0;
  const mean=v=>v.reduce((s,n)=>s+n,0)/v.length,ma=mean(a),mb=mean(b);
  let dot=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){const x=a[i]-ma,y=b[i]-mb;dot+=x*y;aa+=x*x;bb+=y*y}
  return aa>768*4&&bb>768*4?dot/Math.sqrt(aa*bb):0;
}
// Room-video only: evidence for the ORIGINAL pixel coordinates. No translation,
// warp or automatic re-anchoring is performed. NCC remains unchanged for callers
// that merely compare images; camera overlays need distributed static support.
function luminanceFit(a,b,fraction){
  const n=a.length,indices=Array.from({length:n},(_,i)=>i);
  let gain=1,bias=a.map((value,i)=>b[i]-value).sort((a,b)=>a-b)[Math.floor(n/2)];
  for(let pass=0;pass<4;pass++){
    const chosen=indices.toSorted((i,j)=>Math.abs(b[i]-gain*a[i]-bias)-Math.abs(b[j]-gain*a[j]-bias)).slice(0,Math.floor(n*fraction));
    let x=0,y=0,xx=0,xy=0;
    for(const i of chosen){x+=a[i];y+=b[i];xx+=a[i]*a[i];xy+=a[i]*b[i];}
    const denominator=xx-x*x/chosen.length;
    if(denominator<=chosen.length*4)return {mask:indices.map(()=>false)};
    gain=(xy-x*y/chosen.length)/denominator;bias=(y-gain*x)/chosen.length;
  }
  if(!Number.isFinite(gain)||gain<.5||gain>2||Math.abs(bias)>80)return {mask:indices.map(()=>false)};
  return {mask:a.map((value,i)=>Math.abs(b[i]-gain*value-bias)<=8)};
}
function variance(values){
  if(!values.length)return 0;const mean=values.reduce((sum,value)=>sum+value,0)/values.length;
  return values.reduce((sum,value)=>sum+(value-mean)**2,0)/values.length;
}
function fixedViewSimilarity(a,b){
  if(![a,b].every(values=>Array.isArray(values)&&values.length===768&&values.every(value=>Number.isFinite(value)&&value>=0&&value<=255)))return 0;
  if(variance(a)<=4||variance(b)<=4)return 0;
  const global=luminanceFit(a,b,.8),rowSupport=[0,0,0],columnSupport=[0,0,0,0];
  let supported=0,textured=0,inliers=0;
  for(let row=0;row<3;row++)for(let column=0;column<4;column++){
    const aa=[],bb=[],indices=[];
    for(let y=row*8;y<row*8+8;y++)for(let x=column*8;x<column*8+8;x++){const i=y*32+x;indices.push(i);aa.push(a[i]);bb.push(b[i]);}
    // Local exposure may differ under a lamp. Fit brightness only, never geometry.
    const local=luminanceFit(aa,bb,.65),accepted=indices.map((i,j)=>global.mask[i]||local.mask[j]);
    const count=accepted.filter(Boolean).length;inliers+=count;
    if(count<48)continue;
    supported++;rowSupport[row]++;columnSupport[column]++;
    const av=aa.filter((_,i)=>accepted[i]),bv=bb.filter((_,i)=>accepted[i]);
    if(variance(av)<9||variance(bv)<9)continue;
    let edgeA=0,edgeB=0,edgeCount=0;
    for(let y=1;y<7;y++)for(let x=1;x<7;x++){
      const j=y*8+x;if(![j,j-1,j+1,j-8,j+8].every(k=>accepted[k]))continue;
      edgeA+=Math.abs(2*aa[j]-aa[j-1]-aa[j+1])+Math.abs(2*aa[j]-aa[j-8]-aa[j+8]);
      edgeB+=Math.abs(2*bb[j]-bb[j-1]-bb[j+1])+Math.abs(2*bb[j]-bb[j-8]-bb[j+8]);edgeCount++;
    }
    // Flat gradients cannot prove a camera's position. Require multiple spatially
    // spread textured blocks, rather than accepting a large uniform wall.
    if(edgeCount>=12&&edgeA/edgeCount>=2&&edgeB/edgeCount>=2)textured++;
  }
  const coverage=inliers/768;
  return coverage>=.9&&supported>=9&&textured>=6&&rowSupport.every(n=>n>=2)&&columnSupport.every(n=>n>=1)?coverage:0;
}
module.exports={describeView,viewSimilarity,fixedViewSimilarity};
