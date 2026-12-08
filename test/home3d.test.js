const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const M = require("../home-layout-model"),
  { createHomeLayoutStore } = require("../lib/services/home-layout-store"),
  { cleanDevice } = require("../lib/routes/home3d");
const room = () => ({
  id: "demo",
  name: "虚构空间",
  spaceId: "virtual-area",
  x: 3,
  z: 5,
  rotation: 35,
  height: 2.7,
  color: "#456789",
  points: [
    { x: 0, z: 0 },
    { x: 4, z: 0 },
    { x: 4, z: 3 },
    { x: 0, z: 3 },
  ],
  openings: [],
});
const layout = () => ({ ...M.empty(), rooms: [room()] });
test("3D coordinates round trip and concave polygons retain valid interior points", () => {
  const r = room(),
    p = { x: 1, z: 2 },
    back = M.worldToLocal(r, M.localToWorld(r, p));
  assert.ok(Math.abs(back.x - p.x) < 1e-9 && Math.abs(back.z - p.z) < 1e-9);
  const points = M.polygon([
    { x: 0, z: 0 },
    { x: 4, z: 0 },
    { x: 4, z: 1 },
    { x: 1, z: 1 },
    { x: 1, z: 4 },
    { x: 0, z: 4 },
  ]);
  assert.equal(M.area(points), 7);
  assert.ok(M.inside(M.interior(points), points));
  assert.equal(M.inside({ x: 2, z: 2 }, points), false);
});
test("3D geometry rejects crossing walls, duplicate areas and devices outside their room", () => {
  assert.throws(
    () =>
      M.polygon([
        { x: 0, z: 0 },
        { x: 3, z: 3 },
        { x: 0, z: 3 },
        { x: 3, z: 0 },
      ]),
    /自交/,
  );
  let x = layout();
  x.rooms.push({ ...room(), id: "second" });
  assert.throws(() => M.validate(x), /HA 空间/);
  x = layout();
  x.devices = [
    {
      entityId: "light.synthetic",
      roomId: "demo",
      x: 8,
      z: 1,
      y: 1,
      rotation: 0,
    },
  ];
  assert.throws(() => M.validate(x), /所属空间内/);
  x.devices[0].x = 1;
  x.devices[0].y = 3;
  assert.throws(() => M.validate(x), /高度/);
});
test("door and window validation prevents crossing corners and overlapping openings", () => {
  const x = layout();
  x.rooms[0].openings = [{ wall: 0, type: "door", offset: 0, width: 0.9 }];
  assert.throws(() => M.validate(x), /墙边/);
  x.rooms[0].openings[0].offset = 0.5;
  assert.equal(M.validate(x).rooms[0].openings.length, 1);
  x.rooms[0].openings.push({ wall: 0, type: "window", offset: 0.55, width: 1 });
  assert.throws(() => M.validate(x), /重叠/);
});
test("automatic placement only uses explicit spatial evidence and preserves edited coordinates", () => {
  const catalog = {
    devices: [
      {
        entity_id: "light.synthetic",
        space: { id: "virtual-area", provenance: "ha-area" },
      },
      {
        entity_id: "cover.synthetic",
        space: { registryId: "virtual-area", provenance: "manual" },
      },
      {
        entity_id: "fan.guessed",
        space: { id: "virtual-area", provenance: "name-inference" },
      },
      { entity_id: "switch.unbound" },
    ],
  };
  const result = M.autoPlace(layout(), catalog);
  assert.equal(result.added, 2);
  for (const d of result.layout.devices)
    assert.ok(M.inside(d, result.layout.rooms[0].points));
  result.layout.devices[0].x = 0.75;
  assert.equal(M.autoPlace(result.layout, catalog).layout.devices[0].x, 0.75);
  assert.equal(M.autoPlace(result.layout, catalog).added, 0);
});
test("private layout survives restart and rejects stale writers without losing data", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "home3d-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let store = createHomeLayoutStore({ dataDir: dir });
  store.load();
  assert.equal(store.get().revision, 0);
  const saved = store.save(layout(), 0);
  assert.equal(saved.revision, 1);
  assert.throws(
    () => store.save(layout(), 0),
    (e) => e.status === 409,
  );
  store = createHomeLayoutStore({ dataDir: dir });
  store.load();
  assert.deepEqual(store.get(), saved);
  const copy = store.get();
  copy.rooms[0].name = "changed";
  assert.equal(store.get().rooms[0].name, "虚构空间");
  assert.equal(
    fs.statSync(path.join(dir, "home3d-data/layout.json")).mode & 0o777,
    0o600,
  );
  fs.writeFileSync(path.join(dir, "home3d-data/layout.json"), "corrupt");
  store.load();
  assert.throws(() => store.get(), /备份恢复/);
  assert.throws(() => store.save(layout(), 1), /备份恢复/);
});
test("private plan uploads reject invalid formats, dangerous dimensions and path traversal", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "home3d-image-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createHomeLayoutStore({ dataDir: dir });
  store.load();
  assert.throws(() => store.upload(Buffer.from("not an image")), /PNG/);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
    "base64",
  );
  const image = store.upload(png);
  assert.deepEqual(store.image(image.id), png);
  assert.throws(() => store.image("../../config.json"), /标识/);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(999999, 16);
  assert.throws(() => store.upload(huge), /尺寸/);
  const x = layout();
  x.plan = {
    imageId: image.id,
    x: 0,
    z: 0,
    width: 10,
    depth: 8,
    rotation: 0,
    opacity: 0.8,
  };
  assert.equal(store.save(x, 0).plan.imageId, image.id);
});
test("3D device catalog excludes HA secrets, image URLs and network attributes", () => {
  const d = cleanDevice({
    entity_id: "light.synthetic",
    state: "on",
    attributes: {
      friendly_name: "虚构灯",
      brightness: 125,
      access_token: "synthetic-secret",
      entity_picture: "/private/image",
      ip_address: "private-network",
      url: "private-url",
    },
  });
  assert.deepEqual(Object.keys(d.attributes).sort(), [
    "brightness",
    "friendly_name",
  ]);
  assert.equal(JSON.stringify(d).includes("synthetic-secret"), false);
});

