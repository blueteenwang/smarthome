const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PUBLIC_ASSET_HASHES,PUBLIC_DOC_ASSET_HASHES,isReviewedPublicAsset}=require('../lib/public-asset-policy');
const {scan}=require('../scripts/privacy-check');
for(const name of Object.keys(PUBLIC_DOC_ASSET_HASHES)){
 test('reviewed documentation bytes pass without becoming runtime models: '+name,()=>{
  const bytes=fs.readFileSync(name);assert.equal(isReviewedPublicAsset(name,bytes),true);assert.deepEqual(scan(name,bytes),[]);assert.equal(Object.hasOwn(PUBLIC_ASSET_HASHES,name),false);
  const changed=Buffer.from(bytes);changed[changed.length-1]^=1;assert.equal(isReviewedPublicAsset(name,changed),false);assert.ok(scan(name,changed).includes('manual-binary-review-required'));
  assert.equal(isReviewedPublicAsset('docs/images/unreviewed-copy.png',bytes),false);assert.ok(scan('docs/images/unreviewed-copy.png',bytes).includes('manual-binary-review-required'));
 });
}
test('documentation image paths resolve and their roles are explicit',()=>{const readme=fs.readFileSync('README.md','utf8');for(const path of Object.keys(PUBLIC_DOC_ASSET_HASHES))assert.ok(readme.includes(path)&&fs.existsSync(path));assert.match(readme,/非软件实际截图/);assert.match(readme,/真实应用界面，使用独立合成数据/);});
