import { Button } from '@/components/ui/button';

export function PositionsLoadError({ message, isRetrying, onRetry }: { message: string; isRetrying: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded bg-surface p-4 text-sm"
    >
      <p className="text-secondary">{message}</p>
      <Button
        variant="surface"
        size="sm"
        onClick={onRetry}
        disabled={isRetrying}
      >
        Retry
      </Button>
    </div>
  );
}
