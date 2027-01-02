import { CircleBackslashIcon } from '@radix-ui/react-icons';
import { LuArrowRightLeft } from 'react-icons/lu';

export function ExclusionIcon() {
  return (
    <CircleBackslashIcon
      role="img"
      aria-label="Exclusions"
      className="size-3.5 shrink-0 text-secondary"
    />
  );
}

export function SelectionLabel({ children, excluded, title }: { children: string; excluded?: boolean; title?: string }) {
  return (
    <span
      title={title}
      className={excluded ? 'line-through decoration-foreground/60' : undefined}
    >
      {children}
    </span>
  );
}

type SelectionActionsProps = {
  title: string;
  active: boolean;
  inverted?: boolean;
  onInvert: () => void;
  onClear: () => void;
};

export function SelectionActions({ title, active, inverted, onInvert, onClear }: SelectionActionsProps) {
  return (
    <div className="-mx-1 flex shrink-0 items-center gap-0.5 text-xs">
      <button
        type="button"
        aria-label={`Invert ${title} selection`}
        aria-pressed={inverted}
        disabled={!active}
        onClick={onInvert}
        className="monarch-quiet-action inline-flex h-6 items-center gap-0.5 px-1 aria-pressed:bg-primary/15 aria-pressed:text-primary disabled:opacity-50 pointer-coarse:h-8"
      >
        <LuArrowRightLeft
          aria-hidden="true"
          size={14}
        />
        Invert
      </button>
      <span
        aria-hidden="true"
        className="h-3 border-l border-border"
      />
      <button
        type="button"
        aria-label={`Clear ${title}`}
        disabled={!active}
        onClick={onClear}
        className="monarch-quiet-action h-6 px-1 disabled:opacity-50 pointer-coarse:h-8"
      >
        Clear
      </button>
    </div>
  );
}