test("3D placement excludes auxiliary entities and retains hidden choices across saves and later synchronization", () => {
  const space = { id: "virtual-area", provenance: "ha-area" };
  const devices = [
    {
      entity_id: "light.synthetic_main",
      attributes: { friendly_name: "虚构 LED 灯带" },
      space,
    },
    {
      entity_id: "light.synthetic_indicator",
      attributes: { friendly_name: "虚构指示灯" },
      space,
    },
    { entity_id: "switch.synthetic_backlight", space },
    { entity_id: "switch.synthetic_socket", space },
    { entity_id: "sensor.synthetic_temperature", space },
    { entity_id: "switch.synthetic_config", entity_category: "config", space },
  ];
  const result = M.autoPlace(layout(), { devices });
  assert.equal(result.added, 2);
  assert.deepEqual(
    result.layout.devices.map((d) => d.entityId),
    ["light.synthetic_main", "switch.synthetic_socket"],
  );
  const next = result.layout;
  next.devices = next.devices.filter(
    (d) => d.entityId !== "switch.synthetic_socket",
  );
  next.hiddenDevices = ["switch.synthetic_socket"];
  const saved = M.validate(JSON.parse(JSON.stringify(next)));
  assert.equal(M.autoPlace(saved, { devices }).added, 0);
  assert.deepEqual(saved.hiddenDevices, ["switch.synthetic_socket"]);
  assert.throws(
    () => M.validate({ ...saved, hiddenDevices: "invalid" }),
    /隐藏设备/,
  );
  assert.throws(
    () => M.validate({ ...saved, hiddenDevices: ["invalid"] }),
    /隐藏设备/,
  );
  // An explicit manual placement overrides the hidden choice during validation.
  saved.devices.push({
    entityId: "switch.synthetic_socket",
    roomId: "demo",
    x: 1,
    z: 1,
    y: 0.35,
    rotation: 0,
  });
  assert.deepEqual(M.validate(saved).hiddenDevices, []);
});

test("property edits separate area association from automatic placement and preserve manual display choices", () => {
  const original = layout();
  const next = M.updateProperty(
    original,
    { type: "room", id: "demo" },
    "spaceId",
    "virtual-second",
  );
  assert.equal(next.rooms[0].spaceId, "virtual-second");
  assert.equal(next.devices.length, 0);
  assert.equal(original.rooms[0].spaceId, "virtual-area");
  const placed = M.updateProperty(
    next,
    { type: "device", id: "sensor.synthetic" },
    "roomId",
    "demo",
  );
  assert.equal(placed.devices[0].featured, true);
  assert.equal(M.validate(placed).devices[0].featured, true);
  assert.throws(
    () =>
      M.updateProperty(
        placed,
        { type: "device", id: "sensor.synthetic" },
        "x",
        70,
      ),
    /所属空间/,
  );
  assert.equal(placed.devices[0].x, 2);
});

