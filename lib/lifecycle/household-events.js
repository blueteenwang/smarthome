// Explicit startup composition. No subscriptions or work occur on import.
function startHouseholdEvents({config, definitions, runtime, engine, care,
  homeState, spatial, quality, careCycles, situationEvents, startHaRealtime, cameraSpatial, voice, learning}) {
  const releases = [], release = value => { if (typeof value === 'function') releases.push(value); };
  careCycles?.recover();
  engine.load();
  release(definitions.subscribe(() => {
    engine.refreshDefinitions(); care.refreshDefinitions();
    careCycles?.invalidate('authorization-changed');
  }));
  release(runtime.onPause(() => {
    learning?.wake();
    definitions.invalidateLightingGrants('common-pause');
    careCycles?.invalidate('common-pause');
  }));
  release(homeState.subscribe(event => runtime.observe(event)));
  release(homeState.subscribe(event => engine.handleStateEvent(event)));
  release(homeState.subscribe((event, state) => spatial.observe(event, state)));
  release(homeState.subscribe(event => quality.observe(event)));
  release(homeState.subscribe(event => care.onEvent(event)));
  if (careCycles) release(homeState.subscribe(event => careCycles.observe(event)));
  if (situationEvents) release(homeState.subscribe(event => situationEvents.observe(event)));
  if (config.perception?.enabled === false) homeState.invalidateModelPerception();
  runtime.start(); care.start(); startHaRealtime(); cameraSpatial.start();
  learning?.start();
  if (config.voiceControl?.enabled === true && config.perception?.enabled !== false) voice.start();
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    for (const close of releases.reverse()) { try { close(); } catch {} }
  };
}
module.exports = {startHouseholdEvents};
