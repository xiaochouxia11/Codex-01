import { useEffect, useRef } from 'react';

import { cn } from './ui';

import type { ReactNode } from 'react';

/** Props for a toolbar-anchored overlay panel. */
export type TraceToolbarPopoverProps = {
  /** Trigger control rendered at the popover anchor. */
  readonly children: ReactNode;
  /** Overlay content rendered below the trigger while open. */
  readonly content: ReactNode;
  /** Optional classes appended to the positioned overlay wrapper. */
  readonly contentClassName?: string;
  /** Whether the overlay is visible. */
  readonly open: boolean;
  /** Publishes visibility changes, including outside-click dismissal. */
  readonly onOpenChange: (open: boolean) => void;
};

/**
 * Anchors one toolbar panel below its trigger without changing toolbar layout.
 *
 * The wrapper also keeps pointer interactions inside Radix portal-backed menus from being treated
 * as outside clicks, so select controls can be composed safely inside any toolbar popover.
 */
export function TraceToolbarPopover({
  children,
  content,
  contentClassName,
  open,
  onOpenChange,
}: TraceToolbarPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);

  // Dismiss the overlay when pointer interaction leaves both its anchor and Radix child menus.
  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (
        !popoverRef.current?.contains(target) &&
        !target.closest('[data-radix-popper-content-wrapper]')
      ) {
        onOpenChange(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [onOpenChange, open]);

  return (
    <div className="relative" ref={popoverRef}>
      {children}
      {open ? (
        <div className={cn('absolute left-0 top-[calc(100%+0.5rem)] z-50', contentClassName)}>
          {content}
        </div>
      ) : null}
    </div>
  );
}
