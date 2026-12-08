const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { createLocalBiometrics } = require("../lib/services/local-biometrics");
test("local matching requires repeated face evidence and rejects unknown, multiple and near ties", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bio-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let at = 10000,
    count = 1,
    vector = Array.from({ length: 128 }, (_, i) => (i === 0 ? 1 : 0));
  const bio = createLocalBiometrics({
    dataDir: dir,
    now: () => at,
    extract: async (kind) => ({
      kind,
      count,
      vector,
      engine: "fixture",
      duration: 5,
    }),
  });
  const bytes = Buffer.alloc(2000);
  await bio.enroll("a", "face", bytes);
  let r = await bio.recognize("face", bytes, ["a"], "room");
  assert.equal(r.verified, false);
  at += 2000;
  r = await bio.recognize("face", bytes, ["a"], "room");
  assert.equal(r.verified, true);
  count = 2;
  r = await bio.recognize("face", bytes, ["a"], "room");
  assert.equal(r.ambiguous, true);
  assert.deepEqual(r.memberIds, []);
  count = 1;
  await bio.enroll("b", "face", bytes);
  r = await bio.recognize("face", bytes, ["a", "b"], "room");
  assert.deepEqual(r.memberIds, []);
  await bio.enroll("a", "voice", bytes);
  at += 2000;
  r = await bio.recognize("voice", bytes, ["a"], "room");
  assert.equal(r.verified, false);
  bio.clear("a", "face");
  assert.equal(bio.count("a", "face"), 0);
  assert.equal(
    fs
      .readdirSync(path.join(dir, "member-features"))
      .some((f) => /\.image|\.wav/.test(f)),
    false,
  );
});

test('invalid stored vectors do not produce a match and enrollment rollback preserves earlier samples',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bio-rollback-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const vector=Array.from({length:128},(_,i)=>i===0?1:0);const bio=createLocalBiometrics({dataDir:dir,extract:async kind=>({kind,count:1,engine:'fixture',vector})});
 await bio.enroll('fixture','face',Buffer.alloc(2000));const result=await bio.enroll('fixture','face',Buffer.alloc(2000));assert.equal(bio.count('fixture','face'),2);result.rollback();assert.equal(bio.count('fixture','face'),1);
 const {cosine}=require('../lib/services/local-biometrics');assert.equal(cosine([NaN,1],[1,1]),-1);
});
