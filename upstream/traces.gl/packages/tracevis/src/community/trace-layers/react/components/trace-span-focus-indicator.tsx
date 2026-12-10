import type { ReactNode } from 'react';

/** Props for the reusable selected-span focus indicator. */
export type TraceSpanFocusIndicatorProps = {
  /** Whether the mounted engine has a primary selected span. */
  readonly selected: boolean;
  /** Whether any span currently owns focused layout mode. */
  readonly focused: boolean;
  /** Optional compact badge or label describing the focused span. */
  readonly focusedSpanContent?: ReactNode;
  /** Optional controls rendered between the focused span label and exit action. */
  readonly secondaryActions?: ReactNode;
  /** Enters focused mode for the selection or exits the currently focused span. */
  readonly onToggleFocus: () => void;
  /** Optional classes appended to the centered indicator root. */
  readonly className?: string;
};

/** Renders a focus hint for selection and an actionable status dock while focused. */
export function TraceSpanFocusIndicator({
  selected,
  focused,
  focusedSpanContent,
  secondaryActions,
  onToggleFocus,
  className = '',
}: TraceSpanFocusIndicatorProps) {
  if (!selected) {
    return null;
  }

  // Leave the 36px timeline header plus a 12px gap unobstructed in both focus states.
  const rootClassName = [
    'absolute left-1/2 top-12 z-20 flex max-w-[min(90vw,42rem)] -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-popover/95 px-3 py-1.5 text-xs text-popover-foreground shadow-md backdrop-blur',
    focused ? 'pointer-events-auto' : 'pointer-events-none',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (!focused) {
    return (
      <div
        className={rootClassName}
        data-testid="span-focus-hint"
        title="F or Shift-click to focus on span"
      >
        <span className="shrink-0">
          <kbd className="font-mono">F</kbd> or <kbd className="font-mono">Shift-click</kbd> to
          focus on span
        </span>
      </div>
    );
  }

  return (
    <div className={rootClassName} data-testid="focused-span-indicator" role="status">
      <span className="shrink-0">Focused on</span>
      {focusedSpanContent ? <span className="min-w-0">{focusedSpanContent}</span> : null}
      {secondaryActions}
      <button
        type="button"
        className="h-6 shrink-0 rounded border border-border bg-card px-2 font-medium text-foreground transition-colors hover:bg-muted"
        aria-label="Exit focused span mode"
        title="Exit focused span mode (F or Esc)"
        onClick={onToggleFocus}
      >
        Exit focus <kbd className="ml-1 font-mono">F</kbd>
      </button>
    </div>
  );
}
