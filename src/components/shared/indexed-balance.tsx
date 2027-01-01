import { Tooltip } from '@/components/ui/tooltip';

export function IndexedBalance() {
  return (
    <Tooltip content="Estimated from Morpho. Transactions require a live balance.">
      <span
        role="img"
        aria-label="Estimated balance from Morpho"
        className="mr-1 cursor-help text-secondary"
      >
        ≈
      </span>
    </Tooltip>
  );
}
