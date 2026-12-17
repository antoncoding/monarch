// Limit starts as well as concurrency. A fast response must not release a whole
// backlog at once, and delayed timers (e.g. a background tab) must not catch up.
export function createReadQueue(concurrency: number, spacingMs: number) {
  const pending: (() => void)[] = [];
  let active = 0;
  let nextStart = 0;
  let scheduled = false;

  function pump() {
    if (scheduled || active >= concurrency || !pending.length) return;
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
    pending.shift()?.();
    pump();
  }

  return async function run<T>(read: () => Promise<T>): Promise<T> {
    await new Promise<void>((resolve) => {
      pending.push(resolve);
      pump();
    });
    try {
      return await read();
    } finally {
      active--;
      pump();
    }
  };
}