test("architectural furnishing stays in an interior rectangle for concave rooms and preserves editable settings", () => {
  const r = room();
  r.name = "虚构卧室";
  assert.equal(M.roomKind(r), "none");
  assert.equal(M.roomPurpose(r), "bedroom");
  r.decor = {kind:"bedroom"};
  assert.equal(M.roomKind(r), "bedroom");
  const zone = M.furnishingZone(r);
  assert.ok(zone);
  for (const x of [-1, 1])
    for (const z of [-1, 1])
      assert.ok(
        M.inside(
          {
            x: zone.x + (x * zone.width) / 2,
            z: zone.z + (z * zone.depth) / 2,
          },
          r.points,
        ),
      );
  r.points = [
    { x: 0, z: 0 },
    { x: 5, z: 0 },
    { x: 5, z: 1.6 },
    { x: 2, z: 1.6 },
    { x: 2, z: 5 },
    { x: 0, z: 5 },
  ];
  const concave = M.furnishingZone(r);
  assert.ok(concave);
  for (let x = -0.5; x <= 0.5; x += 0.1)
    for (let z = -0.5; z <= 0.5; z += 0.1)
      assert.ok(
        M.inside(
          {
            x: concave.x + x * concave.width,
            z: concave.z + z * concave.depth,
          },
          r.points,
        ),
      );
  const original = layout();
  const next = M.updateProperty(
    original,
    { type: "room", id: "demo" },
    "decor.kind",
    "bedroom",
  );
  const turned = M.updateProperty(
    next,
    { type: "room", id: "demo" },
    "decor.rotation",
    90,
  );
  assert.equal(M.validate(turned).rooms[0].decor.rotation, 90);
  assert.equal(M.roomKind(turned.rooms[0]), "bedroom");
  assert.equal(original.rooms[0].decor, undefined);
  assert.throws(
    () =>
      M.updateProperty(next, { type: "room", id: "demo" }, "decor.scale", 5),
    /家具比例/,
  );
  assert.equal(
    M.roomKind({ ...r, name: "待确认空间 1", decor: undefined }),
    "none",
  );
});

test("furnishing settings persist through the private layout store and a restart", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "furnishing-store-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const store = createHomeLayoutStore({ dataDir });
  store.load();
  const next = layout();
  next.rooms[0].decor = {
    kind: "study",
    rotation: 90,
    x: 0.1,
    z: -0.1,
    scale: 0.8,
  };
  store.save(next, 0);
  const reopened = createHomeLayoutStore({ dataDir });
  reopened.load();
  assert.deepEqual(
    reopened.get().rooms[0].decor,
    M.validate(next).rooms[0].decor,
  );
  assert.equal(reopened.get().devices.length, 0);
});

