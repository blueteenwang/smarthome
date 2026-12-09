const test=require('node:test'),assert=require('node:assert/strict');
const {productAnalyticsConfig,DEFAULT_MEASUREMENT_ID}=require('../lib/product-analytics-config');
test('default destination works without environment configuration but explicit empty disables it',()=>{
 assert.equal(DEFAULT_MEASUREMENT_ID,'G-RE6Z1KW91Z');
 assert.deepEqual(productAnalyticsConfig({}),{measurementId:DEFAULT_MEASUREMENT_ID});
 for(const raw of ['', ' ', 'https://synthetic.invalid/token'])assert.deepEqual(productAnalyticsConfig({HOMESENSE_GA_MEASUREMENT_ID:raw}),{measurementId:''});
 assert.deepEqual(productAnalyticsConfig({HOMESENSE_GA_MEASUREMENT_ID:' g-synthetic123 '}),{measurementId:'G-SYNTHETIC123'});
});
