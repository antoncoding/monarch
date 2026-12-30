import type React from 'react';
import { Cross2Icon } from '@radix-ui/react-icons';
import { twMerge } from 'tailwind-merge';

export type ModalHeaderVariant = 'standard' | 'compact';

export type ModalHeaderAction = {
  icon: React.ReactNode;
  onClick: () => void;
  ariaLabel: string;
};

type ModalHeaderProps = {
  title: string | React.ReactNode;
  description?: string | React.ReactNode;
  mainIcon?: React.ReactNode;
  variant?: ModalHeaderVariant;
  children?: React.ReactNode;
  className?: string;
  actions?: React.ReactNode;
  onClose?: () => void;
  showCloseButton?: boolean;
  closeButtonAriaLabel?: string;
  auxiliaryAction?: ModalHeaderAction;
};

export function ModalHeader({
  title,
  description,
  mainIcon,
  variant = 'standard',
  children,
  className = '',
  actions,
  onClose,
  showCloseButton = true,
  closeButtonAriaLabel = 'Close modal',
  auxiliaryAction,
}: ModalHeaderProps) {
  const isStandard = variant === 'standard';
  const paddingClass = isStandard ? 'pt-5 pb-3' : 'pt-4 pb-3';
  const titleSizeClass = isStandard ? 'text-2xl' : 'text-lg';
  const descriptionSizeClass = isStandard ? 'text-sm' : 'text-xs';
  const iconButtonBaseClass = 'monarch-quiet-action flex size-8 items-center justify-center';

  if (children) {
    return <div className={twMerge('modal-inset flex flex-col gap-1 font-zen font-normal', paddingClass, className)}>{children}</div>;
  }

  return (
    <div className={twMerge('modal-inset flex flex-col gap-1 font-zen font-normal', paddingClass, className)}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3 text-primary">
          {mainIcon && <div className="shrink-0">{mainIcon}</div>}
          <div className={`min-w-0 ${titleSizeClass} leading-tight [overflow-wrap:anywhere]`}>{title}</div>
        </div>
        {(actions || auxiliaryAction || (onClose && showCloseButton)) && (
          <div className="flex shrink-0 items-center gap-2">
            {actions}
            {auxiliaryAction && (
              <button
                type="button"
                onClick={auxiliaryAction.onClick}
                aria-label={auxiliaryAction.ariaLabel}
                className={iconButtonBaseClass}
              >
                {auxiliaryAction.icon}
              </button>
            )}
            {onClose && showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label={closeButtonAriaLabel}
                className={`${iconButtonBaseClass} -mr-2`}
              >
                <Cross2Icon className="size-4" />
              </button>
            )}
          </div>
        )}
      </div>
      {description && <div className={`${descriptionSizeClass} text-secondary`}>{description}</div>}
    </div>
  );
}
