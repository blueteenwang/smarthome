import test from "node:test";
import assert from "node:assert/strict";
import Model from "../home-layout-model.js";
globalThis.HomeLayout = Model;
globalThis.document = { hidden: false };
globalThis.devicePixelRatio = 1;
const { FlatScene } = await import("../home3d/flat-scene.mjs");

function scene({ rotation = 0, roomRotation = 0, state = "on" } = {}) {
  const strokes = [], fills = [];
  let path = [];
  const canvasStates=[];
  const ctx = {
    setTransform() {}, fillRect() {}, closePath() {}, clip() {},
    save() { canvasStates.push({fillStyle:this.fillStyle,strokeStyle:this.strokeStyle,lineWidth:this.lineWidth}); },
    restore() { Object.assign(this,canvasStates.pop()); },
    beginPath() { path = []; },
    moveTo(x, y) { path.push([x, y]); },
    lineTo(x, y) { path.push([x, y]); },
    arc(x, y, radius) { path.push([x, y, radius]); },
    stroke() { strokes.push({ color: this.strokeStyle, path: [...path] }); },
    fill() { fills.push({ color: this.fillStyle, path: [...path] }); },
  };
  const room = Object.freeze({ id: "demo-room", x: 0, z: 0, rotation: roomRotation,
    points: [{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}], color: "#123456" });
  const device = Object.freeze({entityId: "camera.demo", roomId: room.id, x: 0, z: 0, rotation});
  const layout = Object.freeze({ rooms: Object.freeze([room]), devices: Object.freeze([device]) });
  const s = Object.assign(Object.create(FlatScene.prototype), {
    host: { clientWidth: 200, clientHeight: 200 }, ctx, active: true,
    scale: 24, center: {x:0,z:0}, layout, draft: [], cb: {},
    selected: {type:"device",id:device.entityId},
    catalog: {devices:[{entity_id:device.entityId,state}]},
  });
  const arrow = () => strokes.findLast(row => row.color === "#ffffff").path;
  return {s, strokes, fills, layout, arrow};
}
function near(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`); }

test("flat device arrow shows saved yaw and room rotation with the same +Z front as 3D", () => {
  for (const [rotation, roomRotation, x, y] of [[0,0,100,124],[90,0,124,100],[0,90,76,100],[90,90,100,124],[-90,0,76,100]]) {
    const {s,arrow} = scene({rotation,roomRotation});
    s.draw();
    near(arrow()[1][0],x); near(arrow()[1][1],y);
  }
});

test("rotation preview redraws without mutating saved state, selection, movement or device state", () => {
  const {s,layout,arrow,fills} = scene({state:"off"});
  const selected = s.selected;
  s.preview("device", "camera.demo", {x:1,z:.5});
  const movement = s.previewPos;
  assert.equal(s.previewObjectRotation(selected,90),true);
  near(arrow()[1][0],148); near(arrow()[1][1],112);
  assert.equal(layout.devices[0].rotation,0);
  assert.equal(s.selected,selected);
  assert.equal(s.previewPos,movement);
  assert.equal(fills.findLast(row => row.path[0]?.[2] === 7).color,"#617a90");
  assert.equal(s.previewObjectRotation(selected,0),true);
  near(arrow()[1][0],124); near(arrow()[1][1],136);
});

test("invalid previews are rejected and committed layouts clear transient yaw", () => {
  const {s,layout,arrow} = scene();
  for (const rotation of [NaN,Infinity,-181,181])
    assert.equal(s.previewObjectRotation(s.selected,rotation),false);
  assert.equal(s.previewObjectRotation({type:"device",id:"camera.missing"},45),false);
  assert.equal(s.previewObjectRotation({type:"furniture",id:"demo"},45),false);
  assert.equal(s.rotationPreview,undefined);
  s.previewObjectRotation(s.selected,90);
  s.setLayout(layout,s.catalog);
  assert.equal(s.rotationPreview,null);
  near(arrow()[1][0],100); near(arrow()[1][1],124);
  s.previewObjectRotation(s.selected,90);
  s.setSelection({type:"room",id:"demo-room"});
  assert.equal(s.rotationPreview,null);
});
