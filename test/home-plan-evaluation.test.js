const test = require("node:test"),
  assert = require("node:assert/strict");
const { evaluateHomePlan } = require("../lib/home-plan-evaluation");
const rectangle = (name, x0, y0, x1, y1) => ({
  name,
  polygon: [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ],
});
test("spatial evaluation separates naming from geometry and fails shifted outlines", () => {
  const reference = { regions: [rectangle("虚构房间", 100, 100, 400, 400)] };
  const perfect = evaluateHomePlan(reference, reference.regions, { size: 128 });
  assert.equal(perfect.passed, true);
  assert.equal(perfect.meanIoU, 1);
  const shifted = evaluateHomePlan(
    reference,
    [rectangle("虚构房间", 600, 600, 900, 900)],
    { size: 128 },
  );
  assert.equal(shifted.nameRecall, 1);
  assert.equal(shifted.meanIoU, 0);
  assert.equal(shifted.passed, false);
  assert.equal(shifted.geometryPassed, 0);
});
test("spatial evaluation exposes fragmented rooms and invalid merging", () => {
  const reference = { regions: [rectangle("虚构房间", 100, 100, 900, 900)] };
  const split = evaluateHomePlan(
    reference,
    [
      rectangle("虚构房间", 100, 100, 500, 900),
      rectangle("虚构房间碎片", 500, 100, 900, 900),
    ],
    { size: 128 },
  );
  assert.equal(split.fragmented.length, 1);
  assert.equal(split.passed, false);
  const two = {
    regions: [
      rectangle("虚构甲", 100, 100, 450, 900),
      rectangle("虚构乙", 550, 100, 900, 900),
    ],
  };
  const merged = evaluateHomePlan(
    two,
    [rectangle("虚构甲", 100, 100, 900, 900)],
    { size: 128 },
  );
  assert.equal(merged.merged.length, 1);
  assert.deepEqual(merged.missing, ["虚构乙"]);
  assert.equal(merged.passed, false);
});
test("spatial evaluation counts duplicate names, missing labels and independent area consistency", () => {
  const reference = {
    printedTotalArea: 20,
    regions: [
      { ...rectangle("虚构甲", 100, 100, 400, 400), printedArea: 10 },
      { ...rectangle("虚构乙", 600, 600, 900, 900), printedArea: 10 },
    ],
  };
  const r = evaluateHomePlan(
    reference,
    [reference.regions[0], reference.regions[0]],
    { size: 128 },
  );
  assert.equal(r.duplicateCount, 1);
  assert.equal(r.areaConsistent, true);
  assert.equal(r.printedAreaSum, 20);
  assert.equal(r.passed, false);
  assert.throws(
    () =>
      evaluateHomePlan(reference, [
        {
          name: "invalid",
          polygon: [
            [0, 0],
            [5000, 0],
            [0, 1],
          ],
        },
      ]),
    /坐标/,
  );
});
test('one prediction cannot satisfy two references sharing the same printed name',()=>{
 const a=rectangle('Synthetic room',50,50,250,250),b=rectangle('Synthetic room',600,600,850,850);
 const result=evaluateHomePlan({regions:[a,b]},[a],{size:64});
 assert.equal(result.nameRecall,.5);assert.equal(result.matchedNames,1);assert.equal(result.missing.length,1);assert.equal(result.duplicateCount,0);assert.equal(result.details.filter(detail=>detail.found).length,1);
});
test('same-name references match globally by geometry, independent of prediction order',()=>{
 const refs=[rectangle('Synthetic room',50,50,250,250),rectangle('Synthetic room',350,350,550,550),rectangle('Synthetic room',700,700,950,950)].map((region,i)=>({...region,id:'ref-'+i}));
 const preds=[refs[2],refs[0],refs[1]].map(region=>({...region,id:'prediction-'+region.id}));
 const forward=evaluateHomePlan({regions:refs},preds,{size:64}),backward=evaluateHomePlan({regions:[...refs].reverse()},[...preds].reverse(),{size:64});
 for(const result of [forward,backward]){assert.equal(result.nameRecall,1);assert.equal(result.meanIoU,1);assert.equal(result.duplicateCount,0);assert.equal(result.passed,true);assert.equal(new Set(result.details.map(detail=>detail.predictionId)).size,3)}
 const mapping=result=>Object.fromEntries(result.details.map(detail=>[detail.referenceId,detail.predictionId]));assert.deepEqual(mapping(forward),mapping(backward));
});
test('an extra compatible same-name prediction is counted as exactly one duplicate',()=>{
 const refs=[rectangle('Synthetic room',50,50,250,250),rectangle('Synthetic room',600,600,850,850)];
 const result=evaluateHomePlan({regions:refs},[...refs,rectangle('Synthetic room',300,300,400,400)],{size:64});assert.equal(result.nameRecall,1);assert.equal(result.meanIoU,1);assert.equal(result.duplicateCount,1);assert.equal(result.details.reduce((sum,detail)=>sum+detail.duplicates,0),1);assert.equal(result.passed,false);
});
test('global assignment maximizes compatible names before IoU and can reassign an alias shared by two references',()=>{
 const a={...rectangle('Synthetic alpha',50,50,250,250),aliases:['Synthetic shared']},b={...rectangle('Synthetic beta',600,600,850,850),aliases:['Synthetic shared']};
 const result=evaluateHomePlan({regions:[a,b]},[rectangle('Synthetic shared',50,50,250,250),rectangle('Synthetic alpha',600,600,850,850)],{size:64});
 assert.equal(result.nameRecall,1);assert.equal(result.duplicateCount,0);assert.equal(result.details[0].predictedName,'Synthetic alpha');assert.equal(result.details[1].predictedName,'Synthetic shared');assert.equal(result.meanIoU,0);
});
test('bounded dense matching handles sixty compatible references without reusing predictions',()=>{
 const regions=Array.from({length:60},(_,i)=>({...rectangle('Synthetic shared',10+i*10,100,15+i*10,500),id:'ref-'+i}));
 const result=evaluateHomePlan({regions},[...regions].reverse().map(region=>({...region,id:'prediction-'+region.id})),{size:32});assert.equal(result.matchedNames,60);assert.equal(result.duplicateCount,0);assert.equal(new Set(result.details.map(detail=>detail.predictionId)).size,60);
});
test('same-name assignment chooses the largest total IoU rather than greedily consuming the best first edge',()=>{
 const refs=[{...rectangle('Synthetic room',0,100,500,900),id:'left'},{...rectangle('Synthetic room',500,100,1000,900),id:'right'}];
 const preds=[{...rectangle('Synthetic room',100,100,800,900),id:'spanning'},{...rectangle('Synthetic room',0,100,240,900),id:'left-only'}];
 const result=evaluateHomePlan({regions:refs},preds,{size:100});assert.equal(result.nameRecall,1);assert.equal(result.details[0].predictionId,'left-only');assert.equal(result.details[1].predictionId,'spanning');assert.ok(result.meanIoU>.4);
});
