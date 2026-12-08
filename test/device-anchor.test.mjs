import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedAnchorGeometry, DeviceAnchorOverlay} from '../home3d/device-anchor.mjs';

const input = () => ({anchor: {x: 20, y: 30, visible: true}, marker: {x: 120, y: 90, visible: true}, width: 320, height: 200, blockedRects: []});

test('selected anchor identifies original screen position without mutating layout inputs', () => {
  const args = input(), before = structuredClone(args);
  Object.freeze(args.anchor); Object.freeze(args.marker); Object.freeze(args.blockedRects); Object.freeze(args);
  assert.deepEqual(selectedAnchorGeometry(args), {width: 320, height: 200,
    line: {x1: 20, y1: 30, x2: 120, y2: 90}, point: {x: 20, y: 30}});
  assert.deepEqual(args, before);
});

test('no guide for hidden, unselected, invalid, outside or unmoved anchors', () => {
  assert.equal(selectedAnchorGeometry(), null);
  for (const patch of [{selected: false}, {width: 0}, {height: Infinity},
    {anchor: {x: NaN, y: 30, visible: true}}, {anchor: {x: -1, y: 30, visible: true}},
    {marker: {x: 321, y: 30, visible: true}}, {marker: {x: 40, y: 30, visible: false}},
    {anchor: {x: 20, y: 30}}, {marker: {x: 28, y: 30, visible: true}}]) {
    assert.equal(selectedAnchorGeometry({...input(), ...patch}), null);
  }
  assert.ok(selectedAnchorGeometry({...input(), marker: {x: 28.01, y: 30, visible: true}}));
});

test('guide never crosses a blocked panel, including horizontal and vertical guides', () => {
  for (const blockedRects of [[{left: 60, top: 40, right: 90, bottom: 80}],
    [{x: 60, y: 40, width: 30, height: 40}], [{left: 10, top: 20, right: 30, bottom: 40}]]) {
    assert.equal(selectedAnchorGeometry({...input(), blockedRects}), null);
  }
  assert.equal(selectedAnchorGeometry({...input(), marker: {x: 120, y: 30, visible: true},
    blockedRects: [{left: 60, top: 25, right: 90, bottom: 35}]}), null);
  assert.equal(selectedAnchorGeometry({...input(), marker: {x: 20, y: 130, visible: true},
    blockedRects: [{left: 15, top: 60, right: 25, bottom: 90}]}), null);
  assert.ok(selectedAnchorGeometry({...input(), blockedRects: [{left: 200, top: 100, right: 250, bottom: 180}]}));
  assert.ok(selectedAnchorGeometry({...input(), blockedRects: [{x: NaN, y: 0, width: 30, height: 30}]}));
});

function fakeHost() {
  const doc = {writes: 0, createElementNS(namespaceURI, tagName) {
    doc.writes++;
    return {ownerDocument: doc, namespaceURI, tagName, style: {}, attrs: {}, children: [],
      setAttribute(k, v) { doc.writes++; this.attrs[k] = v; }, removeAttribute(k) { doc.writes++; delete this.attrs[k]; },
      append(node) { doc.writes++; this.children.push(node); }, replaceChildren() { doc.writes++; this.children = []; }};
  }};
  return {ownerDocument: doc, children: [], append(node) { this.children.push(node); }};
}

test('overlay is inert and clears immediately on deselection or cancellation', () => {
  const host = fakeHost(), overlay = new DeviceAnchorOverlay({host});
  assert.equal(host.children.length, 1);
  assert.equal(overlay.svg.style.pointerEvents, 'none');
  assert.equal(overlay.svg.attrs['aria-hidden'], 'true');
  const geometry = selectedAnchorGeometry(input()), before = structuredClone(geometry);
  assert.equal(overlay.update(geometry), undefined);
  assert.deepEqual(geometry, before);
  assert.deepEqual(overlay.svg.children.map(n => n.tagName), ['line', 'circle']);
  overlay.update(geometry);
  assert.equal(overlay.svg.children.length, 2);
  overlay.update(null);
  assert.equal(overlay.svg.children.length, 0);
  overlay.update(geometry); overlay.clear(); overlay.clear();
  assert.equal(overlay.svg.children.length, 0);
  assert.equal(overlay.svg.attrs.viewBox, undefined);
  overlay.update({...geometry, width: NaN});
  assert.equal(overlay.svg.children.length, 0);
});

test('equal geometry preserves node identity and performs no DOM writes; clear invalidates cache', () => {
  const host = fakeHost(), overlay = new DeviceAnchorOverlay({host});
  const initialWrites = host.ownerDocument.writes;
  overlay.clear(); overlay.update(null);
  assert.equal(host.ownerDocument.writes, initialWrites);
  const geometry = selectedAnchorGeometry(input());
  overlay.update(geometry);
  const [line, point] = overlay.svg.children, written = host.ownerDocument.writes;
  overlay.update(structuredClone(geometry));
  assert.equal(overlay.svg.children[0], line);
  assert.equal(overlay.svg.children[1], point);
  assert.equal(host.ownerDocument.writes, written);
  overlay.clear();
  assert.equal(overlay.svg.children.length, 0);
  const cleared = host.ownerDocument.writes;
  overlay.clear(); overlay.update(null); overlay.update({...geometry, width: Infinity});
  assert.equal(host.ownerDocument.writes, cleared);
  overlay.update(geometry);
  assert.notEqual(overlay.svg.children[0], line);
  assert.equal(overlay.svg.children.length, 2);
  geometry.point.x++;
  overlay.update(geometry);
  assert.equal(overlay.svg.children[1].attrs.cx, String(geometry.point.x));
  overlay.update({...geometry, width: NaN});
  assert.equal(overlay.svg.children.length, 0);
});
