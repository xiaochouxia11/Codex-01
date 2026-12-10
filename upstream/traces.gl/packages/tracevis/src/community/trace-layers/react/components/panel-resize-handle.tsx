import { Slot } from '@radix-ui/react-slot';
import { forwardRef } from 'react';
import type { ButtonHTMLAttributes } from 'react';

/** Shared vertical divider appearance; the owning panel supplies resize behavior. */
export type PanelResizeHandleProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** Apply the handle to an existing separator without nesting interactive elements. */
  asChild?: boolean;
  /** Keep the active appearance while the pointer is captured. */
  active?: boolean;
  /** Position inside a right-hand docked panel rather than between flex panels. */
  docked?: boolean;
  /** Use a horizontal divider for a vertically stacked panel group. */
  horizontal?: boolean;
};

/** Theme-aware resize target shared by the catalog and docked inspector. */
export const PanelResizeHandle = forwardRef<HTMLButtonElement, PanelResizeHandleProps>(
  (
    {
      asChild = false,
      active = false,
      docked = false,
      horizontal = false,
      className = '',
      ...props
    },
    ref,
  ) => {
    const Component = asChild ? Slot : 'button';
    return (
      <Component
        {...(!asChild ? { type: 'button' as const } : {})}
        {...props}
        ref={ref}
        data-resize-active={active || undefined}
        data-resize-docked={docked || undefined}
        data-resize-horizontal={horizontal || undefined}
        className={`tracevis-panel-resize-handle ${className}`}
      />
    );
  },
);
PanelResizeHandle.displayName = 'PanelResizeHandle';
