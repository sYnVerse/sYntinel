const BYPASS_EXACT_PATHS = new Set(['/api', '/mcp']);
const BYPASS_PREFIXES = ['/api/', '/mcp/', '/status'];

function isRealtimeRequest(request) {
  const upgrade = request.headers.get('upgrade');
  const accept = request.headers.get('accept');
  return (
    upgrade?.toLowerCase() === 'websocket' ||
    Boolean(accept?.toLowerCase().includes('text/event-stream'))
  );
}

function isBypassedUrl(url) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return true;
  }
  if (url.origin !== self.location.origin) {
    return true;
  }
  if (BYPASS_EXACT_PATHS.has(url.pathname)) {
    return true;
  }
  return BYPASS_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

function shouldBypassRequest(request) {
  if (request.method !== 'GET' || isRealtimeRequest(request)) {
    return true;
  }
  return isBypassedUrl(new URL(request.url));
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  if (shouldBypassRequest(event.request)) {
    return;
  }
  // Pass through to the network without caching so live telemetry and HTML are never stale.
});
