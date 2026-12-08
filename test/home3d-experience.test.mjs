import test from "node:test";
import assert from "node:assert/strict";
import Model from "../home-layout-model.js";
import { visiblePlacements, catalogPage } from "../home3d/display-policy.mjs";
import { reconcileSave } from "../home3d/display-policy.mjs";
const role = Model.displayRole;
test("legacy auxiliary placements are hidden without losing their coordinates; featured placements remain visible", () => {
  const catalog = {
    devices: [
      { entity_id: "light.synthetic_main" },
      { entity_id: "sensor.synthetic_power" },
      { entity_id: "switch.synthetic_backlight" },
    ],
  };
  const layout = {
    devices: catalog.devices.map((d) => ({
      entityId: d.entity_id,
      x: 1,
      z: 2,
    })),
  };
  const before = JSON.stringify(layout);
  assert.equal(visiblePlacements(layout, catalog, false, role).length, 1);
  assert.equal(visiblePlacements(layout, catalog, true, role).length, 3);
  assert.equal(JSON.stringify(layout), before);
  layout.devices[1].featured = true;
  assert.equal(visiblePlacements(layout, catalog, false, role).length, 2);
});
test("device catalog pagination reaches all matching entities beyond the old 120 item cutoff", () => {
  const catalog = {
    devices: Array.from({ length: 233 }, (_, i) => ({
      entity_id: "light.synthetic_" + i,
      space: { id: i % 2 ? "virtual-a" : "virtual-b" },
    })),
  };
  const layout = { devices: [{ entityId: "light.synthetic_231" }] };
  let result = catalogPage({ layout, catalog, role, limit: 40 });
  assert.equal(result.total, 233);
  assert.equal(result.items.length, 40);
  assert.equal(result.remaining, 193);
  result = catalogPage({ layout, catalog, role, limit: 240 });
  assert.equal(result.items.length, 233);
  assert.equal(result.remaining, 0);
  result = catalogPage({
    layout,
    catalog,
    role,
    query: "  SYNTHETIC_231  ",
    spaceId: "virtual-a",
    placement: "placed",
  });
  assert.equal(result.total, 1);
  assert.equal(
    catalogPage({ layout, catalog, role, query: "missing" }).total,
    0,
  );
  assert.equal(
    catalogPage({ layout, catalog, role, placement: "unplaced" }).total,
    232,
  );
});
test("auxiliary switches are not promoted to household primary devices by domain alone", () => {
  for (const friendly_name of [
    "虚构电机反向",
    "虚构防闪烁模式",
    "虚构麦克风静音",
    "虚构自动屏幕亮度",
  ])
    assert.equal(
      role({ entity_id: "switch.synthetic", attributes: { friendly_name } }),
      "auxiliary",
    );
  assert.equal(
    role({
      entity_id: "switch.synthetic_socket",
      attributes: { friendly_name: "虚构插座" },
    }),
    "primary",
  );
});
test("save response cannot overwrite edits made while the network request was pending", () => {
  const submitted = { revision: 2, name: "虚构草稿", rooms: [] };
  const current = { ...submitted, name: "虚构新修改" };
  const saved = { ...submitted, revision: 3 };
  const result = reconcileSave(current, submitted, saved);
  assert.equal(result.changedDuringSave, true);
  assert.equal(result.layout.name, current.name);
  assert.equal(result.layout.revision, 3);
  assert.equal(result.saved.name, submitted.name);
  assert.equal(
    reconcileSave(submitted, submitted, saved).changedDuringSave,
    false,
  );
});

test("overlapping room labels prioritize the selected room without hiding distant labels", async () => {
  const { unclutterLabels } = await import("../home3d/display-policy.mjs");
  const items = [
    { id: "a", x: 100, y: 100, width: 90, visible: true },
    { id: "b", x: 110, y: 100, width: 90, visible: true },
    { id: "c", x: 300, y: 100, width: 90, visible: true },
    { id: "d", x: 500, y: 100, width: 90, visible: false },
  ];
  assert.deepEqual([...unclutterLabels(items, "b")], ["b", "c"]);
});

