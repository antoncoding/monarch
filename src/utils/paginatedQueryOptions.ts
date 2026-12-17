// One retry of a composite query would replay every page and every fallback.
// React Query considers a failed first load stale on every focus and reconnect.
export const FAILURE_COOLDOWN_MS = 5 * 60_000;

export const canRefreshPages = ({ state }: { state: { status: string; errorUpdatedAt: number } }) =>
  state.status !== 'error' || Date.now() - state.errorUpdatedAt >= FAILURE_COOLDOWN_MS;

export const paginatedQueryOptions = {
  retry: false,
  refetchOnMount: canRefreshPages,
  refetchOnReconnect: canRefreshPages,
} as const;
