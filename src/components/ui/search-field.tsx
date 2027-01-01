import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { cn } from '@/utils/components';

type SearchFieldProps = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'children'> & {
  variant?: 'outlined' | 'quiet';
  trailing?: ReactNode;
  onSearch?: () => void;
};

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(
  ({ variant = 'outlined', className, trailing, onSearch, ...props }, ref) => {
    const Wrapper = onSearch ? 'div' : 'label';
    const icon = <MagnifyingGlassIcon className="size-4 shrink-0" aria-hidden="true" />;
    return (
      <Wrapper
        className={cn(
          'flex h-9 min-w-0 items-center gap-2 rounded-md px-3 font-zen text-sm leading-5 text-secondary',
          variant === 'quiet' ? 'bg-hovered focus-within:text-foreground' : 'border border-border bg-surface focus-within:border-ring',
          className,
        )}
      >
        {onSearch ? (
          <button
            type="button"
            onClick={onSearch}
            aria-label={props['aria-label']}
            className="-mx-1 rounded p-1 hover:text-primary focus-visible:outline-2"
          >
            {icon}
          </button>
        ) : (
          icon
        )}
        <input
          {...props}
          ref={ref}
          type="search"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          autoComplete="off"
          className="min-w-0 flex-1 border-0 bg-transparent p-0 font-zen text-sm leading-5 text-foreground shadow-none outline-none"
        />
        {trailing}
      </Wrapper>
    );
  },
);
SearchField.displayName = 'SearchField';
