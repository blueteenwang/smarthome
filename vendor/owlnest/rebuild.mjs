// Reproducible local transformation only. No download, package install or cloud calls.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
const root = path.dirname(fileURLToPath(import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const names = ['types','geometry','graph','footprint','textures','low-walls','build','procedural'];
const header = '// Derived from Owlnest, MIT license; pinned sources and transformation in ../UPSTREAM.json and ../rebuild.mjs.\n';
function replaceOnce(source, before, after) {
  const at = source.indexOf(before);
  if (at < 0 || source.indexOf(before, at + before.length) >= 0) throw Error('Review changed upstream wall annotation structure');
  return source.slice(0, at) + after + source.slice(at + before.length);
}
export function rebuild({ check = false } = {}) {
  const provenance = JSON.parse(fs.readFileSync(path.join(root,'UPSTREAM.json'),'utf8'));
  const outputs = {};
  for (const name of names) {
    const source = fs.readFileSync(path.join(root,'upstream/plan',name+'.ts'),'utf8');
    if (hash(source) !== provenance.sourceSha256['src/plan/'+name+'.ts']) throw Error('Upstream source digest mismatch: '+name);
    let input = source;
    if (name === 'low-walls') {
      // buildPlan needs only geometry tags, not the independent editor/HA cutaway controller.
      const attr = source.match(/^export const WALL_ATTR = '[^']+';$/m)?.[0];
      const tag = source.match(/^export function tagWall\([\s\S]*?^}/m)?.[0];
      if (!attr || !tag) throw Error('Review changed low-walls upstream structure');
      input = "import * as THREE from 'three';\n"+attr+'\n'+tag+'\n';
    }
    if (name === 'build') {
      // Equal paint does not imply equal room lighting: retain each wall face.
      input = replaceOnce(input, 'const split = left === right && left === core ? () => 0 : side;', 'const split = side;');
      const wallLine = "        group.add(mesh(`wall_${index}_${k}${g ? `_${g}` : ''}${seg ? `.${seg}` : ''}`, geo, mats[g]));";
      input = replaceOnce(input, wallLine,
        "        const wallMesh = mesh(`wall_${index}_${k}${g ? `_${g}` : ''}${seg ? `.${seg}` : ''}`, geo, mats[g]);\n"+
        '        wallMesh.userData.owlnestWall = index;\n'+
        '        wallMesh.userData.owlnestSide = g;\n'+
        '        group.add(wallMesh);');
      const plinthLine = "          group.add(mesh(`wall_${index}_${k}_plinth${seg ? `.${seg}` : ''}`, geo, pal.paint(plinthColor(plan.outside ?? PLAN_COLORS.outside), 0.95)));";
      input = replaceOnce(input, plinthLine,
        "          const plinthMesh = mesh(`wall_${index}_${k}_plinth${seg ? `.${seg}` : ''}`, geo, pal.paint(plinthColor(plan.outside ?? PLAN_COLORS.outside), 0.95));\n"+
        '          plinthMesh.userData.owlnestWall = index;\n'+
        '          plinthMesh.userData.owlnestSide = sign > 0 ? 1 : 2;\n'+
        '          group.add(plinthMesh);');
    }
    let result = stripTypeScriptTypes(input,{mode:'strip',sourceMap:false});
    result = result.replace(/(['"])three\1/g,"'../../three/three.module.min.js'")
      .replace(/(['"])(\.\/[a-z-]+)\1/g,(_,quote,relative)=>quote+relative+'.mjs'+quote);
    if (/\b(?:fetch|XMLHttpRequest|WebSocket|Worker)\b|https?:\/\//.test(result)) throw Error('Unexpected runtime external resource: '+name);
    outputs['core/'+name+'.mjs'] = header+result.trimEnd()+'\n';
  }
  const digests = {};
  for (const [relative,content] of Object.entries(outputs)) {
    digests[relative] = hash(content);
    const file=path.join(root,relative);
    if (check) { if (fs.readFileSync(file,'utf8') !== content) throw Error('Generated module mismatch: '+relative); }
    else fs.writeFileSync(file,content);
  }
  const manifest=JSON.stringify(digests,null,2)+'\n', manifestPath=path.join(root,'GENERATED.json');
  if (check) { if (fs.readFileSync(manifestPath,'utf8') !== manifest) throw Error('Generated digest mismatch'); }
  else fs.writeFileSync(manifestPath,manifest);
  return { modules:names.length,bytes:Object.values(outputs).reduce((sum,value)=>sum+Buffer.byteLength(value),0),verified:check };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(rebuild({check:process.argv.includes('--check')}))); }
  catch (error) { console.error(error.message);process.exitCode=1; }
}
