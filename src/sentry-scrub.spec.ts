import { describe, expect, it } from 'vitest';
import { scrubBreadcrumb, scrubEvent, scrubSpan } from './sentry-scrub';
import { resolveCronMonitorSlug, resolveServerSentryRelease } from './workers';

const SAMPLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
const DISCORD_WEBHOOK = 'https://discord.com/api/webhooks/123456789/super-secret-token?wait=true';
const PTB_DISCORD_WEBHOOK = 'https://ptb.discord.com/api/webhooks/987/secret';
const CANARY_DISCORD_WEBHOOK = 'https://canary.discord.com/api/webhooks/654/secret';
const LEGACY_DISCORD_WEBHOOK = 'https://discordapp.com/api/webhooks/321/secret';
const SLACK_WEBHOOK = [
  'https://hooks.slack.com',
  'services',
  'T00000000',
  'B00000000',
  'X'.repeat(24),
].join('/');
const NTFY_TOPIC = 'https://ntfy.sh/my-private-syntinel-alerts';

describe('sentry-scrub', () => {
  describe('webhook, Bearer, and JWT redaction', () => {
    it('redacts Discord, Slack, and ntfy webhook URLs across event fields', () => {
      const event = scrubEvent({
        message: `Dispatch failed for ${DISCORD_WEBHOOK} and ${SLACK_WEBHOOK} and ${NTFY_TOPIC}`,
        extra: {
          ptb: PTB_DISCORD_WEBHOOK,
          canary: CANARY_DISCORD_WEBHOOK,
          legacy: LEGACY_DISCORD_WEBHOOK,
        },
        exception: {
          values: [
            { value: `POST ${DISCORD_WEBHOOK} returned 404` },
            { value: `POST ${SLACK_WEBHOOK} returned 500` },
            { value: `POST ${NTFY_TOPIC} timed out` },
          ],
        },
      });

      expect(event.message).toBe(
        'Dispatch failed for [Filtered Webhook URL] and [Filtered Webhook URL] and [Filtered Webhook URL]',
      );
      expect(event.extra).toEqual({
        ptb: '[Filtered Webhook URL]',
        canary: '[Filtered Webhook URL]',
        legacy: '[Filtered Webhook URL]',
      });
      expect(event.exception?.values).toEqual([
        { value: 'POST [Filtered Webhook URL] returned 404' },
        { value: 'POST [Filtered Webhook URL] returned 500' },
        { value: 'POST [Filtered Webhook URL] timed out' },
      ]);
    });

    it('redacts Bearer tokens and JWTs in messages, exceptions, tags, contexts, and nested extras', () => {
      const event = scrubEvent({
        message: `Authorization: Bearer abc.def_123+456/789= jwt=${SAMPLE_JWT}`,
        tags: { note: `token ${SAMPLE_JWT}` },
        contexts: {
          auth: {
            header: 'Bearer my-secret-token-value',
            token: 'raw-secret',
          },
        },
        extra: {
          nested: [{ info: `Got Bearer xyz987 and ${SAMPLE_JWT}` }],
          apiKey: 'should-be-filtered',
        },
        exception: {
          values: [{ value: `Invalid Bearer tok_123 or ${SAMPLE_JWT}` }],
        },
      });

      expect(event.message).toBe('Authorization: Bearer [Filtered] jwt=[Filtered JWT]');
      expect(event.tags).toEqual({ note: 'token [Filtered JWT]' });
      expect(event.contexts).toEqual({
        auth: {
          header: 'Bearer [Filtered]',
          token: '[Filtered]',
        },
      });
      expect(event.extra).toEqual({
        nested: [{ info: 'Got Bearer [Filtered] and [Filtered JWT]' }],
        apiKey: '[Filtered]',
      });
      expect(event.exception?.values).toEqual([
        { value: 'Invalid Bearer [Filtered] or [Filtered JWT]' },
      ]);
    });
  });

  describe('scrubBreadcrumb', () => {
    it('preserves plain-text messages containing ? and # while stripping query/hash only inside URLs', () => {
      const original = {
        message:
          'Why did incident #42 fail? Retrying https://api.example.com/probe?token=secret#frag now #retry',
        data: {
          url: 'https://api.example.com/status?key=123#section',
          authorization: 'Bearer should-be-filtered',
          note: `Fallback ${NTFY_TOPIC}`,
        },
      };

      const scrubbed = scrubBreadcrumb(original);

      expect(scrubbed.message).toBe(
        'Why did incident #42 fail? Retrying https://api.example.com/probe now #retry',
      );
      expect(scrubbed.data).toEqual({
        url: 'https://api.example.com/status',
        authorization: '[Filtered]',
        note: 'Fallback [Filtered Webhook URL]',
      });
      expect(original.message).toContain('?token=secret#frag');
    });

    it('redacts webhook URLs and Bearer tokens in breadcrumb messages without truncating prose', () => {
      const scrubbed = scrubBreadcrumb({
        message: `Alert #7 failed? ${DISCORD_WEBHOOK} with Bearer secret-token`,
      });

      expect(scrubbed.message).toBe(
        'Alert #7 failed? [Filtered Webhook URL] with Bearer [Filtered]',
      );
    });
  });

  describe('scrubEvent', () => {
    it('removes user and request sensitive fields including env while keeping safe metadata', () => {
      const event = scrubEvent({
        user: { id: 'u1', email: 'user@example.com', ip_address: '127.0.0.1' },
        request: {
          method: 'POST',
          url: 'https://syntinel.christran.io/api/history?service=aws&token=secret#top',
          headers: { authorization: 'Bearer secret', cookie: 'sid=123' },
          cookies: { sid: '123' },
          data: { webhook: DISCORD_WEBHOOK },
          query_string: 'service=aws&token=secret',
          env: { SENTRY_DSN: 'https://public@example.ingest.sentry.io/1', ALERT_SECRET: 'shh' },
        },
        breadcrumbs: [{ message: 'Check #3? Call https://example.com/health?a=1#b' }],
      });

      expect('user' in event).toBe(false);
      expect(event.request).toEqual({
        method: 'POST',
        url: 'https://syntinel.christran.io/api/history',
      });
      expect('headers' in event.request!).toBe(false);
      expect('cookies' in event.request!).toBe(false);
      expect('data' in event.request!).toBe(false);
      expect('query_string' in event.request!).toBe(false);
      expect('env' in event.request!).toBe(false);
      expect(event.breadcrumbs).toEqual([{ message: 'Check #3? Call https://example.com/health' }]);
    });
  });

  describe('scrubSpan', () => {
    it('preserves plain-text span names with ? and # while stripping query/hash inside embedded URLs', () => {
      const scrubbed = scrubSpan({
        name: 'Retry check #7? GET https://api.example.com/health?api_key=xyz#top',
        attributes: {
          'http.response.status_code': 503,
        },
      });

      expect(scrubbed.name).toBe('Retry check #7? GET https://api.example.com/health');
      expect(scrubbed.attributes).toEqual({ 'http.response.status_code': 503 });
    });

    it('drops sensitive span attributes, strips URL query/hash, redacts strings, and preserves status code', () => {
      const scrubbed = scrubSpan({
        name: `Notify ${SLACK_WEBHOOK}`,
        attributes: {
          'http.response.status_code': 200,
          'http.request.method': 'GET',
          'http.url': 'https://api.example.com/v1/status?token=abc#frag',
          'url.full': 'https://api.example.com/v1/probes?key=def',
          'http.request.header.authorization': 'Bearer secret',
          'http.response.header.set-cookie': 'sid=abc',
          'http.request.body': '{"secret":true}',
          'http.response.body': '{"ok":true}',
          'url.query': 'token=abc',
          'url.fragment': 'frag',
          'webhook.url': DISCORD_WEBHOOK,
          'db.query.parameter.0': 'secret',
          'user.email': 'dev@example.com',
          'custom.api_key': 'secret',
          'custom.note': `Bearer tok_abc ${SAMPLE_JWT}`,
        },
      });

      expect(scrubbed.name).toBe('Notify [Filtered Webhook URL]');
      expect(scrubbed.attributes).toEqual({
        'http.response.status_code': 200,
        'http.request.method': 'GET',
        'http.url': 'https://api.example.com/v1/status',
        'url.full': 'https://api.example.com/v1/probes',
        'custom.note': 'Bearer [Filtered] [Filtered JWT]',
      });
    });
  });

  describe('worker cron monitor and release wiring', () => {
    it('maps the 5-minute cron schedule to the syntinel-status-poll monitor slug', () => {
      expect(resolveCronMonitorSlug('*/5 * * * *')).toBe('syntinel-status-poll');
      expect(resolveCronMonitorSlug('0 * * * *')).toBeUndefined();
    });

    it('prefers SENTRY_RELEASE over CF_VERSION_METADATA.id', () => {
      expect(
        resolveServerSentryRelease({
          SENTRY_RELEASE: 'abc123def456',
          CF_VERSION_METADATA: { id: 'cf-uuid' },
        }),
      ).toBe('abc123def456');
      expect(
        resolveServerSentryRelease({
          CF_VERSION_METADATA: { id: 'cf-uuid' },
        }),
      ).toBe('cf-uuid');
    });
  });
});
