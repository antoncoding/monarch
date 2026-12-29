import Link from 'next/link';
import { ArrowTopRightIcon } from '@radix-ui/react-icons';

function TableHeading({ title, href }: { title: React.ReactNode; href?: string }) {
  if (typeof title !== 'string') return title;
  return (
    <h3 className="font-monospace text-xs uppercase text-secondary">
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
  title: React.ReactNode;
  titleHref?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

/**
 * Standard table container with header section.
 *
 * Provides consistent styling for tables with:
 * - Title on the left (uppercase, monospace font)
 * - Optional actions on the right (filters, refresh, settings, etc.)
 * - Separator border between header and content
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
export function TableContainerWithHeader({ title, titleHref, actions, children, className = '' }: TableContainerWithHeaderProps) {
  return (
    <div className={`rounded-lg border border-border bg-surface font-inter shadow-sm ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <TableHeading
          title={title}
          href={titleHref}
        />
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      <div className="overflow-x-auto pb-4">{children}</div>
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
 * - Larger title with primary color (not secondary)
 * - Description text below title
 * - More vertical padding in header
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
    <div className={`rounded-lg border border-border bg-surface font-inter shadow-sm ${className}`}>
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <div className="flex-1">
          <TableHeading
            title={title}
            href={titleHref}
          />
          {description && <p className="mt-1 text-xs text-secondary">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2 ml-4">{actions}</div>}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}