test("furniture CRUD, materials and device aliases round trip without modifying HA identities", (t) => {
  const original = layout();
  let next = M.setFurniture(original, "demo::custom_fixture", {
    model: "washer",
    name: "虚构洗衣机",
    x: 2,
    z: 1.5,
    rotation: 0,
    scale: 1,
  });
  next = M.updateProperty(
    next,
    { type: "furniture", id: "demo::custom_fixture" },
    "name",
    "虚构新名称",
  );
  next = M.updateProperty(
    next,
    { type: "furniture", id: "demo::custom_fixture" },
    "rotation",
    90,
  );
  next = M.updateProperty(
    next,
    { type: "room", id: "demo" },
    "decor.floor",
    "walnut",
  );
  next = M.updateProperty(
    next,
    { type: "room", id: "demo" },
    "decor.wallColor",
    "#ece4d7",
  );
  assert.equal(next.rooms[0].decor.items[0].name, "虚构新名称");
  assert.equal(next.rooms[0].decor.items[0].rotation, 90);
  assert.equal(next.rooms[0].decor.floor, "walnut");
  assert.equal(original.rooms[0].decor, undefined);
  next = M.updateProperty(
    next,
    { type: "device", id: "light.synthetic" },
    "roomId",
    "demo",
  );
  next = M.updateProperty(
    next,
    { type: "device", id: "light.synthetic" },
    "name",
    "虚构展示名称",
  );
  assert.equal(next.devices[0].entityId, "light.synthetic");
  assert.equal(next.devices[0].name, "虚构展示名称");
  assert.throws(
    () => M.setFurniture(next, "demo::custom_fixture", { x: 50, z: 50 }),
    /所属空间/,
  );
  assert.throws(
    () => M.setFurniture(next, "demo::custom_fixture", { scale: 10 }),
    /家具比例/,
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "furniture-crud-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createHomeLayoutStore({ dataDir: dir });
  store.load();
  store.save(next, 0);
  const reopened = createHomeLayoutStore({ dataDir: dir });
  reopened.load();
  assert.deepEqual(reopened.get().rooms[0].decor, next.rooms[0].decor);
  assert.equal(reopened.get().devices[0].name, "虚构展示名称");
  const hidden = M.setFurniture(next, "demo::custom_fixture", { hidden: true });
  assert.equal(hidden.rooms[0].decor.items[0].hidden, true);
  assert.equal(next.rooms[0].decor.items[0].hidden, false);
});

test("rebuilding matched rooms preserves custom furniture and materials and parks outlying objects",()=>{
  let original=layout();
  original=M.setFurniture(original,'demo::custom_fixture',{model:'chair',name:'虚构椅子',x:3.5,z:2,rotation:15,scale:1});
  original=M.updateProperty(original,{type:'room',id:'demo'},'decor.floor','walnut');
  const replacement={...room(),id:'replacement',points:[{x:0,z:0},{x:2,z:0},{x:2,z:3},{x:0,z:3}]};
  const result=M.rebuildRoomLayout(original,[replacement]);
  assert.equal(result.layout.rooms[0].decor.floor,'walnut');
  assert.equal(result.layout.rooms[0].decor.items[0].name,'虚构椅子');
  assert.equal(result.layout.rooms[0].decor.items[0].hidden,true);
  assert.equal(result.parkedFurniture,1);
  assert.equal(original.rooms[0].decor.items[0].hidden,false);
});

test("recommended automatic placement preserves device styling and respects previous hiding",()=>{
  const initial=layout();
  const catalog={devices:[
    {entity_id:'switch.synthetic_socket',space:{id:'virtual-area',provenance:'ha-area'}},
    {entity_id:'switch.synthetic_indicator',attributes:{friendly_name:'虚构指示灯'},space:{id:'virtual-area',provenance:'ha-area'}},
    {entity_id:'sensor.synthetic_diagnostic',space:{id:'virtual-area',provenance:'ha-area'}}
  ]};
  let next=M.autoPlace(initial,catalog).layout;
  assert.equal(next.devices.length,1);
  next=M.updateProperty(next,{type:'device',id:'switch.synthetic_socket'},'appearance.model','fridge');
  next=M.updateProperty(next,{type:'device',id:'switch.synthetic_socket'},'appearance.color','#aaccee');
  const again=M.autoPlace(next,catalog);
  assert.equal(again.added,0);
  assert.deepEqual(again.layout.devices[0].appearance,{type:'fridge',style:'standard',material:'default',color:'#aaccee'});
  assert.equal(M.deviceAppearanceModel(again.layout.devices[0].appearance),'fridge');
  assert.equal(Object.hasOwn(again.layout.devices[0].appearance,'model'),false);
  assert.equal(again.layout.devices[0].entityId,'switch.synthetic_socket');
  const removed={...next,devices:[],hiddenDevices:['switch.synthetic_socket']};
  assert.equal(M.autoPlace(removed,catalog).added,0);
  assert.throws(()=>M.updateProperty(next,{type:'device',id:'switch.synthetic_socket'},'appearance.model','unsupported'),/外观类型无效/);
  const reset=M.updateProperty(next,{type:'device',id:'switch.synthetic_socket'},'appearance',null);
  assert.equal(reset.devices[0].appearance,undefined);
});

test('explicit device visibility survives validation and manual position edits stop later inference from moving it', () => {
  const source = layout();
  source.devices = [{entityId:'light.synthetic',roomId:'demo',x:1,z:1,y:1,rotation:0,featured:false,inferredPosition:true}];
  assert.equal(M.validate(source).devices[0].featured, false);
  for (const [key,value] of [['x',1.2],['z',1.2],['y',1.2],['rotation',45],['roomId','demo']]) {
    const edited = M.updateProperty(source,{type:'device',id:'light.synthetic'},key,value);
    assert.equal(edited.devices[0].inferredPosition, undefined, key);
    assert.equal(edited.devices[0].featured, false);
    assert.equal(source.devices[0].inferredPosition, true, 'editing is immutable');
  }
  const styled = M.updateProperty(source,{type:'device',id:'light.synthetic'},'appearance.color','#abcdef');
  assert.equal(styled.devices[0].inferredPosition, true, 'style edit alone does not assert a known position');
  assert.throws(()=>M.updateProperty(source,{type:'device',id:'light.synthetic'},'x',80),/所属空间/);
  assert.equal(source.devices[0].inferredPosition,true);
});
