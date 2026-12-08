// Reusable offline entry: structured inputs only; never uploads photos or controls devices.
const fs=require('node:fs'),{buildFamilyWorld}=require('../lib/family-world-model');
if(require.main===module){try{const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));const world=buildFamilyWorld(input);if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(world,null,2),{mode:0o600});else console.log(JSON.stringify(world,null,2));}catch{console.error('无法生成家庭上下文，请检查输入文件');process.exitCode=1;}}
