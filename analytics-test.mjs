// Deliberately scoped to an isolated diagnostic document; never imported by the home app.
export const validMeasurementId=value=>typeof value==='string'&&/^G-[A-Z0-9]{4,24}$/.test(value);
export function createAnalyticsTest({window:win,document:doc,onStatus=()=>{},onReady=()=>{},onRun=()=>{},timeoutMs=12000}={}) {
 let phase='idle',id=null,timer=null,eventTimer=null,sending=false,sequence=0;
 const status=text=>onStatus(text);
 const load=value=>{
  const next=String(value||'').trim().toUpperCase();
  if(!validMeasurementId(next)){status('请输入有效的 G- 开头衡量 ID。');return false;}
  if(phase!=='idle'){status('本页已加载或正在加载；如需更换 ID，请重新打开测试页。');return false;}
  if(win.gtag||win.dataLayer){status('检测到已有统计脚本，请在独立测试页重新开始。');return false;}
  phase='loading';id=next;onReady(false);status('正在加载 Google 测试代码…');
  win.dataLayer=[];win.gtag=function(){win.dataLayer.push(arguments);};
  win.gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  win.gtag('js',new Date());
  win.gtag('set',{page_location:'https://homesense.example/analytics-test',page_title:'HomeSense connection test',page_referrer:''});
  win.gtag('config',id,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,ignore_referrer:true,cookie_expires:0,debug_mode:true});
  const script=doc.createElement('script');script.async=true;script.referrerPolicy='no-referrer';script.src='https://www.googletagmanager.com/gtag/js?id='+id;
  const fail=()=>{if(phase!=='loading')return;phase='failed';win.clearTimeout(timer);script.remove();status('脚本加载失败或超时。请检查网络或拦截扩展，重新打开测试页后重试。');};
  script.onload=()=>{if(phase!=='loading')return;win.clearTimeout(timer);phase='ready';onReady(true);status('脚本加载成功。尚未确认数据上报，请点击发送测试事件。');};script.onerror=fail;
  timer=win.setTimeout(fail,timeoutMs);doc.head.append(script);return true;
 };
 const send=()=>{
  if(phase!=='ready'||sending)return false;
  let run;try{run=win.crypto.randomUUID().slice(0,8);}catch{run=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);}
  // This is a disposable diagnostic label, never an identity or security token.
  sending=true;onReady(false);const current=++sequence;onRun(run);status('已调用测试事件发送，正在等待浏览器处理；请在 GA4 核对编号。');
  const finish=()=>{if(current!==sequence||!sending)return;sending=false;win.clearTimeout(eventTimer);onReady(phase==='ready');status('浏览器处理结束；这不代表 GA 已接收。请在实时报告或 DebugView 核对测试编号。');};
  eventTimer=win.setTimeout(finish,5000);
  win.gtag('event','homesense_connectivity_test',{send_to:id,debug_mode:true,test_run:run,test_scope:'connection_only',page_location:'https://homesense.example/analytics-test',page_title:'HomeSense connection test',page_referrer:'',event_callback:finish,event_timeout:4000});return true;
 };
 const dispose=()=>{sequence++;phase='disposed';sending=false;win.clearTimeout(timer);win.clearTimeout(eventTimer);onReady(false);};
 return{load,send,dispose,get phase(){return phase;}};
}
if(typeof document!=='undefined'&&document.getElementById('ga-test-page')){
 const id=document.getElementById('measurement-id'),load=document.getElementById('load-ga'),send=document.getElementById('send-ga');
 const test=createAnalyticsTest({window,document,onStatus:text=>{document.getElementById('ga-status').textContent=text;},onReady:ready=>{send.disabled=!ready;},onRun:run=>{document.getElementById('ga-run').textContent='本次 test_run：'+run;}});
 try{id.value=sessionStorage.getItem('homesense.ga.test-id')||'';}catch{}
 load.onclick=()=>{if(test.load(id.value)){try{sessionStorage.setItem('homesense.ga.test-id',id.value.trim().toUpperCase());}catch{}load.disabled=true;id.disabled=true;}};send.onclick=()=>test.send();
 document.getElementById('reset-ga').onclick=()=>window.location.reload();
 window.addEventListener('pagehide',()=>test.dispose(),{once:true});window.addEventListener('pageshow',event=>{if(event.persisted)window.location.reload();});
}
