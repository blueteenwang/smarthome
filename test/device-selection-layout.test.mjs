import test from 'node:test';
import assert from 'node:assert/strict';
import {arrangeDevicePins, bindDevicePin, deviceSelectionSummary} from '../home3d/display-policy.mjs';

const marker = (id, overrides = {}) => ({id, x: 180, y: 180, width: 44, height: 44, visible: true, ...overrides});
const overlaps = (pin, rect) => pin.x - pin.width / 2 < rect.right && pin.x + pin.width / 2 > rect.left && pin.y - pin.height / 2 < rect.bottom && pin.y + pin.height / 2 > rect.top;

test('markers avoid both the inspector and floating tools without changing saved coordinates', () => {
  const pins = Array.from({length: 10}, (_, index) => marker(`fixture-${index}`));
  const before = structuredClone(pins);
  const blockedRects = [{left: 210, top: 0, right: 390, bottom: 600}, {left: 0, top: 0, right: 210, bottom: 80}];
  const arranged = arrangeDevicePins(pins, 390, 600, {blockedRects});
  assert.ok(arranged.some(pin => pin.visible));
  assert.deepEqual(pins, before);
  assert.deepEqual(arranged.map(pin => pin.id), pins.map(pin => pin.id));
  for (const pin of arranged.filter(pin => pin.visible)) {
    assert.ok(blockedRects.every(rect => !overlaps(pin, rect)));
    assert.equal(pin.width, 44);
    assert.equal(pin.height, 44);
    assert.ok(pin.x >= 22 && pin.x <= 368 && pin.y >= 22 && pin.y <= 578);
  }
});

test('the selected marker gets the only available position while output order stays stable', () => {
  const pins = [marker('fixture-first', {x: 24, y: 24}), marker('fixture-selected', {x: 24, y: 24})];
  const result = arrangeDevicePins(pins, 48, 48, {selectedId: 'fixture-selected'});
  assert.deepEqual(result.map(pin => pin.id), pins.map(pin => pin.id));
  assert.equal(result[0].visible, false);
  assert.equal(result[1].visible, true);
});

test('a selected marker finds a free edge strip beside an occluding panel', () => {
  const [result] = arrangeDevicePins([marker('fixture-selected')], 390, 600, {
    selectedId: 'fixture-selected', blockedRects: [{left: 49, top: 0, right: 390, bottom: 600}],
  });
  assert.equal(result.visible, true);
  assert.equal(result.x, 22);
});

test('a fully covered or invalid viewport hides markers and leaves originally hidden markers hidden', () => {
  const pins = [marker('fixture-a'), marker('fixture-hidden', {visible: false})];
  assert.ok(arrangeDevicePins(pins, 390, 600, {blockedRects: [{left: 0, top: 0, right: 390, bottom: 600}]}).every(pin => !pin.visible));
  assert.ok(arrangeDevicePins(pins, 0, 600).every(pin => !pin.visible));
  assert.ok(arrangeDevicePins(pins, Infinity, 600).every(pin => !pin.visible));
});

test('dense fully blocked scenes use bounded candidate searches', () => {
  const pins = Array.from({length: 300}, (_, index) => marker(`fixture-${index}`));
  const result = arrangeDevicePins(pins, 1000000, 1000000, {blockedRects: [{x: 0, y: 0, width: 1000000, height: 1000000}]});
  assert.equal(result.length, pins.length);
  assert.ok(result.every(pin => !pin.visible));
});

test('a long-press context menu cancels the pending toggle before showing details', () => {
  let activations = 0, detailViews = 0, held = false, prevented = false;
  const node = {disabled: false, setPointerCapture() {}, releasePointerCapture() {}};
  bindDevicePin(node, {activate: () => activations++, details: () => detailViews++, hold: value => {held = value;}});
  const event = {button: 0, isPrimary: true, pointerId: 7, clientX: 30, clientY: 30};
  node.onpointerdown(event);
  assert.equal(held, true);
  node.oncontextmenu({preventDefault() {prevented = true;}});
  assert.equal(prevented, true);
  assert.equal(held, false);
  node.onpointerup(event);
  node.onclick({detail: 1});
  assert.equal(activations, 0);
  assert.equal(detailViews, 1);
});

