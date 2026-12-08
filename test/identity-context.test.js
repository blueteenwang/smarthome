const test = require("node:test"),
  assert = require("node:assert/strict");
const { IdentityContext } = require("../lib/identity-context");
test("identity is scoped, expiring and never resolved from voice alone or conflicting people", () => {
  let now = 100000;
  const allowed = new Set(["a", "b"]);
  const ctx = new IdentityContext({
    now: () => now,
    allowed: (id) => allowed.has(id),
  });
  const occupied = { value: "occupied", updatedAt: now, since: 90000 };
  ctx.observe({
    spaceId: "room",
    source: "voice",
    memberIds: ["a"],
    at: now,
    occupancySince: 90000,
  });
  assert.equal(ctx.resolve("room", occupied).status, "tentative");
  ctx.observe({
    spaceId: "room",
    source: "face",
    memberIds: ["a"],
    verified: true,
    at: now,
    occupancySince: 90000,
  });
  assert.equal(ctx.resolve("room", occupied).memberId, "a");
  assert.equal(ctx.resolve("other", occupied).memberId, null);
  ctx.observe({
    spaceId: "room",
    source: "voice",
    memberIds: ["b"],
    at: now,
    occupancySince: 90000,
  });
  assert.equal(ctx.resolve("room", occupied).status, "ambiguous");
  ctx.clear();
  ctx.observe({
    spaceId: "room",
    source: "face",
    memberIds: ["a"],
    verified: true,
    ambiguous: true,
    at: now,
    occupancySince: 90000,
  });
  assert.equal(ctx.resolve("room", occupied).status, "ambiguous");
  ctx.clear();
  ctx.observe({
    spaceId: "room",
    source: "manual",
    memberIds: ["a"],
    verified: true,
    at: now,
    occupancySince: 90000,
    ttlMs: 600000,
  });
  assert.equal(ctx.resolve("room", occupied).status, "confirmed");
  assert.equal(
    ctx.resolve("room", { ...occupied, since: 95000 }).status,
    "unknown",
  );
  assert.equal(
    ctx.observe({
      spaceId: "room",
      source: "face",
      memberIds: ["a"],
      at: now + 1,
    }),
    false,
  );
  ctx.observe({
    spaceId: "room",
    source: "face",
    memberIds: ["a"],
    verified: true,
    at: now,
    occupancySince: 90000,
  });
  allowed.delete("a");
  assert.equal(ctx.resolve("room", occupied).status, "unknown");
});
test("identity expires and vacancy clears evidence permanently", () => {
  let now = 100000;
  const ctx = new IdentityContext({ now: () => now });
  const o = { value: "occupied", updatedAt: now, since: 90000 };
  const add = () =>
    ctx.observe({
      spaceId: "room",
      source: "face",
      memberIds: ["a"],
      verified: true,
      at: now,
      occupancySince: 90000,
    });
  add();
  now += 21000;
  assert.equal(ctx.resolve("room", { ...o, updatedAt: now }).status, "unknown");
  add();
  ctx.resolve("room", { ...o, value: "vacant" });
  assert.equal(ctx.resolve("room", { ...o, updatedAt: now }).status, "unknown");
  add();
  assert.equal(
    ctx.resolve("room", { ...o, updatedAt: now + 1 }).status,
    "unknown",
  );
});

test('a pending face match is explained as face confirmation, not voice recognition',()=>{
 const ctx=new IdentityContext({now:()=>100000});ctx.observe({spaceId:'fixture',source:'face',memberIds:['fixture-a'],at:100000,verified:false,occupancySince:90000});
 const result=ctx.resolve('fixture',{value:'occupied',since:90000,updatedAt:100000});assert.equal(result.status,'tentative');assert.match(result.reason,/人脸/);assert.equal(result.reason.includes('声音'),false);
});
