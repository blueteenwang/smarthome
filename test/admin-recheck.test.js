const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminRecheck}=require('../lib/admin-recheck');

test('recheck requires the same live admin and rejects logout, expiry, disabled or changed actor',()=>{
 let current={id:'synthetic-admin',role:'admin'};
 const recheck=createAdminRecheck({accounts:{session:()=>current},security:{localOnly:true}});
 const req={headers:{}},principal=Object.freeze({id:'synthetic-admin',role:'admin'});
 assert.equal(recheck(req,principal),true);
 for(const changed of [null,{id:principal.id,role:'member'},{id:'synthetic-other-admin',role:'admin'}]){current=changed;assert.equal(recheck(req,principal),false);}
 current=principal;assert.equal(recheck(req,{id:principal.id,role:'member'}),false);assert.equal(recheck(req,{role:'admin'}),false);
 const unavailable=createAdminRecheck({accounts:{session(){throw Error('synthetic-private-error');}},security:{}});
 assert.equal(unavailable(req,principal),false);
});

test('legacy mode revalidates actual token even on localhost and cannot authenticate empty credentials',()=>{
 const security={localOnly:true,accessToken:'synthetic-only-token-1234567890'};
 const recheck=createAdminRecheck({accounts:{session(){throw Error('legacy must not depend on user session');}},security});
 const actor={id:'legacy-admin',role:'admin'},req={headers:{authorization:'Bearer '+security.accessToken}};
 assert.equal(recheck(req,actor),true);
 assert.equal(recheck({headers:{}},actor),false);
 security.accessToken='synthetic-rotated-token-12345678';assert.equal(recheck(req,actor),false);
 req.headers.authorization='Basic '+Buffer.from('synthetic:'+security.accessToken).toString('base64');assert.equal(recheck(req,actor),true);
 security.accessToken='';assert.equal(recheck({headers:{}},actor),false);assert.equal(recheck({headers:{authorization:'Bearer '}},actor),false);
});
