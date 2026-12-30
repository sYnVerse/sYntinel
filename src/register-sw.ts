export const SERVICE_WORKER_URL = '/sw.js';
export const SERVICE_WORKER_SCOPE = '/';
export const SERVICE_WORKER_IDLE_TIMEOUT_MS = 2000;

function scheduleRegistration(run: () => void): void {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: SERVICE_WORKER_IDLE_TIMEOUT_MS });
    return;
  }
  window.setTimeout(run, SERVICE_WORKER_IDLE_TIMEOUT_MS);
}

function invokeRegistration(): void {
  try {
    void navigator.serviceWorker
      .register(SERVICE_WORKER_URL, { scope: SERVICE_WORKER_SCOPE })
      .catch(() => {
        // Silently ignore registration failures (e.g., unsupported contexts or blockers).
      });
  } catch {
    // Silently ignore synchronous registration errors.
  }
}

function startRegistration(): void {
  scheduleRegistration(invokeRegistration);
}

export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  if (document.readyState === 'complete') {
    startRegistration();
    return;
  }

  window.addEventListener('load', startRegistration, { once: true });
}
