const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RuntimeLedger } = require('../lib/runtime-ledger');

test('SQLite ledger stores indexed events and calculates a rolling quality window', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-ledger-'));
  const ledger = new RuntimeLedger(path.join(dir, 'runtime.sqlite'));
  const now = Date.now();
  ledger.appendEvents([
    { id: '1', type: 'command.verified', occurredAt: now, correlationId: 'a' },
    { id: '2', type: 'command.failed', occurredAt: now + 1, correlationId: 'b' },
    { id: '3', type: 'rule.observed', occurredAt: now + 2, correlationId: 'c' }
  ]);
  assert.equal(ledger.recentEvents({ limit: 2 })[0].id, '3');
  assert.equal(ledger.recentEvents({ type: 'command.failed' })[0].id, '2');
  const quality = ledger.qualityWindow(7, now + 3);
  assert.equal(quality.commandAttempts, 2);
  assert.equal(quality.verified, 1);
  assert.equal(quality.failed, 1);
  assert.equal(quality.observationMatches, 1);
  assert.equal(quality.verificationRate, 50);
  assert.equal(quality.failureRate, 50);
  ledger.close();
});

test('quality windows separate verified latency from completion and exclude future or ambiguous timings', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-window-'));const ledger=new RuntimeLedger(path.join(dir,'runtime.sqlite'));
  t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true});});
  const at=Date.now(), event=(id,type,offset,correlationId,payload={},causationId)=>({id,type,occurredAt:at+offset,correlationId,payload,causationId});
  ledger.appendEvents([
    event('matched','rule.matched',0,'multi'),
    event('request-a','command.requested',10,'multi',{entityId:'light.synthetic_a'}),
    event('dispatch-a','command.dispatched',20,'multi',{entityId:'light.synthetic_a'},'request-a'),
    event('request-b','command.requested',30,'multi',{entityId:'light.synthetic_b'}),
    event('verified-a','command.verified',60,'multi',{entityId:'light.synthetic_a'},'dispatch-a'),
    event('accepted-b','command.accepted_unverified',1030,'multi',{entityId:'light.synthetic_b'},'request-b'),
    event('failed-request','command.requested',40,'failure',{entityId:'light.synthetic_c'}),
    event('failed','command.failed',2040,'failure',{entityId:'light.synthetic_c'},'failed-request'),
    event('bad-request','command.requested',300,'negative',{entityId:'light.synthetic_d'}),
    event('negative','command.verified',250,'negative',{entityId:'light.synthetic_d'},'bad-request'),
    event('future','command.verified',6000,'future'),
    event('ambiguous1','command.requested',100,'ambiguous'),event('ambiguous2','command.requested',200,'ambiguous'),
    event('ambiguous3','command.accepted_unverified',4000,'ambiguous'),
  ]);
  const q=ledger.qualityWindow(7,at+5000);
  assert.equal(q.commandAttempts,5);assert.equal(q.metricBasis,'command-results');
  assert.equal(q.executionP95Ms,50);assert.equal(q.completionP95Ms,2000);assert.equal(q.stateToActionP95Ms,30);
});

test('run correction rate counts independent matching runs and never treats missing feedback as satisfaction', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-correction-'));const ledger=new RuntimeLedger(path.join(dir,'runtime.sqlite'));
  t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true});});const at=Date.now();
  assert.equal(ledger.qualityWindow(7,at).correctionRate,null);
  ledger.appendEvents([{id:'a1',type:'command.verified',occurredAt:at,correlationId:'a'},{id:'a2',type:'command.failed',occurredAt:at,correlationId:'a'},{id:'b',type:'command.accepted_unverified',occurredAt:at,correlationId:'b'}]);
  for(const [id,correlationId,correctedAt] of [['c1','a',at],['c2','a',at],['foreign','unmatched',at],['future','b',at+1]])ledger.saveCorrection({id,correlationId,correctedAt});
  const q=ledger.qualityWindow(7,at);assert.equal(q.corrections,3);assert.equal(q.executionRuns,2);assert.equal(q.correctedExecutionRuns,1);assert.equal(q.correctionRate,50);
  assert.equal(q.executionP95Ms,null);assert.equal(q.completionP95Ms,null);
});

test('causal dispatch timestamps must fall between request and terminal without removing result counts', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-quality-causal-time-'));const ledger=new RuntimeLedger(path.join(dir,'runtime.sqlite'));
  t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true});});const at=Date.now();
  for(const [name,requested,dispatched,terminal] of [['valid',0,20,50],['dispatch-after-terminal',0,200,100],['dispatch-before-request',100,50,300]]) {
    const body={entityId:'light.synthetic'};
    ledger.appendEvents([
      {id:name+'-request',type:'command.requested',occurredAt:at+requested,correlationId:name,payload:body},
      {id:name+'-dispatch',type:'command.dispatched',occurredAt:at+dispatched,correlationId:name,payload:body,causationId:name+'-request'},
      {id:name+'-verified',type:'command.verified',occurredAt:at+terminal,correlationId:name,payload:body,causationId:name+'-dispatch'},
    ]);
  }
  const q=ledger.qualityWindow(7,at+1000);assert.equal(q.commandAttempts,3);assert.equal(q.verified,3);assert.equal(q.executionP95Ms,50);assert.equal(q.completionP95Ms,50);
});

test('missing blank and non-string targets preserve result counts without causal latency', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-quality-invalid-target-'));
  const ledger = new RuntimeLedger(path.join(dir, 'runtime.sqlite'));
  t.after(() => { ledger.close(); fs.rmSync(dir, {recursive: true, force: true}); });
  const at = Date.now();
  const targets = [undefined, null, '', '   ', 42, {}, []];
  for (const [i, entityId] of targets.entries()) {
    for (const chain of ['direct', 'dispatch', 'legacy']) {
      const id = `synthetic-invalid-${i}-${chain}`;
      const e = (suffix, type, offset, causationId) => ({id: id + suffix, type, occurredAt: at + offset, correlationId: id, payload: {entityId}, causationId});
      ledger.appendEvents([
        e('-matched', 'rule.matched', 0),
        e('-request', 'command.requested', 10),
        ...(chain === 'dispatch' ? [e('-dispatch', 'command.dispatched', 20, id + '-request')] : []),
        e('-result', 'command.verified', 60, chain === 'legacy' ? undefined : id + (chain === 'dispatch' ? '-dispatch' : '-request')),
      ]);
    }
  }
  const quality = ledger.qualityWindow(7, at + 100);
  assert.equal(quality.commandAttempts, targets.length * 3);
  assert.equal(quality.verified, targets.length * 3);
  assert.equal(quality.executionP95Ms, null);
  assert.equal(quality.completionP95Ms, null);
  assert.equal(quality.stateToActionP95Ms, null);
});
