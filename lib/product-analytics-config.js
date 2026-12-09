// Public developer-owned destination; collection still requires browser opt-in.
const DEFAULT_MEASUREMENT_ID = 'G-RE6Z1KW91Z';
function productAnalyticsConfig(env = process.env) {
  const raw = env.HOMESENSE_GA_MEASUREMENT_ID === undefined ? DEFAULT_MEASUREMENT_ID : env.HOMESENSE_GA_MEASUREMENT_ID;
  const value = String(raw).trim().toUpperCase();
  return { measurementId: /^G-[A-Z0-9]{4,24}$/.test(value) ? value : '' };
}
module.exports = { DEFAULT_MEASUREMENT_ID, productAnalyticsConfig };
