import type { D1Database } from './history';
import type { ServiceStatus } from './app/history.models';

export type BadgeStyle = 'flat' | 'for-the-badge';
export type BadgeStatus = ServiceStatus | 'unknown';

export const BADGE_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';
export const MAX_BADGE_LABEL_LENGTH = 64;

const STATUS_COLORS: Record<BadgeStatus, string> = {
  up: '#10b981',
  degraded: '#f59e0b',
  down: '#ef4444',
  unknown: '#64748b',
};

const DEFAULT_STATUS_MESSAGES: Record<BadgeStatus, string> = {
  up: 'operational',
  degraded: 'degraded',
  down: 'down',
  unknown: 'unknown',
};

interface GlobalBadgeRow {
  total: number;
  down_count: number | null;
  degraded_count: number | null;
}

interface ServiceBadgeRow {
  service_id: string;
  status: ServiceStatus;
}

export interface BadgeData {
  label: string;
  status: BadgeStatus;
  message: string;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizeBadgeStyle(raw: string | null): BadgeStyle {
  if (raw && raw.trim().toLowerCase() === 'for-the-badge') {
    return 'for-the-badge';
  }
  return 'flat';
}

export function sanitizeBadgeLabel(raw: string | null, fallback: string): string {
  const candidate = raw?.trim();
  const base = candidate && candidate.length > 0 ? candidate : fallback;
  if (base.length <= MAX_BADGE_LABEL_LENGTH) {
    return base;
  }
  return `${base.slice(0, MAX_BADGE_LABEL_LENGTH - 1)}…`;
}

const CHAR_WIDTH_RULES: ReadonlyArray<{ pattern: RegExp; width: number }> = [
  { pattern: /[ilI1.,:;|!'"`]/, width: 0.36 },
  { pattern: /[frtjc()[\]{}\-/\\]/, width: 0.48 },
  { pattern: /[mwMW@%]/, width: 0.88 },
  { pattern: / /, width: 0.38 },
  { pattern: /[A-Z]/, width: 0.68 },
];

function charWidthUnits(ch: string): number {
  const rule = CHAR_WIDTH_RULES.find((entry) => entry.pattern.test(ch));
  return rule ? rule.width : 0.58;
}

function estimateTextWidth(
  text: string,
  fontSize: number,
  options?: { bold?: boolean; letterSpacing?: number },
): number {
  const boldFactor = options?.bold ? 1.08 : 1;
  const letterSpacing = options?.letterSpacing ?? 0;
  let units = 0;
  for (const ch of text) {
    units += charWidthUnits(ch);
  }
  const spacingWidth = text.length > 1 ? (text.length - 1) * letterSpacing : 0;
  return Math.ceil(units * fontSize * boldFactor + spacingWidth);
}

interface BadgeSvgRenderParams {
  escapedLabel: string;
  escapedMessage: string;
  ariaLabel: string;
  labelText: string;
  messageText: string;
  statusColor: string;
}

function renderForTheBadgeSvg(params: BadgeSvgRenderParams): string {
  const height = 28;
  const fontSize = 10;
  const letterSpacing = 1;
  const padX = 10;
  const leftTextWidth = estimateTextWidth(params.labelText, fontSize, {
    bold: true,
    letterSpacing,
  });
  const rightTextWidth = estimateTextWidth(params.messageText, fontSize, {
    bold: true,
    letterSpacing,
  });
  const leftWidth = Math.max(28, leftTextWidth + padX * 2);
  const rightWidth = Math.max(28, rightTextWidth + padX * 2);
  const totalWidth = leftWidth + rightWidth;
  const leftCenter = (leftWidth / 2).toFixed(1);
  const rightCenter = (leftWidth + rightWidth / 2).toFixed(1);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}" role="img" aria-label="${params.ariaLabel}">`,
    `<title>${params.ariaLabel}</title>`,
    `<g shape-rendering="crispEdges">`,
    `<rect width="${leftWidth}" height="${height}" fill="#1e293b"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="${height}" fill="${params.statusColor}"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="${fontSize * 10}" letter-spacing="${letterSpacing * 10}">`,
    `<text transform="scale(.1)" x="${Number(leftCenter) * 10}" y="175" fill="#e2e8f0" font-weight="600">${params.escapedLabel}</text>`,
    `<text transform="scale(.1)" x="${Number(rightCenter) * 10}" y="175" fill="#fff" font-weight="bold">${params.escapedMessage}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}

function renderFlatBadgeSvg(params: BadgeSvgRenderParams): string {
  const height = 20;
  const fontSize = 11;
  const padX = 8;
  const leftTextWidth = estimateTextWidth(params.labelText, fontSize);
  const rightTextWidth = estimateTextWidth(params.messageText, fontSize);
  const leftWidth = Math.max(24, leftTextWidth + padX * 2);
  const rightWidth = Math.max(24, rightTextWidth + padX * 2);
  const totalWidth = leftWidth + rightWidth;
  const leftCenterX10 = Math.round((leftWidth / 2) * 10);
  const rightCenterX10 = Math.round((leftWidth + rightWidth / 2) * 10);
  const leftTextLen = leftTextWidth * 10;
  const rightTextLen = rightTextWidth * 10;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}" role="img" aria-label="${params.ariaLabel}">`,
    `<title>${params.ariaLabel}</title>`,
    `<linearGradient id="s" x2="0" y2="100%">`,
    `<stop offset="0" stop-color="#bbb" stop-opacity=".1"/>`,
    `<stop offset="1" stop-opacity=".1"/>`,
    `</linearGradient>`,
    `<clipPath id="r">`,
    `<rect width="${totalWidth}" height="${height}" rx="3" fill="#fff"/>`,
    `</clipPath>`,
    `<g clip-path="url(#r)">`,
    `<rect width="${leftWidth}" height="${height}" fill="#334155"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="${height}" fill="${params.statusColor}"/>`,
    `<rect width="${totalWidth}" height="${height}" fill="url(#s)"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">`,
    `<text aria-hidden="true" x="${leftCenterX10}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${leftTextLen}">${params.escapedLabel}</text>`,
    `<text x="${leftCenterX10}" y="140" transform="scale(.1)" fill="#fff" textLength="${leftTextLen}">${params.escapedLabel}</text>`,
    `<text aria-hidden="true" x="${rightCenterX10}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${rightTextLen}">${params.escapedMessage}</text>`,
    `<text x="${rightCenterX10}" y="140" transform="scale(.1)" fill="#fff" textLength="${rightTextLen}">${params.escapedMessage}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}

export function renderStatusBadgeSvg(options: {
  label: string;
  status: BadgeStatus;
  message?: string;
  style?: BadgeStyle;
}): string {
  const style: BadgeStyle = options.style ?? 'flat';
  const rawLabel = sanitizeBadgeLabel(options.label, 'syntinel');
  const rawMessage = options.message?.trim() || DEFAULT_STATUS_MESSAGES[options.status];
  const labelText = style === 'for-the-badge' ? rawLabel.toUpperCase() : rawLabel;
  const messageText = style === 'for-the-badge' ? rawMessage.toUpperCase() : rawMessage;
  const params: BadgeSvgRenderParams = {
    escapedLabel: escapeXml(labelText),
    escapedMessage: escapeXml(messageText),
    ariaLabel: escapeXml(`${rawLabel}: ${rawMessage}`),
    labelText,
    messageText,
    statusColor: STATUS_COLORS[options.status] ?? STATUS_COLORS.unknown,
  };
  return style === 'for-the-badge' ? renderForTheBadgeSvg(params) : renderFlatBadgeSvg(params);
}

async function queryGlobalBadgeData(db: D1Database, defaultLabel: string): Promise<BadgeData> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'down' THEN 1 ELSE 0 END) AS down_count,
              SUM(CASE WHEN status = 'degraded' THEN 1 ELSE 0 END) AS degraded_count
       FROM service_latest_status`,
    )
    .first<GlobalBadgeRow>();

  const total = Number(row?.total ?? 0);
  if (!Number.isFinite(total) || total <= 0) {
    return { label: defaultLabel, status: 'unknown', message: 'no data' };
  }
  const downCount = Number(row?.down_count ?? 0);
  if (downCount > 0) {
    return { label: defaultLabel, status: 'down', message: `${downCount} down` };
  }
  const degradedCount = Number(row?.degraded_count ?? 0);
  if (degradedCount > 0) {
    return { label: defaultLabel, status: 'degraded', message: `${degradedCount} degraded` };
  }
  return { label: defaultLabel, status: 'up', message: 'operational' };
}

const KNOWN_SERVICE_STATUSES = new Set<string>(['up', 'degraded', 'down']);

function normalizeBadgeStatus(raw: string): BadgeStatus {
  return KNOWN_SERVICE_STATUSES.has(raw) ? (raw as ServiceStatus) : 'unknown';
}

async function queryServiceBadgeData(
  db: D1Database,
  serviceId: string,
  defaultLabel: string,
): Promise<BadgeData> {
  const row = await db
    .prepare(`SELECT service_id, status FROM service_latest_status WHERE service_id = ? LIMIT 1`)
    .bind(serviceId)
    .first<ServiceBadgeRow>();

  if (!row) {
    return { label: defaultLabel, status: 'unknown', message: 'unknown' };
  }
  const status = normalizeBadgeStatus(row.status);
  return {
    label: defaultLabel,
    status,
    message: DEFAULT_STATUS_MESSAGES[status],
  };
}

export async function queryBadgeData(
  db: D1Database | undefined,
  serviceId: string,
): Promise<BadgeData> {
  const normalized = serviceId.trim();
  const isGlobal = normalized.toLowerCase() === 'global';
  const defaultLabel = isGlobal ? 'syntinel' : normalized || 'syntinel';

  if (!db) {
    return { label: defaultLabel, status: 'unknown', message: 'unknown' };
  }
  return isGlobal
    ? queryGlobalBadgeData(db, defaultLabel)
    : queryServiceBadgeData(db, normalized, defaultLabel);
}

export function buildBadgeResponse(svg: string): Response {
  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': BADGE_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
