import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=source.slice(source.indexOf('  setPositionPicking(enabled,'),source.indexOf('  enterRoom(id,point)'));
const UI=Function('return class {'+method+'}')();
test('position selection prevents label interception, folds inspector and restores normal controls',()=>{
 const attributes=new Map(),labels={inert:false},button={setAttribute(k,v){this[k]=v;}},canvas={style:{}};
 const app=Object.assign(new UI(),{active:true,root:{toggleAttribute(k,v){attributes.set(k,v);}},scene:{canvas,setPositionPicking:v=>v},el:k=>k==='labels'?labels:button,inspectorToggle:{fold(){app.folded=true;}},status(){}});
 assert.equal(app.setPositionPicking(true),true);assert.equal(labels.inert,true);assert.equal(app.folded,true);assert.equal(attributes.get('data-position-picking'),true);assert.equal(canvas.style.cursor,'crosshair');
 assert.equal(app.setPositionPicking(false),false);assert.equal(labels.inert,false);assert.equal(attributes.get('data-position-picking'),false);assert.equal(button['aria-pressed'],'false');assert.equal(canvas.style.cursor,'');
 app.edit=true;assert.equal(app.setPositionPicking(true),false);assert.equal(labels.inert,false);
 app.edit=false;app.busy=true;assert.equal(app.setPositionPicking(true),false);
});
