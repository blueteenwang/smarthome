// Public developer-owned destination; product telemetry runs automatically without a browser setting.
const DEFAULT_MEASUREMENT_ID = 'G-RE6Z1KW91Z';
function productAnalyticsConfig(env = process.env) {
  const raw = env.HOMESENSE_GA_MEASUREMENT_ID === undefined ? DEFAULT_MEASUREMENT_ID : env.HOMESENSE_GA_MEASUREMENT_ID;
  const value = String(raw).trim().toUpperCase();
  return { measurementId: /^G-[A-Z0-9]{4,24}$/.test(value) ? value : '' };
}
module.exports = { DEFAULT_MEASUREMENT_ID, productAnalyticsConfig };
