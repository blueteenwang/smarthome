// Test-only host clock and synthetic trusted coverage boundary. Never loaded by server.js.
const fs=require('node:fs'),path=require('node:path');
const fixtureFile=process.env.HOMESENSE_TEST_JOURNEY_FIXTURE;
if(!fixtureFile)throw Error('Synthetic journey fixture path required');
const state=()=>JSON.parse(fs.readFileSync(fixtureFile,'utf8'));
const RealDate=Date;
class FixtureDate extends RealDate{
 constructor(...args){super(...(args.length?args:[RealDate.now()+state().offsetMs]));}
 static now(){return RealDate.now()+state().offsetMs;}
}
globalThis.Date=FixtureDate;
const scope=require(path.resolve('lib/sensor-spatial-scope'));
const resolve=scope.resolveSensorSpatialScope;
scope.resolveSensorSpatialScope=(entity,context)=>{
 const proof=state().coverageProof;
 // The production resolver still validates the exact entity/room/geometry proof.
 // This explicitly simulated adapter is not a supported production proof writer.
 return resolve(entity,{...context,...(entity.entity_id==='binary_sensor.synthetic_journey_occupancy'&&proof?{coverageProof:proof}:{})});
};
