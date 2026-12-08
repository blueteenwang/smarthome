const {createMediaPreview}=require('../media-preview');

// Observe only bytes from an already-authorized proxy connection. No network,
// disk, background task or image decoding is performed by this adapter.
function createHaCameraObservation({sourceKey,now=Date.now,maxFrameBytes=2*1024*1024,maxEntities=8,maxStreams=16}={}){
  const entries=new Map(),streams=new Set();
  let generation=0,currentKey;
  function reset(){
    generation++;
    for(const stream of streams){stream.active=false;stream.parser?.reset()}
    streams.clear();entries.clear();
  }
  function sync(){
    const key=sourceKey();
    if(key!==currentKey){reset();currentKey=key}
    return key;
  }
  function empty(){return {source:'ha',supported:false,reason:'not_observed',activeStreams:0,running:false,healthy:false,completeFrames:0,frameAgeMs:null,lastFrameAt:null,observedFps:0,bufferedBytes:0,rejectedFrames:0}}
  const noop={push(){},close(){}};
  function open(entity,key,contentType){
    if(sync()!==key||!/^camera\.[a-zA-Z0-9_]+$/.test(entity)||streams.size>=maxStreams)return noop;
    let entry=entries.get(entity);
    if(!entry){
      if(entries.size>=maxEntities){
        const unused=[...entries].find(([,value])=>value.streams.size===0);
        if(!unused)return noop;
        entries.delete(unused[0]);
      }
      entry={streams:new Set(),latest:null,count:0,supported:false};entries.set(entity,entry);
    }
    if(![...entry.streams].some(stream=>stream.supported)){
      // A new effective JPEG observation epoch starts after the last
      // supported stream ended, even if an unsupported proxy remains open.
      entry.latest=null;entry.count=0;entry.supported=false;
    }
    const supported=/^(multipart\/x-mixed-replace|image\/jpeg)(?:\s*;|\s*$)/i.test(String(contentType||''));
    const stream={entry,active:true,generation,supported,parser:supported?createMediaPreview({now,maxFrameBytes}):null};
    entry.supported=supported||entry.supported;entry.streams.add(stream);streams.add(stream);
    function current(){sync();return stream.active&&stream.generation===generation&&currentKey===key}
    return {
      push(chunk){
        if(!current()||!stream.parser)return;
        for(const jpeg of stream.parser.push(chunk)){
          // Arrival order owns the common latest frame. Closing a stream never
          // selects one of the other streams' older cached images.
          const at=now();entry.latest={jpeg:Buffer.from(jpeg),at};entry.count++;
        }
      },
      close(){
        if(!stream.active)return;
        stream.active=false;stream.parser?.reset();entry.streams.delete(stream);streams.delete(stream);
        if(![...entry.streams].some(other=>other.supported)){
          entry.latest=null;entry.count=0;entry.supported=false;
        }
      },
    };
  }
  function status(entity){
    sync();const entry=entries.get(entity);if(!entry)return empty();
    const active=[...entry.streams],supportedActive=active.some(stream=>stream.supported),age=entry.latest?now()-entry.latest.at:null;
    const healthy=supportedActive&&age!==null&&age>=0&&age<=3000;
    // Measure one current upstream, not the sum of browser connections.
    // Do not deduplicate JPEG bytes: a static scene still has a real frame rate.
    const measured=active.filter(stream=>stream.supported).map(stream=>stream.parser.stats())
      .filter(stats=>stats.frameAgeMs!==null).sort((a,b)=>a.frameAgeMs-b.frameAgeMs)[0];
    return {source:'ha',supported:active.length?supportedActive:entry.supported,
      reason:!active.length?'stream_closed':!supportedActive?'unsupported_content_type':!entry.latest?'waiting_frame':healthy?'observing':'stale_frame',
      activeStreams:active.length,running:active.length>0,healthy,completeFrames:entry.count,frameAgeMs:age,lastFrameAt:entry.latest?.at??null,
      observedFps:healthy?(measured?.observedFps||0):0,
      bufferedBytes:active.reduce((sum,stream)=>sum+(stream.parser?.stats().bufferedBytes||0),0),
      rejectedFrames:active.reduce((sum,stream)=>sum+(stream.parser?.stats().rejectedFrames||0),0)};
  }
  function read(entity){
    const state=status(entity);if(!state.healthy)return null;
    const latest=entries.get(entity).latest;
    return {jpeg:Buffer.from(latest.jpeg),at:latest.at,healthy:true};
  }
  return {open,read,status,reset};
}
module.exports={createHaCameraObservation};
