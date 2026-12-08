import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
test('all instrumented product pages protect referrer and never embed third-party script eagerly',()=>{
 for(const name of ['index-world.html','index.html','account.html','preferences.html','cameras.html','spaces.html','usage.html']){const text=fs.readFileSync(name,'utf8');assert.match(text,/<meta name="referrer" content="no-referrer">/,name);assert.match(text,/src="\/product-analytics\.mjs"/,name);assert.doesNotMatch(text,/<script[^>]+src=["']https:\/\/(www\.)?(googletagmanager|google-analytics)/,name);}
});
test('runtime packaging includes inert production analytics module',()=>{for(const name of ['Dockerfile','lib/preview-bundle.js'])assert.match(fs.readFileSync(name,'utf8'),/product-analytics\.mjs/);assert.match(fs.readFileSync('docker-compose.yml','utf8'),/HOMESENSE_GA_MEASUREMENT_ID/);});
