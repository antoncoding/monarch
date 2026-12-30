import type React from 'react';
import { twMerge } from 'tailwind-merge';

type ModalFooterProps = {
  children: React.ReactNode;
  className?: string;
};

export function ModalFooter({ children, className = '' }: ModalFooterProps) {
  return (
    <div className={twMerge('modal-inset flex items-center justify-end gap-2 py-4 border-t border-border font-zen', className)}>
      {children}
    </div>
  );
}
