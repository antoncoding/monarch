import { MONARCH_PRIMARY } from '@/constants/chartColors';

type AllocationRingProps = {
  percentage: number;
  capPercentage?: number;
  compact?: boolean;
  muted?: boolean;
  strokeLinecap?: 'round' | 'butt';
};

// Normalize the circumference to 100. Only the graphic is bounded, since
// amounts due at maturity can exceed the current value of a vault.
const offset = (percentage: number) => 100 - Math.min(Math.max(percentage, 0), 100);

export function AllocationRing({ percentage, capPercentage, compact, muted, strokeLinecap = 'round' }: AllocationRingProps) {
  const size = compact ? 16 : 20;
  const circle = { cx: size / 2, cy: size / 2, r: compact ? 6 : 8, pathLength: 100 };

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0 -rotate-90"
      fill="none"
      strokeWidth={compact ? 2 : 3}
      strokeLinecap={strokeLinecap}
    >
      <circle
        {...circle}
        stroke="currentColor"
        className="text-gray-200 dark:text-gray-700"
      />
      {capPercentage !== undefined && (
        <circle
          {...circle}
          stroke="currentColor"
          strokeDasharray={100}
          strokeDashoffset={offset(capPercentage)}
          className="text-gray-400 dark:text-gray-500"
        />
      )}
      <circle
        {...circle}
        stroke={muted ? 'currentColor' : MONARCH_PRIMARY}
        strokeDasharray={100}
        strokeDashoffset={offset(percentage)}
        className={muted ? 'text-gray-300 dark:text-gray-600' : undefined}
      />
    </svg>
  );
}
