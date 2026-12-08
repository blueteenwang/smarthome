const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index-world.html'), 'utf8');
const workspace = html.match(/<section class="view" id="view-spaces">([\s\S]*?)<\/section>/)?.[1];

test('device workspace puts optional scenes in one native menu before the device list', () => {
  assert.ok(workspace);
  assert.match(workspace, /^<div class="devices-page-tools" role="group" aria-label="设备工具">/);
  const menu = workspace.match(/<details class="device-scene-menu">([\s\S]*?)<\/details>/)?.[1];
  assert.ok(menu);
  assert.match(menu, /^<summary>常用场景<\/summary><div class="scenes">/);
  assert.deepEqual([...menu.matchAll(/data-scene="([^"]+)"><b>([^<]+)<\/b>/g)].map(match => match.slice(1)), [
    ['home', '回家'], ['away', '离家'], ['night', '晚安'], ['movie', '观影'],
  ]);
  assert.equal((workspace.match(/<details\b/g) || []).length, 1);
  assert.equal((workspace.match(/data-scene=/g) || []).length, 4);
  assert.doesNotMatch(workspace, /section-head|eyebrow|<h2\b|class="muted"/);
  assert.doesNotMatch(menu, /onclick=|ontoggle=|\bopen(?:\s|>)/);
  assert.ok(workspace.indexOf('</details>') < workspace.indexOf('class="space-layout"'));
});

test('device workspace retains sync, shared family scope, categories and search safeguards', () => {
  assert.match(workspace, /<button type="button" class="ghost" onclick="loadDevices\(\)">同步设备<\/button>/);
  assert.match(workspace, /<div id="roomFilters" hidden><\/div><div class="device-content">/);
  assert.doesNotMatch(workspace, /class="card room-sidebar"/);
  const navigation=fs.readFileSync(path.join(__dirname,'..','family-navigation.js'),'utf8');
  assert.match(navigation,/aria-label="当前空间" data-family-space/);
  assert.match(html,/familyDeviceMatches\(member\)/);
  assert.match(workspace, /<div class="device-toolbar"><form class="device-search-form" role="search" autocomplete="off">/);
  const search = workspace.match(/<input type="search"[^>]+>/)?.[0];
  assert.ok(search);
  for (const attribute of ['class="device-search"', 'id="deviceSearch"', 'name="device-filter-query"', 'autocomplete="off"', 'autocapitalize="off"', 'spellcheck="false"', 'aria-label="搜索设备、房间或类型"', 'value=""']) {
    assert.ok(search.includes(attribute), attribute);
  }
  assert.deepEqual([...workspace.matchAll(/data-category="([^"]+)"/g)].map(match => match[1]), [
    'all', 'light', 'air_conditioner', 'climate', 'cover', 'media_player', 'fan', 'switch', 'sensor', 'advanced',
  ]);
  assert.match(workspace, /<div class="segmented" id="categoryFilters">/);
  assert.match(workspace, /<div class="device-grid apple" id="deviceGrid"><\/div>/);
});
