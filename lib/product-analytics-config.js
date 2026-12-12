// Public developer-owned destination; product telemetry runs automatically without a browser setting.
const DEFAULT_MEASUREMENT_ID = 'G-RE6Z1KW91Z';
function productAnalyticsConfig(env = process.env) {
  const raw = env.HOMESENSE_GA_MEASUREMENT_ID === undefined ? DEFAULT_MEASUREMENT_ID : env.HOMESENSE_GA_MEASUREMENT_ID;
  const value = String(raw).trim().toUpperCase();
  return { measurementId: /^G-[A-Z0-9]{4,24}$/.test(value) ? value : '' };
}
function productAnalyticsMetadata(env = process.env, version = '0.3.1') {
  const environment = ['production','development','test','demo'].includes(env.HOMESENSE_ANALYTICS_ENV)
    ? env.HOMESENSE_ANALYTICS_ENV : ['development','test'].includes(env.NODE_ENV) ? env.NODE_ENV : 'production';
  const releaseChannel = ['stable','beta','dev','test'].includes(env.HOMESENSE_RELEASE_CHANNEL)
    ? env.HOMESENSE_RELEASE_CHANNEL : environment === 'production' ? 'stable' : environment === 'test' ? 'test' : 'dev';
  return {appVersion:/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]{1,48})?$/.test(version) ? version : '0.0.0',environment,releaseChannel};
}
function effectiveProductAnalyticsConfig(env = process.env, version = '0.3.1') {
  const metadata=productAnalyticsMetadata(env,version);
  const measurementId=metadata.environment==='production'?productAnalyticsConfig(env).measurementId:
    productAnalyticsConfig({HOMESENSE_GA_MEASUREMENT_ID:env.HOMESENSE_GA_TEST_MEASUREMENT_ID||''}).measurementId;
  return {measurementId,...metadata};
}
module.exports = { DEFAULT_MEASUREMENT_ID, productAnalyticsConfig, productAnalyticsMetadata, effectiveProductAnalyticsConfig };
