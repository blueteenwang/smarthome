import test from 'node:test';
import assert from 'node:assert/strict';
import {localKnowledgeLines} from '../home3d/household-context.mjs';
const scope={roomId:'synthetic-room',spaceId:'synthetic-space'};
const base={schemaVersion:1,state:'ready',scope,history:[],situations:[],tasks:[]};
test('optional context preserves existing UI and unavailable scopes do not leak records',()=>{
 assert.deepEqual(localKnowledgeLines(),[]);
 assert.match(localKnowledgeLines({...base,state:'unavailable'})[0],/暂不可用/);
 assert.match(localKnowledgeLines(base,{scope:{...scope,roomId:'other'}})[0],/空间已变化/);
});
test('observations and hypotheses remain distinct, bounded, and expired hypotheses disappear',()=>{
 const rows=localKnowledgeLines({...base,history:Array.from({length:20},()=>({summary:'<script>synthetic</script>'})),situations:[{summary:'old',expiresAt:1},{summary:'candidate',confidence:'high',expiresAt:20}],tasks:[{goal:'unsafe',executable:true},{goal:'observe',executable:false}]},{now:10,scope});
 assert.equal(rows.filter(s=>s.startsWith('观察记录：')).length,5);
 assert.ok(rows.some(s=>s.includes('<script>'))); // Returned text is inserted through existing textContent painter.
 assert.ok(rows.some(s=>s.includes('推断')&&s.includes('candidate')));
 assert.ok(!rows.some(s=>s.includes('old')||s.includes('unsafe')));
 assert.ok(rows.some(s=>s.includes('观察任务（不执行）')));
});

test('missing evidence and terminal records cannot appear as current judgments or waiting tasks',()=>{
 const rows=localKnowledgeLines({...base,situations:[{summary:'missing',expiresAt:100,validity:'missing-evidence',current:false}],tasks:[{goal:'done',executable:false,status:'completed',current:false},{goal:'missing-task',executable:false,current:false,validity:'missing-evidence'}]},{now:10,scope});
 assert.ok(!rows.some(s=>s.includes('missing')||s.includes('done')));
});
