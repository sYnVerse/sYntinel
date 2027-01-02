export const environment = {
  production: false,

  /**
   * `/api/outages` — dev: proxied to Wrangler dev (`proxy.conf.json`); prod: same path.
   */
  outagesUrl: '/api/outages',

  /** Sentry browser DSN (leave empty in committed config to avoid unintended events in CI/E2E). */
  sentryDsn: '',
  sentryEnvironment: 'development',
  sentryRelease: '',
  sentryTracesSampleRate: 1.0,
};
