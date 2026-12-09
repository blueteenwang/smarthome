// CI-only: disposable container, synthetic configuration, no household services.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'homesense-smoke-'));
const name = 'homesense-smoke-' + process.pid;
const docker = args => execFileSync('docker', args, { encoding: 'utf8', timeout: 120000 });
async function main() {
  for (const dir of ['config', 'runtime', 'snapshots', 'audio']) {
    fs.mkdirSync(path.join(root, dir)); fs.chmodSync(path.join(root, dir), 0o777);
  }
  const config = JSON.parse(fs.readFileSync(path.resolve('config.json.example')));
  config.homeAssistant = { url: 'http://127.0.0.1:9', token: 'synthetic' };
  config.camera.rtspUrl = '';
  config.audio.enabled = false;
  config.perception = { ...(config.perception || {}), enabled: false };
  config.voiceControl = { ...(config.voiceControl || {}), enabled: false };
  config.ai.baseUrl = 'http://127.0.0.1:9/v1/chat/completions';
  fs.writeFileSync(path.join(root, 'config/config.json'), JSON.stringify(config));
  const mountArgs = ['config', 'runtime', 'snapshots', 'audio'].flatMap(dir => ['-v', path.join(root, dir) + ':/app/' + dir]);
  const start = () => docker(['run', '-d', '--name', name, '--network', 'none', ...mountArgs,
    '-e', 'HOMESENSE_DATA_DIR=/app/runtime', '-e', 'HOMESENSE_CONFIG_PATH=/app/config/config.json', 'homesense:test']);
  async function ready() {
    for (let attempt = 0; attempt < 30; attempt++) {
      try { const result = JSON.parse(docker(['exec', name, 'curl', '-fsS', 'http://127.0.0.1:8090/healthz'])); if (result.status === 'ok') return; } catch {}
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error('Container did not become ready');
  }
  try {
    start(); await ready();
    docker(['exec', name, 'node', '-e', "require('./lib/atomic-json').writeJsonAtomic(process.env.HOMESENSE_CONFIG_PATH, JSON.parse(require('fs').readFileSync(process.env.HOMESENSE_CONFIG_PATH)))"]);
    docker(['stop', name]); docker(['rm', name]);
    const offlineProbe = phase => docker(['run', '--rm', '--network', 'none', ...mountArgs,
      '-e', 'HOMESENSE_DATA_DIR=/app/runtime', '-e', 'HOMESENSE_CONFIG_PATH=/app/config/config.json',
      '--entrypoint', 'node', 'homesense:test', 'scripts/container-smoke-state.js', phase]);
    offlineProbe('--seed');
    start(); await ready();
    docker(['stop', name]); docker(['rm', name]);
    offlineProbe('--verify');
    // A second disposable container starts from empty persistent named volumes.
    const fresh=name+'-onboarding',volumes=[fresh+'-config',fresh+'-runtime'];
    try {
      docker(['run','-d','--name',fresh,'--network','none','-v',volumes[0]+':/app/config','-v',volumes[1]+':/app/runtime','-e','HOMESENSE_HOST=0.0.0.0','-e','HOMESENSE_DATA_DIR=/app/runtime','-e','HOMESENSE_CONFIG_PATH=/app/config/config.json','-e','HOMESENSE_GA_MEASUREMENT_ID=','homesense:test']);
      let prepared=false;
      for(let attempt=0;attempt<30;attempt++){try{const value=JSON.parse(docker(['exec',fresh,'curl','-fsS','http://127.0.0.1:8090/healthz']));if(value.status==='ok'){prepared=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,1000));}
      if(!prepared)throw Error('Fresh container was not ready');
      docker(['exec',fresh,'node','scripts/container-onboarding-smoke.js','--create']);docker(['restart',fresh]);
      for(let attempt=0;attempt<30;attempt++){try{docker(['exec',fresh,'curl','-fsS','http://127.0.0.1:8090/healthz']);break;}catch{if(attempt===29)throw Error('Restarted onboarding container was not ready');await new Promise(resolve=>setTimeout(resolve,1000));}}
      docker(['exec',fresh,'node','scripts/container-onboarding-smoke.js','--verify']);
      console.log('Empty-volume container onboarding and restart verified');
    }finally{try{docker(['rm','-f',fresh]);}catch{}for(const volume of volumes)try{docker(['volume','rm',volume]);}catch{}}
    console.log('Container recreation preserved disabled perception, usage rows, common pause and interrupted run without execution grants');
  } finally {
    try { docker(['rm', '-f', name]); } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
