const test=require('node:test');const assert=require('node:assert/strict');const {verifyLightTarget}=require('../lib/light-verification');
test('light on alone does not prove requested brightness was reached',()=>{
  const target={service:'turn_on',params:{brightness_pct:40}};
  assert.equal(verifyLightTarget({state:'on',attributes:{brightness:102}},target),true);
  assert.equal(verifyLightTarget({state:'on',attributes:{brightness:240}},target),false);
  assert.equal(verifyLightTarget({state:'on',attributes:{}},target),false);
  assert.equal(verifyLightTarget({state:'off'},target),false);
  assert.equal(verifyLightTarget({state:'off'},{service:'turn_off'}),true);
});
