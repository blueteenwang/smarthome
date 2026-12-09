// Build a reviewable source-build starter from Git-controlled Docker inputs only.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
function controlledFiles(sourceDir){return cp.execFileSync('git',['ls-files','-z'],{cwd:sourceDir,encoding:'utf8'}).split('\0').filter(Boolean);}
function buildDockerStarter({sourceDir=path.resolve(__dirname,'..'),outputDir}={}){
 if(!outputDir)throw Error('Specify a new output directory');outputDir=path.resolve(outputDir);
 if(fs.existsSync(outputDir))throw Error('Output directory already exists; originals are never replaced');
 const files=controlledFiles(sourceDir),dockerfile=fs.readFileSync(path.join(sourceDir,'Dockerfile'),'utf8'),inputs=['Dockerfile','.dockerignore'];
 for(const line of dockerfile.split('\n'))if(/^COPY\s/.test(line)){const words=line.trim().split(/\s+/).slice(1,-1);if(words.some(x=>x.startsWith('-')||x.includes('*')||x.includes('..')||x.startsWith('/')))throw Error('Unsupported Docker COPY; review packaging inputs');inputs.push(...words.map(x=>x.replace(/^\.\//,'')));}
 const context=files.filter(file=>inputs.some(input=>file===input||file.startsWith(input+'/')));
 for(const input of inputs)if(!context.some(file=>file===input||file.startsWith(input+'/')))throw Error('Docker input is missing or not staged: '+input);
 if(context.some(file=>/(?:^|\/)(?:config\.json|\.env|runtime|snapshots|audio|backups|accounts\.json)(?:\/|$)/.test(file)))throw Error('Private runtime paths cannot enter the starter');
 const launcherPrefix='distribution/docker-starter/',launchers=files.filter(file=>file.startsWith(launcherPrefix));if(!launchers.length)throw Error('Starter launchers must be staged');
 for(const file of [...context,...launchers]){const stat=fs.lstatSync(path.join(sourceDir,file));if(!stat.isFile()||stat.isSymbolicLink())throw Error('Only reviewed regular source files may be packaged');}
 fs.mkdirSync(path.join(outputDir,'app'),{recursive:true});
 for(const file of context){const dest=path.join(outputDir,'app',file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(sourceDir,file),dest);fs.chmodSync(dest,fs.statSync(path.join(sourceDir,file)).mode&0o777);}
 for(const file of launchers){const dest=path.join(outputDir,file.slice(launcherPrefix.length));fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(sourceDir,file),dest);fs.chmodSync(dest,fs.statSync(path.join(sourceDir,file)).mode&0o777);}
 const manifest=[...context.map(file=>'app/'+file),...launchers.map(file=>file.slice(launcherPrefix.length))].sort().map(file=>({file,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(outputDir,file))).digest('hex')}));
 fs.writeFileSync(path.join(outputDir,'FILES.json'),JSON.stringify({format:'homesense-docker-starter-v1',build:'local-docker-build',files:manifest},null,2)+'\n');
 return {outputDir,fileCount:manifest.length};
}
if(require.main===module){try{console.log(JSON.stringify(buildDockerStarter({outputDir:process.argv[2]})));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={buildDockerStarter};
