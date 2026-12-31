import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SERVICE_WORKER_IDLE_TIMEOUT_MS,
  SERVICE_WORKER_SCOPE,
  SERVICE_WORKER_URL,
  registerServiceWorker,
} from './register-sw';

const SW_PATH = path.resolve('public/sw.js');
const ORIGIN = 'https://syntinel.christran.io';

type SwListener = (event: Record<string, unknown>) => void;

function setReadyState(state: DocumentReadyState): void {
  Object.defineProperty(document, 'readyState', {
    configurable: true,
    get: () => state,
  });
}

function setServiceWorker(register: (url: string, options?: RegistrationOptions) => unknown): void {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { register },
  });
}

function setRequestIdleCallback(
  impl: ((callback: IdleRequestCallback, options?: IdleRequestOptions) => number) | undefined,
): void {
  if (impl === undefined) {
    Reflect.deleteProperty(window, 'requestIdleCallback');
    return;
  }
  Object.defineProperty(window, 'requestIdleCallback', {
    configurable: true,
    writable: true,
    value: impl,
  });
}

function loadServiceWorker() {
  const source = fs.readFileSync(SW_PATH, 'utf-8');
  const listeners = new Map<string, SwListener>();
  const skipWaiting = vi.fn<() => Promise<void>>(() => Promise.resolve());
  const claim = vi.fn<() => Promise<void>>(() => Promise.resolve());
  const cachesOpen = vi.fn<() => Promise<never>>(() => {
    throw new Error('Service worker must never open Cache Storage');
  });

  const sandboxSelf = {
    location: { origin: ORIGIN },
    skipWaiting,
    clients: { claim },
    addEventListener: (type: string, listener: SwListener) => {
      listeners.set(type, listener);
    },
  };

  vm.runInNewContext(source, {
    self: sandboxSelf,
    URL,
    caches: { open: cachesOpen },
  });

  return { listeners, skipWaiting, claim, cachesOpen };
}

function makeFetchEvent(
  url: string,
  options?: { method?: string; headers?: Record<string, string> },
) {
  const respondWith = vi.fn<(response: Response | PromiseLike<Response>) => void>();
  const request = new Request(url, {
    method: options?.method ?? 'GET',
    headers: options?.headers,
  });
  return {
    event: { request, respondWith },
    respondWith,
  };
}

describe('public/sw.js', () => {
  it('exists with LF line endings only', () => {
    const source = fs.readFileSync(SW_PATH, 'utf-8');
    expect(source.length).toBeGreaterThan(0);
    expect(source).not.toContain('\r\n');
  });

  it('activates immediately via skipWaiting and clients.claim', async () => {
    const { listeners, skipWaiting, claim } = loadServiceWorker();
    const installWaitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const activateWaitUntil = vi.fn<(promise: Promise<unknown>) => void>();

    listeners.get('install')?.({ waitUntil: installWaitUntil });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
    expect(installWaitUntil).toHaveBeenCalledTimes(1);
    await installWaitUntil.mock.calls[0][0];

    listeners.get('activate')?.({ waitUntil: activateWaitUntil });
    expect(claim).toHaveBeenCalledTimes(1);
    expect(activateWaitUntil).toHaveBeenCalledTimes(1);
    await activateWaitUntil.mock.calls[0][0];
  });

  it.each([
    ['API root', `${ORIGIN}/api`, {}],
    ['API outages', `${ORIGIN}/api/outages`, {}],
    ['API history', `${ORIGIN}/api/history?service=aws&hours=24`, {}],
    ['MCP root', `${ORIGIN}/mcp`, {}],
    ['MCP subpath', `${ORIGIN}/mcp/session`, {}],
    ['status root', `${ORIGIN}/status`, {}],
    ['status badge path', `${ORIGIN}/status/github`, {}],
    ['POST request', `${ORIGIN}/`, { method: 'POST' }],
    ['DELETE request', `${ORIGIN}/mcp`, { method: 'DELETE' }],
    ['cross-origin asset', 'https://cdn.example.com/script.js', {}],
    ['WebSocket upgrade', `${ORIGIN}/ws`, { headers: { Upgrade: 'websocket' } }],
    ['SSE stream', `${ORIGIN}/events`, { headers: { Accept: 'text/event-stream' } }],
    ['same-origin HTML navigation', `${ORIGIN}/`, { headers: { Accept: 'text/html' } }],
    ['same-origin static asset', `${ORIGIN}/icon-192.png`, {}],
  ])('does not intercept or cache %s', (_label, url, options) => {
    const { listeners, cachesOpen } = loadServiceWorker();
    const { event, respondWith } = makeFetchEvent(url, options);

    listeners.get('fetch')?.(event);

    expect(respondWith).not.toHaveBeenCalled();
    expect(cachesOpen).not.toHaveBeenCalled();
  });
});

