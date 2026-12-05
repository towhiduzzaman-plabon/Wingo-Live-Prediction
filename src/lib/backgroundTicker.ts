/**
 * Unthrottled 1-second background ticker powered by an inline Dedicated Web Worker.
 * Unlike window.setInterval (which browsers throttle to >= 60s when minimized or in a
 * background tab), a Web Worker keeps firing every 1,000ms so live signal sync and
 * history evaluation continue running smoothly while the browser is minimized.
 * Falls back transparently to window.setInterval if Web Workers are unavailable.
 */

export interface BackgroundTickerHandle {
  stop: () => void;
}

const WORKER_SCRIPT = `
let timerId = null;
self.onmessage = function (e) {
  if (e.data === 'start') {
    if (timerId !== null) clearInterval(timerId);
    timerId = setInterval(function () {
      self.postMessage(Date.now());
    }, 1000);
  } else if (e.data === 'stop') {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }
};
`;

export function startBackgroundTicker(onTick: (nowMs: number) => void): BackgroundTickerHandle {
  let stopped = false;
  let worker: Worker | null = null;
  let workerUrl: string | null = null;
  let fallbackInterval: number | null = null;
  let lastTickAt = 0;

  const emitTick = (nowMs: number) => {
    if (stopped) return;
    // Guard against double-firing within 400ms if watchdog + worker overlap
    if (nowMs - lastTickAt < 400) return;
    lastTickAt = nowMs;
    onTick(nowMs);
  };

  if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
      workerUrl = URL.createObjectURL(blob);
      worker = new Worker(workerUrl);
      worker.onmessage = () => {
        emitTick(Date.now());
      };
      worker.onerror = () => {
        // Silently fall back to standard interval if CSP/WebView blocks Worker
        if (worker) {
          worker.terminate();
          worker = null;
        }
        if (fallbackInterval === null && !stopped) {
          fallbackInterval = window.setInterval(() => emitTick(Date.now()), 1000);
        }
      };
      worker.postMessage('start');
    } catch {
      worker = null;
    }
  }

  let releaseWebLock: (() => void) | null = null;

  // Hold a Web Lock while running so Chromium/Edge/Android Chrome will NOT freeze or
  // discard this tab while minimized, keeping background live-signal polling active.
  if (
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    typeof navigator.locks?.request === 'function'
  ) {
    try {
      void navigator.locks.request(
        `wingo_live_signal_keepalive_${Math.random().toString(36).slice(2, 8)}`,
        () =>
          new Promise<void>((resolve) => {
            if (stopped) {
              resolve();
              return;
            }
            releaseWebLock = resolve;
          })
      );
    } catch {
      // Ignore if Web Locks API is restricted in this context
    }
  }

  // Fallback interval if Worker couldn't be created, or lightweight watchdog every 10s
  if (!worker && typeof window !== 'undefined') {
    fallbackInterval = window.setInterval(() => emitTick(Date.now()), 1000);
  } else if (typeof window !== 'undefined') {
    fallbackInterval = window.setInterval(() => {
      if (Date.now() - lastTickAt >= 4000) {
        emitTick(Date.now());
      }
    }, 10000);
  }

  return {
    stop: () => {
      stopped = true;
      if (releaseWebLock) {
        try {
          releaseWebLock();
        } catch {
          // Ignore lock release errors
        }
        releaseWebLock = null;
      }
      if (worker) {
        try {
          worker.postMessage('stop');
          worker.terminate();
        } catch {
          // Ignore worker cleanup errors
        }
        worker = null;
      }
      if (workerUrl) {
        try {
          URL.revokeObjectURL(workerUrl);
        } catch {
          // Ignore URL revoke errors
        }
        workerUrl = null;
      }
      if (fallbackInterval !== null && typeof window !== 'undefined') {
        window.clearInterval(fallbackInterval);
        fallbackInterval = null;
      }
    },
  };
}
