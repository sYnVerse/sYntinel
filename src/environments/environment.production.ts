export const environment = {
  production: true,

  /** Same origin as the SPA */
  outagesUrl: '/api/outages',

  /** Sentry browser DSN (leave empty until configured for production builds). */
  sentryDsn: '',
  sentryEnvironment: 'production',
  sentryRelease: '',
  sentryTracesSampleRate: 0.1,
};
