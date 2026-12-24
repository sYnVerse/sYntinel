import type { OutageDto } from './outage.models';

export type OutageCategory =
  | 'Cloud'
  | 'AI'
  | 'CDN/DNS'
  | 'DevTools'
  | 'ISP/BGP'
  | 'My Services';

export type OutageStatusFilter = 'down' | 'degraded' | 'up';

export const MY_STACK_STORAGE_KEY = 'syntinel.myStack.v1';

export const ALL_OUTAGE_CATEGORIES: readonly OutageCategory[] = [
  'Cloud',
  'AI',
  'CDN/DNS',
  'DevTools',
  'ISP/BGP',
  'My Services',
];

export const OUTAGE_STATUS_FILTERS: ReadonlyArray<{
  value: OutageStatusFilter;
  label: string;
}> = [
  { value: 'down', label: 'Down' },
  { value: 'degraded', label: 'Degraded' },
  { value: 'up', label: 'Operational' },
];

export function classifyOutageCategory(
  outage: Pick<OutageDto, 'id' | 'title' | 'service' | 'platform'>,
): OutageCategory {
  const platform = (outage.platform ?? '').toLowerCase();
  if (platform === 'custom') {
    return 'My Services';
  }

  const haystack = `${outage.id} ${outage.title} ${outage.service} ${platform}`.toLowerCase();

  if (/\b(ioda|bgp|isp|asn|telecom|routing)\b/.test(haystack)) {
    return 'ISP/BGP';
  }
  if (/\b(openai|anthropic|claude|llm|ai)\b/.test(haystack)) {
    return 'AI';
  }
  if (/\b(cloudflare|fastly|akamai|dns|cdn|route53)\b/.test(haystack)) {
    return 'CDN/DNS';
  }
  if (
    /\b(aws|amazonaws|azure|gcp|google\s*cloud|digitalocean|heroku|vercel|netlify|supabase|cloud)\b/.test(
      haystack,
    )
  ) {
    return 'Cloud';
  }
  if (
    /\b(github|npm|sentry|expo|linear|atlassian|figma|slack|discord|zoom|twilio|stripe|reddit|workspace|microsoft\s*365|m365)\b/.test(
      haystack,
    )
  ) {
    return 'DevTools';
  }
  return 'Cloud';
}

export interface OutageFilterState {
  search: string;
  statuses: ReadonlySet<OutageStatusFilter>;
  categories: ReadonlySet<OutageCategory>;
  myStackOnly: boolean;
  pinnedIds: ReadonlySet<string>;
}

export function hasActiveOutageFilters(state: Omit<OutageFilterState, 'pinnedIds'>): boolean {
  return (
    state.search.trim().length > 0 ||
    state.statuses.size > 0 ||
    state.categories.size > 0 ||
    state.myStackOnly
  );
}

export function filterOutages<T extends OutageDto>(
  outages: readonly T[],
  state: OutageFilterState,
): T[] {
  const q = state.search.trim().toLowerCase();

  return outages.filter((outage) => {
    if (state.myStackOnly && !state.pinnedIds.has(outage.id)) {
      return false;
    }
    if (state.statuses.size > 0 && !state.statuses.has(outage.status)) {
      return false;
    }
    const category = classifyOutageCategory(outage);
    if (state.categories.size > 0 && !state.categories.has(category)) {
      return false;
    }
    if (q) {
      const searchable = [
        outage.title,
        outage.id,
        outage.description,
        outage.service,
        outage.platform,
        category,
      ]
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export interface MyStackSummary {
  total: number;
  down: number;
  degraded: number;
  up: number;
  impacted: number;
  state: 'empty' | 'healthy' | 'impacted';
}

export function computeMyStackSummary(
  outages: readonly OutageDto[],
  pinnedIds: ReadonlySet<string>,
): MyStackSummary {
  let down = 0;
  let degraded = 0;
  let up = 0;
  let total = 0;

  for (const outage of outages) {
    if (!pinnedIds.has(outage.id)) continue;
    total += 1;
    if (outage.status === 'down') down += 1;
    else if (outage.status === 'degraded') degraded += 1;
    else up += 1;
  }

  if (total === 0) {
    return { total: 0, down: 0, degraded: 0, up: 0, impacted: 0, state: 'empty' };
  }
  const impacted = down + degraded;
  return {
    total,
    down,
    degraded,
    up,
    impacted,
    state: impacted > 0 ? 'impacted' : 'healthy',
  };
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadMyStackIds(storage: Storage | null = getDefaultStorage()): Set<string> {
  if (!storage) return new Set();
  try {
    const raw = storage.getItem(MY_STACK_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0));
  } catch {
    return new Set();
  }
}

export function saveMyStackIds(
  ids: ReadonlySet<string>,
  storage: Storage | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(MY_STACK_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}
