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

function estimateTextWidth(
  text: string,
  fontSize: number,
  options?: { bold?: boolean; letterSpacing?: number },
): number {
  const boldFactor = options?.bold ? 1.08 : 1;
  const letterSpacing = options?.letterSpacing ?? 0;
  let units = 0;

  for (const ch of text) {
    if (/[ilI1.,:;|!'"`]/.test(ch)) {
      units += 0.36;
    } else if (/[frtjc()\[\]{}\-/\\]/.test(ch)) {
      units += 0.48;
    } else if (/[mwMW@%]/.test(ch)) {
      units += 0.88;
    } else if (ch === ' ') {
      units += 0.38;
    } else if (/[A-Z]/.test(ch)) {
      units += 0.68;
    } else {
      units += 0.58;
    }
  }

  const spacingWidth = text.length > 1 ? (text.length - 1) * letterSpacing : 0;
  return Math.ceil(units * fontSize * boldFactor + spacingWidth);
}

export function renderStatusBadgeSvg(options: {
  label: string;
  status: BadgeStatus;
  message?: string;
  style?: BadgeStyle;
}): string {
  const style: BadgeStyle = options.style ?? 'flat';
  const statusColor = STATUS_COLORS[options.status] ?? STATUS_COLORS.unknown;
  const rawLabel = sanitizeBadgeLabel(options.label, 'syntinel');
  const rawMessage = (options.message?.trim() || DEFAULT_STATUS_MESSAGES[options.status]);

  const labelText = style === 'for-the-badge' ? rawLabel.toUpperCase() : rawLabel;
  const messageText = style === 'for-the-badge' ? rawMessage.toUpperCase() : rawMessage;

  const escapedLabel = escapeXml(labelText);
  const escapedMessage = escapeXml(messageText);
  const ariaLabel = escapeXml(`${rawLabel}: ${rawMessage}`);

  if (style === 'for-the-badge') {
    const height = 28;
    const fontSize = 10;
    const letterSpacing = 1;
    const padX = 10;
    const leftTextWidth = estimateTextWidth(labelText, fontSize, { bold: true, letterSpacing });
    const rightTextWidth = estimateTextWidth(messageText, fontSize, { bold: true, letterSpacing });
    const leftWidth = Math.max(28, leftTextWidth + padX * 2);
    const rightWidth = Math.max(28, rightTextWidth + padX * 2);
    const totalWidth = leftWidth + rightWidth;
    const leftCenter = (leftWidth / 2).toFixed(1);
    const rightCenter = (leftWidth + rightWidth / 2).toFixed(1);

    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}" role="img" aria-label="${ariaLabel}">`,
      `<title>${ariaLabel}</title>`,
      `<g shape-rendering="crispEdges">`,
      `<rect width="${leftWidth}" height="${height}" fill="#1e293b"/>`,
      `<rect x="${leftWidth}" width="${rightWidth}" height="${height}" fill="${statusColor}"/>`,
      `</g>`,
      `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="${fontSize * 10}" letter-spacing="${letterSpacing * 10}">`,
      `<text transform="scale(.1)" x="${Number(leftCenter) * 10}" y="175" fill="#e2e8f0" font-weight="600">${escapedLabel}</text>`,
      `<text transform="scale(.1)" x="${Number(rightCenter) * 10}" y="175" fill="#fff" font-weight="bold">${escapedMessage}</text>`,
      `</g>`,
      `</svg>`,
    ].join('');
  }

  const height = 20;
  const fontSize = 11;
  const padX = 8;
  const leftTextWidth = estimateTextWidth(labelText, fontSize);
  const rightTextWidth = estimateTextWidth(messageText, fontSize);
  const leftWidth = Math.max(24, leftTextWidth + padX * 2);
  const rightWidth = Math.max(24, rightTextWidth + padX * 2);
  const totalWidth = leftWidth + rightWidth;
  const leftCenterX10 = Math.round((leftWidth / 2) * 10);
  const rightCenterX10 = Math.round((leftWidth + rightWidth / 2) * 10);
  const leftTextLen = leftTextWidth * 10;
  const rightTextLen = rightTextWidth * 10;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}" role="img" aria-label="${ariaLabel}">`,
    `<title>${ariaLabel}</title>`,
    `<linearGradient id="s" x2="0" y2="100%">`,
    `<stop offset="0" stop-color="#bbb" stop-opacity=".1"/>`,
    `<stop offset="1" stop-opacity=".1"/>`,
    `</linearGradient>`,
    `<clipPath id="r">`,
    `<rect width="${totalWidth}" height="${height}" rx="3" fill="#fff"/>`,
    `</clipPath>`,
    `<g clip-path="url(#r)">`,
    `<rect width="${leftWidth}" height="${height}" fill="#334155"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="${height}" fill="${statusColor}"/>`,
    `<rect width="${totalWidth}" height="${height}" fill="url(#s)"/>`,
    `</g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">`,
    `<text aria-hidden="true" x="${leftCenterX10}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${leftTextLen}">${escapedLabel}</text>`,
    `<text x="${leftCenterX10}" y="140" transform="scale(.1)" fill="#fff" textLength="${leftTextLen}">${escapedLabel}</text>`,
    `<text aria-hidden="true" x="${rightCenterX10}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${rightTextLen}">${escapedMessage}</text>`,
    `<text x="${rightCenterX10}" y="140" transform="scale(.1)" fill="#fff" textLength="${rightTextLen}">${escapedMessage}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}

export async function queryBadgeData(db: D1Database | undefined, serviceId: string): Promise<BadgeData> {
  const normalized = serviceId.trim();
  const isGlobal = normalized.toLowerCase() === 'global';
  const defaultLabel = isGlobal ? 'syntinel' : normalized || 'syntinel';

  if (!db) {
    return { label: defaultLabel, status: 'unknown', message: 'unknown' };
  }

  if (isGlobal) {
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
    const degradedCount = Number(row?.degraded_count ?? 0);
    if (downCount > 0) {
      return { label: defaultLabel, status: 'down', message: `${downCount} down` };
    }
    if (degradedCount > 0) {
      return { label: defaultLabel, status: 'degraded', message: `${degradedCount} degraded` };
    }
    return { label: defaultLabel, status: 'up', message: 'operational' };
  }

  const row = await db
    .prepare(`SELECT service_id, status FROM service_latest_status WHERE service_id = ? LIMIT 1`)
    .bind(normalized)
    .first<ServiceBadgeRow>();

  if (!row) {
    return { label: defaultLabel, status: 'unknown', message: 'unknown' };
  }

  const status: BadgeStatus =
    row.status === 'up' || row.status === 'degraded' || row.status === 'down'
      ? row.status
      : 'unknown';

  return {
    label: defaultLabel,
    status,
    message: DEFAULT_STATUS_MESSAGES[status],
  };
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
