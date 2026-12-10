import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { SpanRef } from '../../trace';

/** One available previous/next navigation scope in the selected-span inspector. */
export type TraceSpanInspectorNavigationScope = {
  /** Stable scope identifier retained while the selected span changes. */
  readonly id: 'communication' | 'stream' | 'same-name' | 'critical-path';
  /** Compact user-facing scope name. */
  readonly label: string;
  /** Short explanation exposed on the scope selector. */
  readonly description: string;
  /** One-based current position and total count. */
  readonly positionLabel: string;
  /** Previous target in this scope, or null at the first item. */
  readonly previousSpanRef: SpanRef | null;
  /** Next target in this scope, or null at the last item. */
  readonly nextSpanRef: SpanRef | null;
};

/** Props for the compact scope-based inspector navigation dock. */
export type TraceSpanInspectorNavigationProps = {
  /** Available navigation scopes for the selected span. */
  readonly scopes: readonly TraceSpanInspectorNavigationScope[];
  /** Optional host-owned scope id retained across inspector remounts. */
  readonly selectedScopeId?: TraceSpanInspectorNavigationScope['id'] | null;
  /** Reports scope changes so a host can retain them across inspector remounts. */
  readonly onSelectedScopeIdChange?: (
    scopeId: TraceSpanInspectorNavigationScope['id'] | null,
  ) => void;
  /** Navigates to one exact span selected by the dock. */
  readonly onNavigateToSpanRef: (spanRef: SpanRef) => void;
};

/** Renders a scope selector and previous/next controls below an inspector. */
export function TraceSpanInspectorNavigation({
  scopes,
  selectedScopeId: controlledSelectedScopeId,
  onSelectedScopeIdChange,
  onNavigateToSpanRef,
}: TraceSpanInspectorNavigationProps) {
  const [internalSelectedScopeId, setInternalSelectedScopeId] = useState<
    TraceSpanInspectorNavigationScope['id'] | null
  >(null);
  const selectedScopeId =
    controlledSelectedScopeId === undefined ? internalSelectedScopeId : controlledSelectedScopeId;
  const selectedScope = scopes.find((scope) => scope.id === selectedScopeId) ?? scopes[0] ?? null;
  const resolvedScopeId = selectedScope?.id ?? null;

  useEffect(() => {
    if (selectedScopeId !== resolvedScopeId) {
      setInternalSelectedScopeId(resolvedScopeId);
      onSelectedScopeIdChange?.(resolvedScopeId);
    }
  }, [onSelectedScopeIdChange, resolvedScopeId, selectedScopeId]);

  if (!selectedScope) {
    return null;
  }

  return (
    <div
      aria-label="Span inspector navigation"
      className="flex h-9 min-h-9 items-center gap-2 border-t border-border bg-background px-2 text-xs"
    >
      <span className="shrink-0 font-semibold uppercase tracking-wide text-muted-foreground">
        Navigate
      </span>
      <select
        aria-label="Navigation scope"
        className="h-6 min-w-0 max-w-40 rounded border border-border bg-card px-2 font-medium text-foreground outline-none transition-colors hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
        title={selectedScope.description}
        value={selectedScope.id}
        onChange={(event) => {
          const scopeId = event.currentTarget.value as TraceSpanInspectorNavigationScope['id'];
          setInternalSelectedScopeId(scopeId);
          onSelectedScopeIdChange?.(scopeId);
        }}
      >
        {scopes.map((scope) => (
          <option key={scope.id} value={scope.id} title={scope.description}>
            {scope.label}
          </option>
        ))}
      </select>
      <span
        className="min-w-0 flex-1 truncate text-muted-foreground"
        title={selectedScope.description}
      >
        {selectedScope.description}
      </span>
      <div className="grid h-6 shrink-0 grid-cols-[1.5rem_minmax(3.5rem,auto)_1.5rem] overflow-hidden rounded border border-border bg-card">
        <button
          type="button"
          aria-label={`Previous block in ${selectedScope.label}`}
          className="inline-flex appearance-none items-center justify-center border-0 bg-transparent p-0 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          disabled={selectedScope.previousSpanRef == null}
          onClick={() => {
            if (selectedScope.previousSpanRef != null) {
              onNavigateToSpanRef(selectedScope.previousSpanRef);
            }
          }}
        >
          <ChevronLeftIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
        <span className="inline-flex items-center justify-center border-x border-border px-2 font-mono font-semibold text-foreground">
          {selectedScope.positionLabel}
        </span>
        <button
          type="button"
          aria-label={`Next block in ${selectedScope.label}`}
          className="inline-flex appearance-none items-center justify-center border-0 bg-transparent p-0 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
          disabled={selectedScope.nextSpanRef == null}
          onClick={() => {
            if (selectedScope.nextSpanRef != null) {
              onNavigateToSpanRef(selectedScope.nextSpanRef);
            }
          }}
        >
          <ChevronRightIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
