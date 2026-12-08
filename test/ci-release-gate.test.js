const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('tag publication is opt-in and depends on full release and complete-history privacy gates',()=>{
 const workflow=fs.readFileSync('.github/workflows/check.yml','utf8');
 const gate=workflow.slice(workflow.indexOf('  release-gate:'),workflow.indexOf('  publish:'));
 const publish=workflow.slice(workflow.indexOf('  publish:'));
 const condition="if: ${{ startsWith(github.ref, 'refs/tags/v') && vars.HOMESENSE_ALLOW_RELEASE == 'true' }}";
 assert.ok(gate.includes(condition));assert.ok(publish.includes(condition));
 assert.match(gate,/needs: check/);assert.match(gate,/fetch-depth: 0/);assert.match(gate,/persist-credentials: false/);
 assert.match(gate,/run: npm run release:check(?:\r?\n|$)/);assert.doesNotMatch(gate,/--preflight/);
 assert.match(gate,/run: node scripts\/privacy-check\.js --release-history(?:\r?\n|$)/);
 assert.match(publish,/needs: \[check, release-gate\]/);assert.match(publish,/push: true/);
 assert.equal((workflow.match(/push: true/g)||[]).length,1,'only the guarded job can publish');
 assert.doesNotMatch(gate,/packages: write/,'gates require no package publication privilege');
});
