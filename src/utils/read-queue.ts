// Limit starts as well as concurrency. A fast response must not release a whole
// backlog at once, and delayed timers (e.g. a background tab) must not catch up.
export function createReadQueue(concurrency: number, spacingMs: number) {
  const pending = new Set<() => void>();
  let active = 0;
  let nextStart = 0;
  let scheduled = false;

  function pump() {
    if (scheduled || active >= concurrency || !pending.size) return;
    // A restored background tab can mount queries even with hidden polling disabled.
    // Park the queue itself so returning to the tab does not release all reads at once.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      scheduled = true;
      document.addEventListener(
        'visibilitychange',
        () => {
          scheduled = false;
          pump();
        },
        { once: true },
      );
      return;
    }
    const wait = nextStart - performance.now();
    if (wait > 0) {
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        pump();
      }, wait);
      return;
    }
    active++;
    nextStart = performance.now() + spacingMs;
    pending.values().next().value?.();
    pump();
  }

  return async function run<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      function cancel() {
        pending.delete(start);
        reject(signal?.reason);
      }
      function start() {
        pending.delete(start);
        signal?.removeEventListener('abort', cancel);
        resolve();
      }
      pending.add(start);
      signal?.addEventListener('abort', cancel, { once: true });
      pump();
    });
    try {
      signal?.throwIfAborted();
      return await read();
    } finally {
      active--;
      pump();
    }
  };
}
