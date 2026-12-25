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

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object') return false;
  return value !== null;
}

function isUrlString(key: string, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return URL_KEY_RE.test(key);
}

function findCutIndex(q: number, h: number): number {
  if (q === -1) return h;
  if (h === -1) return q;
  return Math.min(q, h);
}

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
    const end = findCutIndex(redacted.indexOf('?'), redacted.indexOf('#'));
    return end === -1 ? redacted : redacted.slice(0, end);
  }
}

function scrubTextWithUrls(value: string): string {
  return redactString(value).replace(URL_IN_TEXT_RE, stripUrlQuery);
}

function scrubOptionalText(value: string | undefined): string | undefined {
  return typeof value === 'string' ? redactString(value) : value;
}

function scrubObjectEntry(
  entry: [string, unknown],
  depth: number,
): [string, unknown] {
  const [key, value] = entry;
  if (SENSITIVE_KEY_RE.test(key)) return [key, '[Filtered]'];
  const cleaned = isUrlString(key, value) ? stripUrlQuery(value) : scrubValue(value, depth);
  return [key, cleaned];
}

function scrubObjectValue(
  record: Record<string, unknown>,
  depth: number,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).map((entry) => scrubObjectEntry(entry, depth)),
  );
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return value;
  if (value == null) return value;
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  if (isRecord(value)) return scrubObjectValue(value, depth + 1);
  return value;
}

export function scrubBreadcrumb<T extends { message?: string; data?: Record<string, unknown> }>(
  breadcrumb: T,
): T {
  const next: T = { ...breadcrumb };
  if (typeof next.message === 'string') {
    next.message = scrubTextWithUrls(next.message);
  }
  if (isRecord(next.data)) {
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
    value: scrubOptionalText(ex.value),
  }));
}

function scrubEventRecords<T extends ScrubbableEvent>(next: T): void {
  next.extra = next.extra ? (scrubValue(next.extra) as Record<string, unknown>) : next.extra;
  next.contexts = next.contexts
    ? (scrubValue(next.contexts) as NonNullable<T['contexts']>)
    : next.contexts;
  next.tags = next.tags ? (scrubValue(next.tags) as Record<string, unknown>) : next.tags;
}

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  const next: T = { ...event };
  next.message = scrubOptionalText(next.message);
  delete next.user;
  next.request = next.request ? scrubRequest(next.request) : next.request;
  scrubEventRecords(next);
  next.breadcrumbs = next.breadcrumbs?.map(scrubBreadcrumb);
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

function isSensitiveSpanKey(key: string): boolean {
  if (SENSITIVE_SPAN_ATTR_RE.test(key)) return true;
  return SENSITIVE_KEY_RE.test(key);
}

function scrubSpanAttrValue(key: string, value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return URL_KEY_RE.test(key) ? stripUrlQuery(value) : redactString(value);
}

function scrubSpanEntry(entry: [string, unknown]): [string, unknown] | null {
  const [key, value] = entry;
  if (isSensitiveSpanKey(key)) return null;
  return [key, scrubSpanAttrValue(key, value)];
}

function scrubSpanAttributes(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  const entries = Object.entries(attributes)
    .map(scrubSpanEntry)
    .filter((entry): entry is [string, unknown] => entry !== null);
  return Object.fromEntries(entries);
}

export function scrubSpan<T extends ScrubbableSpan>(span: T): T {
  const next: T = { ...span };
  if (typeof next.name === 'string') {
    next.name = scrubTextWithUrls(next.name);
  }
  if (isRecord(next.attributes)) {
    next.attributes = scrubSpanAttributes(next.attributes);
  }
  return next;
}
