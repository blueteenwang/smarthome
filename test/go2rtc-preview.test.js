const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { spawnRelayPreview } = require('../lib/adapters/go2rtc-preview');
async function until(check) {
  for (let i=0;i<100;i++) { if(check()) return; await new Promise(r=>setTimeout(r,10)); }
  throw Error('fixture deadline');
}
test('private relay shares one upstream, isolates management, fans out media and cleans up',async t=>{
  let clock=100000;t.mock.method(Date,'now',()=>clock);
  const calls=[];let server,configFile,audioFailures=0;
  const spawn=(command,args)=>{
    const child=Object.assign(new EventEmitter(),{pid:100+calls.length,stdout:new PassThrough(),stderr:new PassThrough(),kill(){
      if(this.killed)return;this.killed=true;if(command==='fixture-relay')server.close();
      setImmediate(()=>child.emit('close',0));
    }});
    calls.push({command,args,child});
    if(command==='fixture-relay'){
      configFile=args[1];const config=JSON.parse(fs.readFileSync(configFile));
      assert.deepEqual(config.app.modules,['rtsp','streams']);assert.equal(config.api.listen,'');
      assert.ok(config.rtsp.listen.startsWith('127.0.0.1:'));
      assert.equal(Object.keys(config.streams).length,1);
      assert.equal(fs.statSync(configFile).mode&0o777,0o600);
      assert.equal(fs.statSync(require('node:path').dirname(configFile)).mode&0o777,0o700);
      server=net.createServer(socket=>socket.end());server.listen(Number(config.rtsp.listen.split(':')[1]),'127.0.0.1');
    }
    return child;
  };
  const handle=spawnRelayPreview({spawn,url:'rtsp://camera.example.invalid/video',width:720,includeAudio:true,binary:'fixture-relay',onAudioUnavailable:()=>audioFailures++});
  t.after(()=>handle.kill());
  const video=[],audio=[];handle.stdout.on('data',b=>video.push(b));handle.stdio[3].on('data',b=>audio.push(b));
  await until(()=>calls.length===3);
  assert.equal(calls.filter(x=>x.command==='fixture-relay').length,1);
  calls[0].child.stdout.write('WRN error=timeout url=rtsp://USER:PASSWORD@camera.example.invalid/video');
  calls[0].child.stderr.write('WRN error=wrong user/pass url=rtsp://USER:PASSWORD@camera.example.invalid/video');
  assert.equal(handle.packetStatus().upstreamErrors.timeout,1);assert.equal(handle.packetStatus().upstreamErrors.authentication,1);assert.equal(JSON.stringify(handle.packetStatus()).includes('fixture-password'),false);
  assert.ok(calls.slice(1).every(x=>!x.args.some(a=>a.includes('example.invalid'))));
  assert.ok(calls.slice(1).every(x=>x.args[x.args.indexOf('-rtsp_transport')+1]==='tcp'));
  const jpeg=Buffer.from([255,216,1,2,255,217]);
  calls[1].child.stdout.write(jpeg);calls[1].child.stderr.write('corrupt fixture video');
  await new Promise(r=>setTimeout(r,250));assert.equal(handle.packetStatus().videoDecodeErrors,1);assert.equal(video.length,0,'late decoder diagnostics invalidate queued frames');
  clock+=6000;calls[1].child.stdout.write(jpeg);calls[2].child.stdout.write('fixture-audio');
  await until(()=>video.length>0);assert.deepEqual(Buffer.concat(video),jpeg);assert.equal(Buffer.concat(audio).toString(),'fixture-audio');
  calls[2].child.stderr.write('Invalid data found in fixture audio');await until(()=>audioFailures===1);
  assert.equal(handle.killed,false);assert.equal(calls[1].child.killed,undefined);
  const exited=new Promise(r=>handle.once('exit',r));handle.kill();await exited;
  assert.ok(calls.every(x=>x.child.killed));assert.equal(fs.existsSync(configFile),false);
});
test('stopping immediately does not start a relay or decoder',async()=>{
  let calls=0;const handle=spawnRelayPreview({spawn(){calls++;},url:'rtsp://camera.example.invalid/video',width:720,includeAudio:false,binary:'fixture-relay'});
  const exited=new Promise(r=>handle.once('exit',r));handle.kill();await exited;assert.equal(calls,0);
});
