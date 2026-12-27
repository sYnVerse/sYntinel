export type OutageStatus = 'down' | 'degraded' | 'up';

export interface DeterministicGeoLocation {
  latitude: number;
  longitude: number;
  uncertaintyKm?: number;
}

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Deterministic offset around (lat, lng) seeded by an identifier so markers stay
 * steady across cache refreshes instead of jumping randomly.
 */
export function applyDeterministicJitter(
  lat: number,
  lng: number,
  rangeKm: number,
  seed: string,
): DeterministicGeoLocation {
  const h1 = hashSeed(`${seed}:angle`);
  const h2 = hashSeed(`${seed}:dist`);
  const R = 6371;
  const maxRad = rangeKm / R;
  const angle = (h1 / 0x100000000) * 2 * Math.PI;
  const dist = (h2 / 0x100000000) * maxRad;
  const dLat = dist * Math.cos(angle);
  const cosLat = Math.max(0.01, Math.abs(Math.cos((lat * Math.PI) / 180)));
  const dLng = (dist * Math.sin(angle)) / cosLat;
  return {
    latitude: lat + (dLat * 180) / Math.PI,
    longitude: lng + (dLng * 180) / Math.PI,
    uncertaintyKm: rangeKm,
  };
}

const REMOVED_FROM_SIMPLE_ICONS = new Set([
  'slack',
  'amazonaws',
  'aws',
  'openai',
  'heroku',
  'twilio',
  'microsoftazure',
  'azure',
  'microsoft365',
  'microsoft',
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
  if (n.includes('digitalocean')) return 'digitalocean';
  if (n.includes('figma')) return 'figma';
  if (n.includes('twilio')) return 'twilio';
  if (n.includes('linear')) return 'linear';
  if (n.includes('reddit')) return 'reddit';
  if (n.includes('atlassian')) return 'atlassian';
  if (n.includes('npm')) return 'npm';
  if (n.includes('netlify')) return 'netlify';
  if (n.includes('supabase')) return 'supabase';
  if (n.includes('sentry')) return 'sentry';
  if (n.includes('expo')) return 'expo';
  if (n.includes('stripe')) return 'stripe';
  if (n.includes('ioda')) return 'ioda';
  if (n.includes('workspace')) return 'google';
  if (n.includes('google') || n.includes('gcp')) return 'googlecloud';
  if (n.includes('microsoft 365') || n.includes('m365') || n.includes('office 365'))
    return 'microsoft365';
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

  if (name === 'custom') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#${safeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><circle cx="7" cy="7" r="1" fill="#${safeColor}"/><circle cx="7" cy="17" r="1" fill="#${safeColor}"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  if (REMOVED_FROM_SIMPLE_ICONS.has(name)) {
    const slug =
      name === 'amazonaws'
        ? 'aws'
        : name === 'microsoftazure'
          ? 'azure'
          : name === 'microsoft365'
            ? 'microsoft-office'
            : name;
    return `https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/${slug}/default.svg`;
  }

  return `https://cdn.simpleicons.org/${name}/${safeColor}`;
}
