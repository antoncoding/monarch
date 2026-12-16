// Limit starts as well as concurrency. A fast response must not release a whole
// backlog at once, and delayed timers (e.g. a background tab) must not catch up.
export function createReadQueue(concurrency: number, spacingMs: number) {
  const pending: (() => void)[] = [];
  let active = 0;
  let nextStart = 0;
  let scheduled = false;

  function pump() {
    if (scheduled || active >= concurrency || !pending.length) return;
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

// All client reads of Monarch's data API share a small budget, including
// metadata batches and metrics pages started by different components.
const dataRead = createReadQueue(2, 250);
export const fetchMonarchData = (url: string, init?: RequestInit, timeoutMs = 20_000) =>
  dataRead(() => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(timeoutMs) }));
