// Explicit container bootstrap. Importing this module never creates files or starts services.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
function exclusiveWrite(file,bytes){
 const temp=path.join(path.dirname(file),'.bootstrap-'+crypto.randomBytes(12).toString('hex'));
 const fd=fs.openSync(temp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL,0o600);
 try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 try{fs.linkSync(temp,file);return true;}catch(error){if(error.code!=='EEXIST')throw error;return false;}finally{fs.unlinkSync(temp);}
}
function privateToken(file,provided,min){
 if(provided){if(!(min===24?typeof provided==='string'&&provided.length>=24&&provided.length<=4096&&!/[\r\n\0]/.test(provided):new RegExp('^[A-Za-z0-9_-]{'+min+',256}$').test(provided)))throw Error('启动令牌格式无效，请检查部署环境设置');return provided;}
 exclusiveWrite(file,crypto.randomBytes(32).toString('base64url')+'\n');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{const stat=fs.fstatSync(fd);if(!stat.isFile()||(stat.mode&0o077))throw Error('启动令牌文件权限过宽，请仅授予运行用户读写权限');const token=fs.readFileSync(fd,'utf8').trim();if(!new RegExp('^[A-Za-z0-9_-]{'+min+',256}$').test(token))throw Error('启动令牌文件无效，请从私有备份恢复');return token;}finally{fs.closeSync(fd);}
}
function blankConfig(sourceDir){
 const clean=value=>Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([key])=>!key.startsWith('_')).map(([key,v])=>[key,clean(v)])):value;
 const config=clean(JSON.parse(fs.readFileSync(path.join(sourceDir,'config.json.example'),'utf8')));
 config.homeAssistant={url:'',token:''};config.camera={...config.camera,rtspUrl:''};config.audio={...config.audio,enabled:false};config.ai={...config.ai,apiKey:''};config.rooms=[];
 config.perception={...config.perception,enabled:false};config.voiceControl={...config.voiceControl,enabled:false};config.xiaoai={...config.xiaoai,enabled:false,defaultSpeaker:'',speakers:[]};config.automation={...config.automation,enabled:false,rules:[]};
 config.voice={...config.voice,qa:{...config.voice?.qa,enabled:false},naturalReply:{...config.voice?.naturalReply,enabled:false}};return config;
}
function prepareContainer({sourceDir=path.resolve(__dirname,'..'),env=process.env,log=()=>{}}={}){
 const next={...env},dataDir=path.resolve(next.HOMESENSE_DATA_DIR||path.join(sourceDir,'runtime')),configPath=path.resolve(next.HOMESENSE_CONFIG_PATH||path.join(sourceDir,'config','config.json'));
 fs.mkdirSync(dataDir,{recursive:true,mode:0o700});fs.mkdirSync(path.dirname(configPath),{recursive:true,mode:0o700});
 const createdConfig=fs.existsSync(configPath)?false:exclusiveWrite(configPath,JSON.stringify(blankConfig(sourceDir),null,2)+'\n');
 if(fs.lstatSync(configPath).isSymbolicLink()||!fs.statSync(configPath).isFile())throw Error('配置必须是独立文件，不能使用符号链接');
 const config=JSON.parse(fs.readFileSync(configPath,'utf8'));
 next.HOMESENSE_CONFIG_PATH=configPath;next.HOMESENSE_DATA_DIR=dataDir;next.HOMESENSE_HOST=next.HOMESENSE_HOST||config.server?.host||'0.0.0.0';
 next.HOMESENSE_ACCESS_TOKEN=privateToken(path.join(dataDir,'.access-token'),next.HOMESENSE_ACCESS_TOKEN||config.server?.accessToken,24);
 const accountFile=path.join(dataDir,'accounts.json');let initialized=false;
 if(fs.existsSync(accountFile)){const accounts=JSON.parse(fs.readFileSync(accountFile,'utf8'));if(!accounts||!Array.isArray(accounts.users))throw Error('账号文件格式无效，请恢复原有备份');initialized=accounts.users.length>0;}
 if(!initialized){next.HOMESENSE_SETUP_TOKEN=privateToken(path.join(dataDir,'.setup-token'),next.HOMESENSE_SETUP_TOKEN,32);if(next.HOMESENSE_SETUP_TOKEN===next.HOMESENSE_ACCESS_TOKEN)throw Error('初始化码必须与访问令牌不同');log('首次初始化码：'+next.HOMESENSE_SETUP_TOKEN);log('请在网页创建管理员时填写此码。管理员创建后，此码不再允许初始化。');}
 else delete next.HOMESENSE_SETUP_TOKEN;
 return {env:next,dataDir,configPath,createdConfig};
}
function main(){
 try{
  const prepared=prepareContainer({log:line=>console.log(line)}),child=spawn(process.execPath,[path.resolve(__dirname,'../server.js')],{env:prepared.env,stdio:'inherit'});
  for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));
  child.on('error',()=>{console.error('应用无法启动，请检查镜像运行环境');process.exitCode=1;});
  child.on('exit',(code,signal)=>{process.exitCode=typeof code==='number'?code:signal?1:0;});
 }catch{console.error('启动准备失败：请检查持久化目录权限、配置格式与令牌设置；现有数据未重置。');process.exitCode=1;}
}
if(require.main===module)main();
module.exports={prepareContainer,blankConfig};