describe('registerServiceWorker', () => {
  const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  const originalReadyState = Object.getOwnPropertyDescriptor(document, 'readyState');
  const originalRequestIdleCallback = Object.getOwnPropertyDescriptor(
    window,
    'requestIdleCallback',
  );

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalServiceWorker) {
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    } else {
      Reflect.deleteProperty(navigator, 'serviceWorker');
    }
    if (originalReadyState) {
      Object.defineProperty(document, 'readyState', originalReadyState);
    }
    if (originalRequestIdleCallback) {
      Object.defineProperty(window, 'requestIdleCallback', originalRequestIdleCallback);
    } else {
      Reflect.deleteProperty(window, 'requestIdleCallback');
    }
  });

  it('waits for window load and requestIdleCallback before registering /sw.js', () => {
    const register = vi.fn<(url: string, options?: RegistrationOptions) => Promise<unknown>>(() =>
      Promise.resolve({}),
    );
    let idleCallback: IdleRequestCallback | undefined;
    const requestIdleCallback = vi.fn<
      (cb: IdleRequestCallback, options?: IdleRequestOptions) => number
    >((cb) => {
      idleCallback = cb;
      return 1;
    });

    setReadyState('loading');
    setServiceWorker(register);
    setRequestIdleCallback(requestIdleCallback);

    registerServiceWorker();
    expect(requestIdleCallback).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('load'));
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), {
      timeout: SERVICE_WORKER_IDLE_TIMEOUT_MS,
    });
    expect(register).not.toHaveBeenCalled();

    idleCallback?.({ didTimeout: false, timeRemaining: () => 50 });
    expect(register).toHaveBeenCalledWith(SERVICE_WORKER_URL, { scope: SERVICE_WORKER_SCOPE });
  });

  it('falls back to setTimeout when requestIdleCallback is unavailable', () => {
    vi.useFakeTimers();
    const register = vi.fn<(url: string, options?: RegistrationOptions) => Promise<unknown>>(() =>
      Promise.resolve({}),
    );

    setReadyState('complete');
    setServiceWorker(register);
    setRequestIdleCallback(undefined);

    registerServiceWorker();
    expect(register).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SERVICE_WORKER_IDLE_TIMEOUT_MS - 1);
    expect(register).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('silently ignores rejected and synchronous registration errors', async () => {
    vi.useFakeTimers();
    const rejectedRegister = vi.fn<
      (url: string, options?: RegistrationOptions) => Promise<unknown>
    >(() => Promise.reject(new Error('denied')));
    setReadyState('complete');
    setServiceWorker(rejectedRegister);
    setRequestIdleCallback(undefined);

    registerServiceWorker();
    vi.advanceTimersByTime(SERVICE_WORKER_IDLE_TIMEOUT_MS);
    await Promise.resolve();
    expect(rejectedRegister).toHaveBeenCalledTimes(1);

    const throwingRegister = vi.fn<(url: string, options?: RegistrationOptions) => unknown>(() => {
      throw new Error('blocked');
    });
    setServiceWorker(throwingRegister);
    expect(() => {
      registerServiceWorker();
      vi.advanceTimersByTime(SERVICE_WORKER_IDLE_TIMEOUT_MS);
    }).not.toThrow();
  });

  it('returns early when navigator.serviceWorker is missing', () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    const addListenerSpy = vi.spyOn(window, 'addEventListener');
    registerServiceWorker();
    expect(addListenerSpy).not.toHaveBeenCalled();
  });
});
