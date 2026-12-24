export type ShareableStatusFilter = 'down' | 'degraded' | 'up';

export interface ShareableUrlState {
  serviceId: string | null;
  statusFilter: ShareableStatusFilter | null;
  focusMode: boolean;
}

export function parseFocusParam(raw: string | null): boolean {
  if (raw === null) return false;
  const v = raw.trim().toLowerCase();
  return v === '' || v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

export function parseStatusFilterParam(raw: string | null): ShareableStatusFilter | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'down' || v === 'degraded' || v === 'up') {
    return v;
  }
  return null;
}

export function parseShareableUrlState(search: string): ShareableUrlState {
  const params = new URLSearchParams(search);
  const rawService = params.get('service')?.trim() || params.get('outage')?.trim() || '';
  return {
    serviceId: rawService || null,
    statusFilter: parseStatusFilterParam(params.get('status')),
    focusMode: parseFocusParam(params.get('focus')),
  };
}

export function applyShareableUrlState(
  href: string,
  state: ShareableUrlState,
): string {
  const url = new URL(href);
  if (state.serviceId) {
    url.searchParams.set('service', state.serviceId);
    // Keep legacy ?outage= synchronized for existing deep links and bookmarks.
    url.searchParams.set('outage', state.serviceId);
  } else {
    url.searchParams.delete('service');
    url.searchParams.delete('outage');
  }

  if (state.statusFilter) {
    url.searchParams.set('status', state.statusFilter);
  } else {
    url.searchParams.delete('status');
  }

  if (state.focusMode) {
    url.searchParams.set('focus', '1');
  } else {
    url.searchParams.delete('focus');
  }

  return url.toString();
}

export function formatElapsedDuration(
  startedAtMs: number | undefined,
  nowMs = Date.now(),
): string {
  if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) {
    return 'Unknown';
  }
  const diffMs = Math.max(0, nowMs - startedAtMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return '< 1m';
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function formatIncidentTimestampUtc(epochMs: number | undefined): string {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs)) {
    return 'Unknown';
  }
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) {
    return 'Unknown';
  }
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}
