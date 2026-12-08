const test = require('node:test'), assert = require('node:assert/strict'), {EventEmitter}=require('node:events'), {PassThrough}=require('node:stream');
const {spawnPacketPreview}=require('../lib/adapters/rtsp-packet-preview');
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(options={}) {
  const processes=[];
  const handle=spawnPacketPreview({url:'rtsp://camera.example.invalid/Sms=1.unicast',width:720,includeAudio:true,...options,
    spawn(command,args,{stdio}) {
      const p=Object.assign(new EventEmitter(),{pid:100+processes.length,exitCode:null,killed:false,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),stdio:stdio.map(()=>new PassThrough()),kill(){this.killed=true;queueMicrotask(()=>{this.exitCode=0;this.emit('close',0)});}});
      processes.push({command,args,p});return p;
    }});
  return {handle,processes};
}
test('metadata session fully closes before the live packet session starts; all children stop together', async () => {
  const f=fixture();assert.equal(f.processes.length,1);
  assert.equal(f.processes[0].command,'ffprobe');
  f.processes[0].p.stdout.write(JSON.stringify({streams:[{index:0,codec_type:'video',codec_name:'h264'},{index:1,codec_type:'audio',codec_name:'aac',profile:'LC',sample_rate:'16000',channels:1}]}));
  f.processes[0].p.exitCode=0;f.processes[0].p.emit('close',0);
  assert.equal(f.processes.length,3);
  assert.equal(f.processes[1].command,'ffmpeg');
  assert.equal(f.processes[2].command,'ffprobe');
  const output=[];f.handle.stdout.on('data', b=>output.push(b));
  f.processes[1].p.stdout.write(Buffer.from('synthetic jpeg'));
  assert.equal(Buffer.concat(output).toString(),'synthetic jpeg');
  let exits=0;f.handle.on('exit',()=>exits++);
  f.handle.kill();await tick();
  assert.equal(f.processes[1].p.killed,true);assert.equal(f.processes[2].p.killed,true);
  assert.equal(exits,1);assert.equal(f.handle.exitCode,0);
});
test('unsupported video never opens a second RTSP session and exits for the legacy fallback', async () => {
  const f=fixture();let error='';f.handle.stderr.on('data', b=>error+=b);
  f.processes[0].p.stdout.write(JSON.stringify({streams:[{codec_type:'video',codec_name:'hevc'}]}));
  f.processes[0].p.exitCode=0;f.processes[0].p.emit('close',0);await tick();
  assert.equal(f.processes.length,1);assert.equal(f.handle.exitCode,1);assert.match(error,/unsupported_codec/);
});
