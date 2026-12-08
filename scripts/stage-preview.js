#!/usr/bin/env node
// Explicit local-only staging; requiring this CLI does not read or write files.
const { stagePreview, verifyPreview } = require('../lib/preview-bundle');
function main(argv = process.argv.slice(2)) {
  const [command, ...args] = argv, values = {};
  if (!['stage', 'verify'].includes(command) || args.length % 2) throw Error('Use stage --source-dir ROOT --target-dir NEW_OUTSIDE_ROOT, or verify --bundle-dir BUNDLE');
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!['--source-dir', '--target-dir', '--bundle-dir'].includes(flag) || Object.hasOwn(values, flag) || !value || value.startsWith('--')) throw Error('Invalid explicit preview arguments');
    values[flag] = value;
  }
  if (command === 'stage' && (Object.keys(values).length !== 2 || !values['--source-dir'] || !values['--target-dir']) ||
    command === 'verify' && (Object.keys(values).length !== 1 || !values['--bundle-dir'])) throw Error('Invalid arguments for preview command');
  return command === 'stage' ? stagePreview({ sourceDir: values['--source-dir'], targetDir: values['--target-dir'] }) : verifyPreview({ bundleDir: values['--bundle-dir'] });
}
if (require.main === module) {
  try { process.stdout.write(JSON.stringify(main()) + '\n'); }
  catch (error) { process.stderr.write('Local preview failed: ' + (error.code ? 'filesystem operation could not complete' : error.message) + '\n'); process.exitCode = 1; }
}
module.exports = { main };