test("camera framing fits every bounding corner on desktop and narrow screens", async () => {
  const { frameCamera } = await import("../home3d/display-policy.mjs");
  const corners = [];
  for (const x of [-6, 6])
    for (const z of [-9, 9])
      for (const y of [0, 2.7]) corners.push({ x, y, z });
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  for (const aspect of [0.55, 1, 3.1])
    for (const [top, overview] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const f = frameCamera(corners, aspect, 38, top, overview);
      for (const p of corners) {
        const v = {
          x: p.x - f.target.x,
          y: p.y - f.target.y,
          z: p.z - f.target.z,
        };
        const depth = f.distance - dot(v, f.direction);
        const projectedX = Math.abs(dot(v, f.right)) /
          (depth * Math.tan((38 * Math.PI) / 360) * aspect);
        const projectedY = Math.abs(dot(v, f.up)) /
          (depth * Math.tan((38 * Math.PI) / 360));
        const portraitOverview = overview && aspect < 0.8;
        assert.ok(depth > 0, "every corner must be in front of the camera");
        assert.ok(projectedX < 1 && projectedY < 1,
          "every corner must remain strictly within the screen");
        assert.ok(projectedX <= (portraitOverview ? 0.90001 : 0.80001));
        assert.ok(projectedY <= (portraitOverview ? 0.88001 : 0.78001));
      }
    }
});
test('a room lists linked air conditioning and offline fans even before placement, without changing the saved layout', async()=>{
 const {devicesForRoom}=await import('../home3d/display-policy.mjs');
 const layout={devices:[{entityId:'light.synthetic',roomId:'room-a',x:1,z:2}],hiddenDevices:['switch.synthetic_hidden']};
 const room={id:'room-a',spaceId:'area-a'};
 const catalog={devices:[{entity_id:'light.synthetic',attributes:{}},{entity_id:'climate.synthetic',space:{registryId:'area-a'},attributes:{}},{entity_id:'fan.synthetic',state:'unavailable',space:{id:'area-a'},attributes:{}},{entity_id:'switch.synthetic_hidden',space:{id:'area-a'},attributes:{}}]};
 const before=JSON.stringify(layout),rows=devicesForRoom(layout,catalog,room,role);
 assert.deepEqual(rows.map(r=>r.id),['light.synthetic','climate.synthetic','fan.synthetic']);
 assert.equal(rows[1].placement,undefined);assert.equal(rows[2].device.state,'unavailable');assert.equal(JSON.stringify(layout),before);
});
test('browse mode displays linked unplaced devices as schematic positions without overwriting hidden choices or saved coordinates',async()=>{
 const {displayPlacements}=await import('../home3d/display-policy.mjs');
 const spaces=[{id:'virtual-a',name:'演示空间'}],base=Model.schematic(spaces);
 const layout={...base,hiddenDevices:['switch.synthetic_hidden']};
 const catalog={devices:[{entity_id:'climate.synthetic',space:{registryId:'virtual-a'},attributes:{}},{entity_id:'fan.synthetic',space:{id:'virtual-a'},attributes:{}},{entity_id:'switch.synthetic_hidden',space:{id:'virtual-a'},attributes:{}}]};
 const before=JSON.stringify(layout);
 const rows=displayPlacements(layout,catalog,{role,autoPlace:Model.autoPlace});
 assert.deepEqual(rows.map(r=>r.entityId),['climate.synthetic','fan.synthetic']);
 assert.ok(rows.every(r=>r.inferredPosition));
 assert.equal(displayPlacements(layout,catalog,{role,autoPlace:Model.autoPlace,editing:true}).length,0);
 assert.equal(JSON.stringify(layout),before);
});
