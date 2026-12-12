/** Observations expire by successful reads/events, never HA's stable-state last_updated. */
export const DEFAULT_MAX_AGE_MS = 60000;
function older(incoming, prior) {
  const next = Date.parse(incoming.last_updated), previous = Date.parse(prior?.last_updated);
  if (!Number.isFinite(next) || !Number.isFinite(previous)) return false;
  if (next !== previous) return next < previous;
  // HA timestamps carry microseconds. Date.parse keeps only milliseconds, so
  // compare the remaining fraction when an event races a catalog response.
  // Epoch milliseconds already normalize timezone offsets and second rollover.
  const remainder = value => typeof value === 'string'
    ? (value.match(/\.(\d+)(?:Z|[+-]\d{2}:?\d{2})$/i)?.[1] || '').slice(3)
    : '';
  const a = remainder(incoming.last_updated), b = remainder(prior?.last_updated);
  const digits = Math.max(a.length, b.length);
  return a.padEnd(digits, '0') < b.padEnd(digits, '0');
}
export function observeCatalog(incoming, { receivedAt = Date.now(), previous } = {}) {
  const sameSource = incoming.sourceRevision === previous?.sourceRevision;
  const priorById = new Map((sameSource ? previous?.devices || [] : []).map(d => [d.entity_id, d]));
  return { ...incoming, observation: { receivedAt, failedAt: null },
    devices: (incoming.devices || []).map(device => {
      const prior = priorById.get(device.entity_id);
      // A read started before an event may finish after it. Retain the newer event
      // and its observation clock, while accepting current directory metadata.
      return older(device, prior)
        ? { ...device, ...prior, space: device.space ?? prior.space, ...(Object.hasOwn(device,'deviceId')?{deviceId:device.deviceId}:{}), ...(Object.hasOwn(device,'coverSemantics')?{coverSemantics:device.coverSemantics}:{}) }
        : { ...prior, ...device, space: device.space ?? prior?.space, observationAt: receivedAt };
    }) };
}
export function observeDevice(catalog, device, { receivedAt = Date.now() } = {}) {
  return { ...catalog, devices: (catalog.devices || []).map(prior => prior.entity_id === device.entity_id
    ? older(device, prior) ? { ...prior, ...(Object.hasOwn(device,'deviceId')?{deviceId:device.deviceId}:{}), ...(Object.hasOwn(device,'coverSemantics')?{coverSemantics:device.coverSemantics}:{}) } : { ...prior, ...device, space: device.space ?? prior.space, observationAt: receivedAt }
    : prior) };
}
export function failObservation(catalog, { at = Date.now() } = {}) {
  return { ...catalog, observation: { ...catalog.observation, failedAt: at } };
}
function fresh(at, failedAt, now, age) {
  return Number.isFinite(at) && at <= now && now - at <= age && (!Number.isFinite(failedAt) || at > failedAt);
}
export function displayCatalog(source, { now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS } = {}) {
  const failedAt = source.observation?.failedAt;
  const globalFresh = fresh(source.observation?.receivedAt, failedAt, now, maxAgeMs);
  const devices = (source.devices || []).map(device => {
    const current = fresh(device.observationAt, failedAt, now, maxAgeMs);
    return { ...device, state: current ? device.state : 'unknown',
      stateObservation: { status: current ? 'fresh' : 'stale', confirmedAt: device.observationAt || null,
        ...(current ? {} : { lastKnownState: device.state }) } };
  });
  const count = devices.filter(d => d.stateObservation.status === 'fresh').length;
  const status = globalFresh ? 'fresh' : count > 0 ? 'partial' : 'stale';
  return { ...source, devices,
    spaces: (source.spaces || []).map(space => ({ ...space, occupancy: globalFresh ? space.occupancy : 'unknown' })),
    stateObservation: { status, confirmedAt: source.observation?.receivedAt || null, failedAt: failedAt || null } };
}
export function observationLabel(catalog, { live = false } = {}) {
  const state = catalog.stateObservation;
  if (!state?.confirmedAt) return '等待首次设备状态同步';
  const time = new Date(state.confirmedAt).toLocaleTimeString();
  if (state.status === 'stale') return '状态待确认 · 上次同步 ' + time;
  if (state.status === 'partial') return '部分状态待确认 · 上次完整同步 ' + time;
  return (live ? '事件连接在线' : '定时同步') + ' · 状态确认于 ' + time;
}
