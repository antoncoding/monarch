import Link from 'next/link';
import { ArrowTopRightIcon } from '@radix-ui/react-icons';
import { cn } from '@/utils/components';

function TableHeading({ title, href, className }: { title: string; href?: string; className?: string }) {
  return (
    <h3 className={cn('font-zen text-lg font-normal leading-6 text-primary', className)}>
      {href ? (
        <Link
          href={href}
          className="inline-flex items-center gap-1.5 rounded-md no-underline hover:text-primary hover:underline focus-visible:underline"
        >
          {title}
          <ArrowTopRightIcon className="size-3.5" />
        </Link>
      ) : (
        title
      )}
    </h3>
  );
}

type TableContainerWithHeaderProps = {
  title: string;
  titleHref?: string;
  titleClassName?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

/**
 * Standard table container with header section.
 *
 * Provides consistent styling for tables with:
 * - Title on the left, optionally linked
 * - Optional actions on the right (filters, refresh, settings, etc.)
 * - Responsive overflow handling
 *
 * @example
 * <TableContainerWithHeader
 *   title="Asset Activity"
 *   actions={
 *     <>
 *       <Button variant="ghost" size="sm">
 *         <RefreshIcon />
 *       </Button>
 *       <DropdownMenu>...</DropdownMenu>
 *     </>
 *   }
 * >
 *   <Table>...</Table>
 * </TableContainerWithHeader>
 */
export function TableContainerWithHeader({
  title,
  titleHref,
  titleClassName,
  actions,
  children,
  className,
}: TableContainerWithHeaderProps) {
  return (
    <div className={cn('rounded-lg border border-border bg-surface font-zen', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-1">
        <TableHeading
          title={title}
          href={titleHref}
          className={titleClassName}
        />
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      <div className="overflow-x-auto rounded-b-lg">{children}</div>
    </div>
  );
}

type TableContainerWithDescriptionProps = {
  title: string;
  titleHref?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

/**
 * Expanded table container variant with description support.
 *
 * Features:
 * - Description text below title
 * - Actions are vertically centered
 *
 * @example
 * <TableContainerWithDescription
 *   title="Active Allocations"
 *   description="See where your assets are deployed"
 *   actions={<IconSwitch />}
 * >
 *   <Table>...</Table>
 * </TableContainerWithDescription>
 */
export function TableContainerWithDescription({
  title,
  titleHref,
  description,
  actions,
  children,
  className = '',
}: TableContainerWithDescriptionProps) {
  return (
    <div className={`rounded-lg border border-border bg-surface font-zen ${className}`}>
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-1">
        <div className="flex-1">
          <TableHeading
            title={title}
            href={titleHref}
          />
          {description && <p className="mt-1 text-xs text-secondary">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2 ml-4">{actions}</div>}
      </div>
      <div className="overflow-x-auto rounded-b-lg">{children}</div>
    </div>
  );
}
