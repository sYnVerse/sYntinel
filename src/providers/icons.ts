export type OutageStatus = 'down' | 'degraded' | 'up';

const REMOVED_FROM_SIMPLE_ICONS = new Set([
  'slack',
  'amazonaws',
  'aws',
  'openai',
  'heroku',
  'twilio',
]);

export function statusToColor(status: OutageStatus): string {
  if (status === 'down') return 'EF4444';
  if (status === 'degraded') return 'F59E0B';
  return '10B981';
}

export function truncateText(text: string, maxLength = 240): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  const sliced = normalized.slice(0, Math.max(0, maxLength - 1));
  const lastSpace = sliced.lastIndexOf(' ');
  const trimmed = lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${trimmed.trimEnd()}…`;
}

export function getLogoForName(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('github')) return 'github';
  if (n.includes('slack')) return 'slack';
  if (n.includes('aws') || n.includes('amazon')) return 'amazonaws';
  if (n.includes('cloudflare')) return 'cloudflare';
  if (n.includes('openai')) return 'openai';
  if (n.includes('anthropic') || n.includes('claude')) return 'anthropic';
  if (n.includes('zoom')) return 'zoom';
  if (n.includes('vercel')) return 'vercel';
  if (n.includes('heroku')) return 'heroku';
  if (n.includes('discord')) return 'discord';
  if (n.includes('stripe')) return 'stripe';
  if (n.includes('datadog')) return 'datadog';
  if (n.includes('twilio')) return 'twilio';
  if (n.includes('linear')) return 'linear';
  if (n.includes('reddit')) return 'reddit';
  if (n.includes('ioda')) return 'ioda';
  if (n.includes('google') || n.includes('gcp')) return 'googlecloud';
  if (n.includes('microsoft') || n.includes('azure')) return 'microsoftazure';
  return 'statusgator';
}

export function getThumbnailUrl(logoName: string, statusColor: string): string {
  const name = logoName.toLowerCase();
  const safeColor = /^[0-9a-fA-F]{6}$/.test(statusColor) ? statusColor.toUpperCase() : '10B981';

  if (name === 'ioda') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#${safeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  if (REMOVED_FROM_SIMPLE_ICONS.has(name)) {
    const slug = name === 'amazonaws' ? 'aws' : name;
    return `https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/${slug}/default.svg`;
  }

  return `https://cdn.simpleicons.org/${name}/${safeColor}`;
}
