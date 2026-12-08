/** Compatibility projection only: a mode never creates or widens a grant. */
function automationMode(kind, definition, { enabled = true, blocked = false } = {}) {
  let mode = 'off';
  if (definition && enabled && !definition.archived) {
    if (kind === 'rule' && definition.enabled === true)
      mode = definition.dryRun === false ? 'auto' : 'suggest';
    if (kind === 'lighting') {
      if (definition.mode === 'observe') mode = 'suggest';
      if (definition.mode === 'execute') mode = 'auto';
    }
  }
  return {
    mode,
    canEvaluate: mode !== 'off' && !blocked,
    canExecute: mode === 'auto' && !blocked,
  };
}
module.exports = { automationMode };
