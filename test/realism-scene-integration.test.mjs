import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const context=vm.createContext({performance});vm.runInContext(source+'\nthis.Scene=HomeScene',context);
test('scene daylight updates cached window appearance for explicit day/night and skips unchanged minute',()=>{
 const calls=[];const scene=Object.assign(Object.create(context.Scene.prototype),{_daylightMode:'day',lightingAppearance:{strength:1.2},roomLighting:{appearanceTint:[1,.9,.8]},windowDaylight:{setAppearance:v=>(calls.push(v),true)}});
 scene.updateDaylight(1000,true);assert.equal(calls[0].amount,1);assert.equal(calls[0].strength,1.2);assert.equal(scene.renderDirty,true);
 assert.equal(scene.updateDaylight(1500),false);assert.equal(calls.length,1);scene._daylightMode='night';scene.updateDaylight(1500,true);assert.equal(calls[1].amount,0);
});
test('visible outlet settling keeps render scheduling alive independently from real work',()=>{
 const object={visible:true,parent:{visible:true},userData:{applianceDisplay:{motionActive:false,poseAnimating:true}}};
 const scene=Object.assign(Object.create(context.Scene.prototype),{deviceNodes:new Map([['climate.synthetic',object]])});
 assert.equal(scene.hasVisualMotion(),true);object.userData.applianceDisplay.poseAnimating=false;assert.equal(scene.hasVisualMotion(),false);
 object.userData.applianceDisplay.poseAnimating=true;object.visible=false;assert.equal(scene.hasVisualMotion(),false);
});
