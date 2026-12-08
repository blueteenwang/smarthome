/** State and brightness must both match; missing brightness is not success. */
function verifyLightTarget(entity, { service, params = {}, tolerance = 5 }) {
  if (!entity || !['on', 'off'].includes(entity.state)) return false;
  if (service === 'turn_off') return entity.state === 'off';
  if (service !== 'turn_on' || entity.state !== 'on') return false;
  const target = params.brightness != null ? Number(params.brightness) : params.brightness_pct != null ? Number(params.brightness_pct) * 255 / 100 : null;
  if (target === null) return true;
  const actual = entity.attributes?.brightness;
  return Number.isFinite(target) && typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - target) <= tolerance;
}
module.exports = { verifyLightTarget };
