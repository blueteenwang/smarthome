const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('ui-integration.js', 'utf8');
function fixture({modal = null, childModal = null, block = false} = {}) {
  const calls = [], focus = [], root = {dataset:{view:'settings'}};
  const heading = {setAttribute:(...args)=>focus.push(args),focus:options=>focus.push(options)};
  const context = vm.createContext({URL,location:{origin:'http://synthetic.example'},document:{documentElement:root,querySelector:()=>modal,getElementById:()=>heading},showView:(view,options)=>{calls.push({view,options});if(!block)root.dataset.view=view}});
  vm.runInContext(source.slice(source.indexOf('  function embeddedDestination('), source.indexOf('  function frame('))+'\nglobalThis.navigate = navigateEmbeddedApp;', context);
  return {calls,focus,go(url){let prevented=false;const handled=context.navigate({preventDefault(){prevented=true}}, {querySelector:()=>childModal},new URL(url,'http://synthetic.example'));return {handled,prevented}}};
}
test('embedded account history and console links navigate the parent app rather than nesting an iframe',()=>{
  for(const [url,view,tab] of [['/#automations/history','automations','history'],['/','home',null],['/#home/devices','spaces',null]]){
    const f=fixture();assert.deepEqual(f.go(url),{handled:true,prevented:true});assert.equal(f.calls.length,1);assert.equal(f.calls[0].view,view);assert.equal(f.calls[0].options.automationTab,tab);assert.equal(f.focus.length,2);
  }
  assert.match(source,/if \(navigateEmbeddedApp\(e, doc, route\)\) return;/);
});
test('embedded escape allowlist does not accept external URLs, protocol changes, unknown hashes or query routes',()=>{
  for(const url of ['https://synthetic.example/#automations/history','http://other.example/','javascript:alert(1)','/#unknown','/?runId=private#automations/history','/account#care-experience','/#__proto__']){
    const f=fixture();assert.deepEqual(f.go(url),{handled:false,prevented:false});assert.equal(f.calls.length,0);assert.equal(f.focus.length,0);
  }
});
test('navigation cannot bypass an open task or steal focus after an existing leave guard refuses',()=>{
  for(const key of ['modal','childModal']){
    let focused=0;const f=fixture({[key]:{focus(){focused++}}});assert.deepEqual(f.go('/#automations/history'),{handled:true,prevented:true});assert.equal(f.calls.length,0);assert.equal(f.focus.length,0);assert.equal(focused,1);
  }
  const f=fixture({block:true});f.go('/#automations/history');assert.equal(f.calls.length,1);assert.equal(f.focus.length,0);
});
function accountFixture({modal=null,block=false,src='/account'}={}){
 const calls=[],focus=[],root={dataset:{view:'home'}},account={src,getAttribute(){return this.src},focus:options=>focus.push(options)};
 const context=vm.createContext({URL,location:{origin:'http://synthetic.example'},document:{documentElement:root,querySelector:selector=>selector==='iframe[data-account-frame]'?account:modal},openSetting:key=>{calls.push(key);if(!block)root.dataset.view='settings'}});
 vm.runInContext(source.slice(source.indexOf('  function accountDestination('),source.indexOf('  function frame('))+'\nglobalThis.navigate=navigateAccountLink;',context);
 return{account,calls,focus,go(url,extra={}){let prevented=false;return{handled:context.navigate({preventDefault(){prevented=true},...extra},{querySelector:()=>null},new URL(url,'http://synthetic.example')),get prevented(){return prevented}}}};
}
test('exact account run links preserve their context in the single settings frame from parent or embedded pages',()=>{
 const f=accountFixture();const result=f.go('/account?runId=synthetic-run:one#care-experience');assert.equal(result.handled,true);assert.equal(result.prevented,true);assert.equal(f.account.src,'/account?runId=synthetic-run%3Aone#care-experience');assert.deepEqual(f.calls,['account']);assert.equal(f.focus.length,1);
 f.go('/account#care-experience');assert.equal(f.account.src,'/account#care-experience');
 assert.match(source,/if \(navigateAccountLink\(e, doc, route\)\) return;/);assert.match(source,/navigateAccountLink\(event, document, new URL\(link.href, location.origin\)\)/);
});
test('account routing never strips or promotes duplicate, extra, malformed, foreign or unknown contexts',()=>{
 for(const url of ['/account?runId=one&runId=two#care-experience','/account?runId=one&memberId=other#care-experience','/account?runId=%2Fsecret#care-experience','/account?runId=#care-experience','/account?runId=one#unknown','/account?runId=one','https://other.example/account?runId=one#care-experience','/account?spaceId=other#member-presence']){
  const f=accountFixture();const result=f.go(url);assert.equal(result.handled,false,url);assert.equal(result.prevented,false,url);assert.equal(f.account.src,'/account');assert.equal(f.calls.length,0);
 }
});
test('account context changes respect active tasks, an existing leave guard and modified browser clicks',()=>{
 let focused=0;const f=accountFixture({modal:{focus(){focused++}}});assert.equal(f.go('/account?runId=one#care-experience').handled,true);assert.equal(f.account.src,'/account');assert.equal(f.calls.length,0);assert.equal(focused,1);
 const guarded=accountFixture({block:true});guarded.go('/account?runId=one#care-experience');assert.equal(guarded.account.src,'/account');assert.equal(guarded.focus.length,0);
 for(const extra of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},{button:1},{defaultPrevented:true}]){const f=accountFixture();assert.equal(f.go('/account?runId=one#care-experience',extra).handled,false);assert.equal(f.calls.length,0);}
});