test('the selected device keeps a compact hit target when its full name cannot fit beside a panel',()=>{
 const input=marker('synthetic-selected',{x:180,y:180,width:176}),before=structuredClone(input);
 const [pin]=arrangeDevicePins([input],390,600,{selectedId:input.id,blockedRects:[{left:49,top:0,right:390,bottom:600}]});
 assert.equal(pin.visible,true);assert.equal(pin.compact,true);assert.equal(pin.width,44);assert.equal(pin.x,22);
 assert.deepEqual(input,before,'screen placement must not alter the saved anchor or requested label width');
});

test('compact fallback never hides other devices and expanded names return when there is room',()=>{
 const pins=[marker('synthetic-neighbor',{x:65,y:100}),marker('synthetic-selected',{x:65,y:100,width:176})];
 const tight=arrangeDevicePins(pins,110,250,{selectedId:'synthetic-selected'});
 assert.equal(tight[1].compact,true);assert.equal(tight[1].visible,true);assert.equal(tight[0].visible,true);
 const wide=arrangeDevicePins(pins,390,600,{selectedId:'synthetic-selected',previousPositions:tight});
 assert.equal(wide[1].compact,false);assert.equal(wide[1].width,176);assert.ok(wide.every(p=>p.visible));
});

test('exact panel edges preserve a free strip that a pin-sized search grid misses',()=>{
 const [pin]=arrangeDevicePins([marker('synthetic-strip',{x:145,y:180})],390,600,{
  blockedRects:[{left:0,top:0,right:150,bottom:600},{left:205,top:0,right:390,bottom:600}],
 });
 assert.equal(pin.visible,true);assert.equal(pin.x,177);assert.equal(pin.y,180);
});

test('small projection noise is stable but accumulating camera movement releases the old screen slot',()=>{
 const original=[marker('synthetic-stable')];
 let last=arrangeDevicePins(original,390,600),initial=last[0].x;
 for(let dx=1;dx<=6;dx++){
  last=arrangeDevicePins([marker('synthetic-stable',{x:180+dx})],390,600,{previousPositions:last});
  assert.equal(last[0].x,initial);assert.equal(last[0].anchorX,180);
 }
 last=arrangeDevicePins([marker('synthetic-stable',{x:187})],390,600,{previousPositions:last});
 assert.equal(last[0].x,187);assert.equal(last[0].anchorX,187);
});

test('opening a panel or changing marker size invalidates a previous screen slot immediately',()=>{
 const [old]=arrangeDevicePins([marker('synthetic-stable')],390,600);
 const [next]=arrangeDevicePins([marker('synthetic-stable',{x:181})],390,600,{
  previousPositions:[old],blockedRects:[{left:150,top:150,right:210,bottom:210}],
 });
 assert.equal(next.visible,true);assert.notEqual(next.x,old.x);
 const [wide]=arrangeDevicePins([marker('synthetic-stable',{x:181,width:176})],390,600,{previousPositions:[old]});
 assert.equal(wide.width,176);assert.equal(wide.x,181);
});


test('selected device context names the room and uncertainty without exposing internal identifiers',()=>{
 const placement={entityId:'light.synthetic_private_identifier',name:'阅读灯',roomId:'synthetic-room',inferredPosition:true};
 const device={entity_id:placement.entityId,state:'on',attributes:{friendly_name:'合成灯具'}};
 const before=structuredClone({placement,device});
 const result=deviceSelectionSummary({placement,device,room:{name:'示例书房'}});
 assert.equal(result.name,'阅读灯');assert.equal(result.roomName,'示例书房');assert.equal(result.state,'on');
 assert.equal(result.position,'位置示意');assert.match(result.label,/阅读灯.*示例书房.*位置示意/);
 assert.doesNotMatch(result.label,/synthetic_private_identifier|已确认/);assert.deepEqual({placement,device},before);
 const offline=deviceSelectionSummary({placement,device:{...device,available:false},room:{name:'示例书房'}});
 assert.equal(offline.state,'unavailable');assert.equal(offline.stateLabel,'状态不可用');
 assert.equal(deviceSelectionSummary(),null);
 assert.deepEqual(deviceSelectionSummary({placement:{}}),{name:'设备',roomName:'空间未关联',state:'unavailable',stateLabel:'状态不可用',position:'布局位置',label:'设备 · 空间未关联 · 状态不可用 · 布局位置'});
});
