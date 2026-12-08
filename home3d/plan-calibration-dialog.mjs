import {calibrationFromSegment} from './plan-calibration.mjs';
// Two explicit image points and one known distance; never infer a ruler from text.
export class PlanCalibrationDialog {
  constructor({root,trigger}){this.root=root;this.trigger=trigger;}
  mount(){
    if(this.dialog)return;
    const dialog=document.createElement('dialog');dialog.className='hs-dialog h3-calibration-dialog';
    dialog.setAttribute('aria-labelledby','h3CalibrationTitle');
    dialog.innerHTML=`<form><header class="hs-dialog-header"><h2 id="h3CalibrationTitle">校准户型尺寸</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭尺寸标定">×</button></header><div class="hs-dialog-body"><p>在图上点选一段已知尺寸的两个端点，再输入实际长度。选墙线或尺寸线，不选纸张边框。</p><div class="h3-calibration-grid"><div class="h3-calibration-image"><svg aria-label="选择标定线两个端点" role="img"><image></image><g data-line></g></svg></div><div class="h3-calibration-controls"><p data-step role="status"></p><button type="button" class="secondary" data-reset>重新选点</button><label>实际长度（米）<input name="distance" type="number" min="0.1" max="120" step="any" required placeholder="例如图纸标注 3600 毫米，填写 3.6"></label><details><summary>精确端点（图片百分比）</summary><div class="h3-fields"><label>起点 X（%）<input name="startU" type="number" min="0" max="100" step="any"></label><label>起点 Y（%）<input name="startV" type="number" min="0" max="100" step="any"></label><label>终点 X（%）<input name="endU" type="number" min="0" max="100" step="any"></label><label>终点 Y（%）<input name="endV" type="number" min="0" max="100" step="any"></label></div></details><p data-effect></p><p data-dialog-error role="alert" tabindex="-1" hidden></p></div></div><details><summary>校准会影响什么</summary><p class="h3-dialog-note">校准只进入可撤销草稿，另行保存。已有空间与设备的平面位置同步调整；层高、设备高度及家具米制尺寸保持不变。不能从一张照片获得精确尺寸。</p></details></div><footer class="hs-dialog-footer"><button type="button" class="secondary" data-dialog-close>暂不校准</button><button type="submit" data-accept disabled>应用尺寸标定</button></footer></form>`;
    this.root.append(dialog);this.dialog=dialog;this.form=dialog.querySelector('form');this.svg=dialog.querySelector('svg');this.line=dialog.querySelector('[data-line]');
    this.svg.onclick=e=>{const r=this.svg.getBoundingClientRect();if(!r.width||!r.height)return;if(this.points.length===2)this.points=[];this.points.push({u:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),v:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))});this.syncFields();this.render();};
    dialog.querySelector('[data-reset]').onclick=()=>{this.points=[];this.syncFields();this.render();};
    this.form.oninput=e=>{if(e.target.name!=='distance'){const values=['startU','startV','endU','endV'].map(k=>this.form.elements[k].value);this.points=values.every(v=>v.trim()!==''&&Number.isFinite(Number(v)))?[{u:Number(values[0])/100,v:Number(values[1])/100},{u:Number(values[2])/100,v:Number(values[3])/100}]:[];}this.render();};
    this.form.onsubmit=e=>{e.preventDefault();try{const segment=this.segment();calibrationFromSegment(this.plan,segment);this.answer=segment;HomeUI.close(dialog,{force:true});}catch(error){HomeUI.error(dialog,error.message);}};
    dialog.addEventListener('close',()=>{this.resolve?.(this.answer||null);this.resolve=null;});
  }
  segment(){return {start:this.points[0],end:this.points[1],lengthMeters:Number(this.form.elements.distance.value)};}
  syncFields(){for(const [i,key] of ['start','end'].entries())for(const [coord,suffix] of [['u','U'],['v','V']])this.form.elements[key+suffix].value=this.points[i]?String(Math.round(this.points[i][coord]*100000)/1000):'';}
  render(){
    this.line.replaceChildren();const ns='http://www.w3.org/2000/svg',make=(tag,attrs)=>{const node=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))node.setAttribute(k,String(v));this.line.append(node);};
    const height=1000*this.plan.depth/this.plan.width;
    if(this.points.length===2)make('line',{x1:this.points[0].u*1000,y1:this.points[0].v*height,x2:this.points[1].u*1000,y2:this.points[1].v*height,stroke:'#56ddb3','stroke-width':4,'vector-effect':'non-scaling-stroke'});
    for(const p of this.points)make('circle',{cx:p.u*1000,cy:p.v*height,r:Math.max(8,height*.012),fill:'#56ddb3',stroke:'#102e25','stroke-width':2});
    this.dialog.querySelector('[data-step]').textContent=this.points.length===0?'请选择第一个端点':this.points.length===1?'请选择第二个端点':'已选择两个端点，可重新点选或输入实际长度';
    this.dialog.querySelector('[data-accept]').disabled=true;HomeUI.error(this.dialog,'');
    try{const next=calibrationFromSegment(this.plan,this.segment()),factor=next.width/this.plan.width;this.dialog.querySelector('[data-effect]').textContent=this.roomCount?`将同步校准 ${this.roomCount} 个空间，平面长度 ×${factor.toFixed(3)}；家具尺寸不变。`:'尺寸已就绪，应用后可提取空间轮廓。';this.dialog.querySelector('[data-accept]').disabled=false;}
    catch{this.dialog.querySelector('[data-effect]').textContent='请选择两个相距足够远的端点，并输入实际长度。';}
  }
  open({plan,roomCount=0}){
    this.mount();this.resolve?.(null);this.plan=structuredClone(plan);this.roomCount=roomCount;this.answer=null;this.points=[];this.form.reset();this.syncFields();
    this.svg.setAttribute('viewBox',`0 0 1000 ${1000*plan.depth/plan.width}`);this.svg.style.aspectRatio=String(plan.width/plan.depth);
    const image=this.svg.querySelector('image');image.setAttribute('href','/api/home3d/image/'+plan.imageId);image.setAttribute('width','1000');image.setAttribute('height',String(1000*plan.depth/plan.width));image.setAttribute('preserveAspectRatio','none');
    this.render();return new Promise(resolve=>{this.resolve=resolve;HomeUI.open(this.dialog,this.trigger);});
  }
}
