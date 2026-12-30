import type React from 'react';
import { useCallback } from 'react';
import { Root, Portal, Overlay, Content, Title } from '@radix-ui/react-dialog';
import { VisuallyHidden } from '@radix-ui/react-visually-hidden';

import { cn } from '@/utils/components';

export type ModalVariant = 'standard' | 'compact' | 'custom';
export type ModalZIndex = 'base' | 'process' | 'selection' | 'settings' | 'top' | 'custom';

type ModalProps = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode | ((onClose: () => void) => React.ReactNode);
  title?: string;
  zIndex?: ModalZIndex;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl' | 'full';
  isDismissable?: boolean;
  hideCloseButton?: boolean;
  scrollBehavior?: 'inside' | 'outside' | 'normal';
  backdrop?: 'transparent' | 'opaque' | 'blur';
  className?: string;
  flexibleWidth?: boolean; // Removes max-width constraint, lets content determine width up to w-[90vw]
};

const Z_INDEX_MAP: Record<ModalZIndex, { wrapper: string; backdrop: string }> = {
  base: { wrapper: 'z-[2000]', backdrop: 'z-[1990]' },
  process: { wrapper: 'z-[2600]', backdrop: 'z-[2590]' },
  settings: { wrapper: 'z-[3000]', backdrop: 'z-[2990]' },
  selection: { wrapper: 'z-[3200]', backdrop: 'z-[3190]' },
  top: { wrapper: 'z-[3400]', backdrop: 'z-[3390]' },
  custom: { wrapper: '', backdrop: '' },
};

const SIZE_MAP: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
  '5xl': 'max-w-5xl',
  full: 'max-w-full',
};

// Native scrollbars take space on some desktops, while overlay scrollbars
// take none. The stable gutter keeps that width constant for this scrollport.
export function alignModalScrollport(node: HTMLDivElement | null) {
  if (!node) return;
  const borders = getComputedStyle(node);
  const gutter =
    node.offsetWidth - node.clientWidth - Number.parseFloat(borders.borderLeftWidth) - Number.parseFloat(borders.borderRightWidth);
  node.style.setProperty('--modal-scrollbar', `${Math.max(0, gutter)}px`);
}

export function Modal({
  isOpen,
  onOpenChange,
  children,
  title = 'Dialog',
  zIndex = 'base',
  size = 'xl',
  isDismissable = true,
  hideCloseButton = true,
  scrollBehavior = 'inside',
  backdrop = 'blur',
  className = '',
  flexibleWidth = false,
}: ModalProps) {
  const zIndexClasses = Z_INDEX_MAP[zIndex];
  const backdropStyle =
    backdrop === 'transparent' ? 'bg-transparent' : backdrop === 'opaque' ? 'bg-black/60' : 'bg-slate-950/40 backdrop-blur-sm';

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open && !isDismissable) return;
      onOpenChange(open);
    },
    [isDismissable, onOpenChange],
  );

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  return (
    <Root
      open={isOpen}
      onOpenChange={handleOpenChange}
      modal
    >
      <Portal>
        <Overlay className={cn('monarch-backdrop fixed inset-0', zIndexClasses.backdrop, backdropStyle)} />
        <Content
          ref={scrollBehavior === 'inside' ? alignModalScrollport : undefined}
          onOpenAutoFocus={(event) => {
            // Start on the dialog itself. Tab moves to the first control without opening on a highlighted action.
            if (event.currentTarget instanceof HTMLElement) {
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
          className={cn(
            'fixed left-[50%] top-[50%] translate-x-[-50%] translate-y-[-50%]',
            flexibleWidth ? 'max-w-[90vw]' : 'w-[90vw]',
            'monarch-modal rounded-xl border border-border bg-surface text-primary shadow-xl font-zen focus:outline-none',
            zIndexClasses.wrapper,
            !flexibleWidth && SIZE_MAP[size],
            scrollBehavior === 'inside' && 'monarch-scrollport max-h-[85vh] overflow-y-auto',
            className,
          )}
          onPointerDownOutside={(e) => {
            if (!isDismissable) {
              e.preventDefault();
            }
          }}
          onEscapeKeyDown={(e) => {
            if (!isDismissable) {
              e.preventDefault();
            }
          }}
        >
          <VisuallyHidden>
            <Title>{title}</Title>
          </VisuallyHidden>
          {typeof children === 'function' ? children(handleClose) : children}
        </Content>
      </Portal>
    </Root>
  );
}
