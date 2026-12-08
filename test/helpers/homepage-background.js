const assert=require('node:assert/strict');
const vm=require('node:vm');
// Execute the production guarded callback and its real registration. Fixtures
// explicitly represent completed startup; tests may turn that gate off again.
function installBackgroundReaders(html,context){
 const callback=html.match(/^function pollBackgroundReaders\(\).*$/m)?.[0];
 const registration=html.match(/setInterval\(pollBackgroundReaders,15000\)/)?.[0];
 assert.ok(callback&&registration,'production background reader and registration must exist');
 context.startBackgroundReaders=Object.assign(()=>{},{started:true});
 vm.runInContext(callback+'\n'+registration,context);
}
module.exports={installBackgroundReaders};
