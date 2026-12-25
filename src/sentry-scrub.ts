const SENSITIVE_KEY_RE =
  /(token|secret|password|passwd|authorization|cookie|set-cookie|api[-_]?key|credential|session|private[-_]?key|access[-_]?key|signature|oauth|webhook|discord[-_]?webhook|slack[-_]?webhook|ntfy[-_]?topic|pingdom|statusgator|globalping|custom[-_]?probes|x-api-key)/i;

const URL_KEY_RE = /^(url|uri|href|http\.url|url\.full|http\.target|request\.url)$/i;
const SENSITIVE_SPAN_ATTR_RE =
  /^(http\.request\.header\.|http\.response\.header\.|http\.request\.body|http\.response\.body|url\.query|url\.fragment|webhook\.|db\.query\.parameter|user\.)/i;

const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>]+/gi;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const DISCORD_WEBHOOK_RE = /https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>]+/gi;
const SLACK_WEBHOOK_RE = /https?:\/\/hooks\.slack\.com\/services\/[^\s"'<>]+/gi;
const NTFY_TOPIC_RE = /https?:\/\/ntfy\.sh\/[^\s"'<>]+/gi;

export const RESTRICTIVE_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [] as [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
};

function redactString(value: string): string {
  return value
    .replace(BEARER_RE, 'Bearer [Filtered]')
    .replace(JWT_RE, '[Filtered JWT]')
    .replace(DISCORD_WEBHOOK_RE, '[Filtered Webhook URL]')
    .replace(SLACK_WEBHOOK_RE, '[Filtered Webhook URL]')
    .replace(NTFY_TOPIC_RE, '[Filtered Webhook URL]');
}

function stripUrlQuery(rawUrl: string): string {
  const redacted = redactString(rawUrl);
  try {
    const parsed = new URL(redacted);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    const q = redacted.indexOf('?');
    const h = redacted.indexOf('#');
    const end = q === -1 ? h : h === -1 ? q : Math.min(q, h);
    return end === -1 ? redacted : redacted.slice(0, end);
  }
}

function scrubTextWithUrls(value: string): string {
  return redactString(value).replace(URL_IN_TEXT_RE, stripUrlQuery);
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 6 || value == null) return value;
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = '[Filtered]';
      } else if (URL_KEY_RE.test(key) && typeof entry === 'string') {
        out[key] = stripUrlQuery(entry);
      } else {
        out[key] = scrubValue(entry, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function scrubBreadcrumb<T extends { message?: string; data?: Record<string, unknown> }>(
  breadcrumb: T,
): T {
  const next: T = { ...breadcrumb };
  if (typeof next.message === 'string') {
    next.message = scrubTextWithUrls(next.message);
  }
  if (next.data && typeof next.data === 'object') {
    next.data = scrubValue(next.data) as Record<string, unknown>;
  }
  return next;
}

interface ScrubbableRequest {
  url?: string;
  headers?: unknown;
  cookies?: unknown;
  data?: unknown;
  query_string?: unknown;
  env?: unknown;
}

interface ScrubbableEvent {
  message?: string;
  user?: unknown;
  request?: ScrubbableRequest;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: Array<{ message?: string; data?: Record<string, unknown> }>;
  exception?: {
    values?: Array<{ value?: string }>;
  };
}

function scrubRequest(request: ScrubbableRequest): ScrubbableRequest {
  const req: ScrubbableRequest = { ...request };
  if (typeof req.url === 'string') {
    req.url = stripUrlQuery(req.url);
  }
  delete req.headers;
  delete req.cookies;
  delete req.data;
  delete req.query_string;
  delete req.env;
  return req;
}

function scrubExceptionValues<T extends { value?: string }>(values: T[]): T[] {
  return values.map((ex) => ({
    ...ex,
    value: typeof ex.value === 'string' ? redactString(ex.value) : ex.value,
  }));
}

function scrubEventRecords<T extends ScrubbableEvent>(next: T): void {
  if (next.extra) {
    next.extra = scrubValue(next.extra) as Record<string, unknown>;
  }
  if (next.contexts) {
    next.contexts = scrubValue(next.contexts) as NonNullable<T['contexts']>;
  }
  if (next.tags) {
    next.tags = scrubValue(next.tags) as Record<string, unknown>;
  }
}

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  const next: T = { ...event };
  if (typeof next.message === 'string') {
    next.message = redactString(next.message);
  }
  delete next.user;
  if (next.request) {
    next.request = scrubRequest(next.request);
  }
  scrubEventRecords(next);
  if (next.breadcrumbs) {
    next.breadcrumbs = next.breadcrumbs.map((b) => scrubBreadcrumb(b));
  }
  if (next.exception?.values) {
    next.exception = {
      ...next.exception,
      values: scrubExceptionValues(next.exception.values),
    };
  }
  return next;
}

interface ScrubbableSpan {
  name?: string;
  attributes?: Record<string, unknown>;
}

export function scrubSpan<T extends ScrubbableSpan>(span: T): T {
  const next: T = { ...span };
  if (typeof next.name === 'string') {
    next.name = scrubTextWithUrls(next.name);
  }
  if (next.attributes && typeof next.attributes === 'object') {
    const attrs: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(next.attributes)) {
      if (SENSITIVE_SPAN_ATTR_RE.test(key) || SENSITIVE_KEY_RE.test(key)) {
        continue;
      }
      if (URL_KEY_RE.test(key) && typeof value === 'string') {
        attrs[key] = stripUrlQuery(value);
      } else if (typeof value === 'string') {
        attrs[key] = redactString(value);
      } else {
        attrs[key] = value;
      }
    }
    next.attributes = attrs;
  }
  return next;
}
