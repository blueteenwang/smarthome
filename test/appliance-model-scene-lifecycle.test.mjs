import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const start=source.indexOf('  syncApplianceModelDisplays(){'),end=source.indexOf('  updateDevices(catalog)',start);
const method=vm.runInNewContext('(class {'+source.slice(start,end)+'}).prototype.syncApplianceModelDisplays',{ApplianceModelScene});
test('late model completion cannot recreate disposed appliance resources',()=>{const scene={applianceModelsDisposed:true};method.call(scene);assert.equal(scene.applianceModels,undefined);});
