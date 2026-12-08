/* Presentation only: source setup and permissions remain in the existing settings flows. */
(function(root,factory){const policy=factory();root.HomeOnboarding=policy;if(typeof module==='object'&&module.exports)module.exports=policy;})(typeof globalThis==='object'?globalThis:this,function(){
 function presentation({haConfig=null,restAt=null,live=false,cameraKind='unknown',hasCameraFrame=false,spaces=0,now=Date.now()}={}){
  const configured=haConfig&&typeof haConfig.url==='string'&&typeof haConfig.hasToken==='boolean'?Boolean(haConfig.url.trim()&&haConfig.hasToken):null;
  const restFresh=Number.isFinite(restAt)&&now>=restAt&&now-restAt<=30000;
  const connected=live===true&&restFresh,readable=restFresh;
  const cameraAvailable=hasCameraFrame||['ready','slow','snapshot','stale','recovering'].includes(cameraKind);
  const hideCamera=cameraKind==='unconfigured';
  const action=(id,label)=>({id,label});
  if(connected||readable)return {state:connected?'ready':'rest-ready',hideCamera,visible:hideCamera&&spaces===0,title:'家庭设备已接入',description:connected?'按空间查看设备和家中的变化。':'设备状态可同步，实时推送正在恢复。',actions:[action('space',spaces?'进入空间':'设置空间'),action('camera','添加摄像头（可选）')]};
  if(configured===false)return {state:'unconfigured',hideCamera,visible:true,title:cameraAvailable?'连接家庭设备':'连接你的家',description:cameraAvailable?'画面可以独立使用；连接 Home Assistant 后，可在空间中控制设备。':'连接 Home Assistant，按空间查看和控制设备。摄像头可稍后添加。',actions:[action('connect','连接 Home Assistant'),...(!cameraAvailable?[action('camera','添加摄像头（可选）')]:[]),action('space','创建空间')]};
  if(configured===true)return {state:'unverified',hideCamera,visible:true,title:'家庭连接待确认',description:'已保存 Home Assistant 连接，正在等待可用的设备状态。',actions:[action('connect','检查家庭连接'),...(!cameraAvailable?[action('camera','添加摄像头（可选）')]:[])]};
  return {state:'unknown',hideCamera,visible:hideCamera,title:'家庭连接待确认',description:'暂未读到连接信息，可以重试；现有空间和画面不受影响。',actions:[action('retry','重新读取'),action('space','进入空间')]};
 }
 return {presentation};
});
