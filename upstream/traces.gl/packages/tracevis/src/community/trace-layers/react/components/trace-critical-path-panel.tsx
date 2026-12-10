import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { useCallback, useState, useSyncExternalStore } from 'react';

import type { SpanRef, TraceCriticalPathController, TracePath } from '../../trace';

/** Props for the bounded selected-span critical-path candidate viewer. */
export type TraceCriticalPathPanelProps = {
  /** Controller that owns analysis over the prepared dependency traversal. */
  readonly controller: TraceCriticalPathController;
  /** Selects one prepared path span in the host timeline. */
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
  /** Frames one prepared path span in the host timeline. */
  readonly onZoomToSpanRef?: (spanRef: SpanRef) => void;
  /** Adds the prepared candidate to the host's renderable path list. */
  readonly onHighlightPath?: (path: TracePath) => void;
  /** Removes the prepared candidate from the host's renderable path list. */
  readonly onClearHighlight?: () => void;
  /** Whether the current candidate is highlighted in the host timeline. */
  readonly highlighted?: boolean;
  /** Whether the section starts expanded. */
  readonly defaultOpen?: boolean;
  /** Optional class name appended to the section root. */
  readonly className?: string;
};

/** Renders immutable weighted path analysis without reading or traversing the graph in React. */
export function TraceCriticalPathPanel({
  controller,
  onSelectSpanRef,
  onZoomToSpanRef,
  onHighlightPath,
  onClearHighlight,
  highlighted = false,
  defaultOpen = false,
  className,
}: TraceCriticalPathPanelProps) {
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  );
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [open, setOpen] = useState(defaultOpen);
  const analysis = snapshot.analysis;

  return (
    <section
      aria-label="Critical path candidate"
      className={`tracevis-exploration-panel overflow-hidden rounded border border-border bg-card text-card-foreground ${className ?? ''}`}
      data-testid="trace-critical-path-panel"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-9 w-full items-center gap-2 px-2 text-left text-xs hover:bg-muted"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? (
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        <span className="font-semibold">Critical path candidate</span>
        <span className="ml-auto tabular-nums text-muted-foreground">
          {getCriticalPathSummary(analysis)}
        </span>
      </button>

      {open ? (
        <div className="border-t border-border">
          {analysis.status === 'ready' && analysis.path ? (
            <>
              <div className="flex min-h-9 flex-wrap items-center gap-2 border-b border-border bg-muted/30 p-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {analysis.semanticsLabel}{' '}
                    <span className="font-mono">
                      {formatCriticalPathDuration(analysis.totalWeightMs)}
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    {formatCriticalPathDuration(analysis.spanWeightMs)} spans +{' '}
                    {formatCriticalPathDuration(analysis.dependencyWeightMs)} waits
                  </div>
                </div>
                {onHighlightPath || onClearHighlight ? (
                  <button
                    type="button"
                    className="tracevis-exploration-action ml-auto shrink-0 rounded border border-border bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-accent"
                    aria-pressed={highlighted}
                    onClick={() =>
                      highlighted ? onClearHighlight?.() : onHighlightPath?.(analysis.path!)
                    }
                  >
                    {highlighted ? 'Clear highlight' : 'Highlight path'}
                  </button>
                ) : null}
              </div>
              {analysis.spans.length === 1 ? (
                <p className="m-0 border-b border-border px-2 py-2 text-xs text-muted-foreground">
                  This candidate contains only the selected span; no connected dependencies
                  contribute to this path.
                </p>
              ) : null}
              {!analysis.isComplete ? (
                <p className="border-b border-border bg-muted/20 px-2 py-1.5 text-xs text-muted-foreground">
                  Bounded candidate only; traversal omitted work due to{' '}
                  {analysis.truncations
                    .map((truncation) => `${truncation.direction} ${truncation.reason}`)
                    .join(', ')}
                  .
                </p>
              ) : null}
              <div className="max-h-64 overflow-y-auto" role="list">
                {analysis.spans.map((entry) => (
                  <div key={String(entry.span.spanRef)} role="listitem">
                    <button
                      aria-current={
                        entry.span.spanRef === analysis.origin?.spanRef ? 'true' : undefined
                      }
                      type="button"
                      className="flex min-h-9 w-full min-w-0 items-center gap-2 border-b border-border/50 px-2 text-left text-xs hover:bg-muted"
                      title={`${entry.span.name}${entry.span.processName ? ` · ${entry.span.processName}` : ''}`}
                      onClick={() => onSelectSpanRef?.(entry.span.spanRef)}
                      onDoubleClick={() => onZoomToSpanRef?.(entry.span.spanRef)}
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">{entry.span.name}</span>
                      {entry.span.spanRef === analysis.origin?.spanRef ? (
                        <span className="rounded bg-accent px-1.5 py-0.5 text-accent-foreground">
                          Selected
                        </span>
                      ) : null}
                      {entry.span.processName ? (
                        <span className="max-w-24 truncate text-muted-foreground">
                          {entry.span.processName}
                        </span>
                      ) : null}
                      <span
                        className="w-16 shrink-0 text-right font-mono tabular-nums text-muted-foreground"
                        title="Span contribution"
                      >
                        +{formatCriticalPathDuration(entry.weightMs)}
                      </span>
                      <span
                        className="w-16 shrink-0 text-right font-mono tabular-nums"
                        title="Cumulative path weight"
                      >
                        {formatCriticalPathDuration(entry.cumulativeWeightMs)}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="px-3 py-3 text-xs text-muted-foreground">
              {getCriticalPathEmptyMessage(analysis)}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Builds one compact status summary for the collapsed panel header. */
function getCriticalPathSummary(
  analysis: ReturnType<TraceCriticalPathController['getSnapshot']>['analysis'],
): string {
  switch (analysis.status) {
    case 'ready':
      return `${analysis.spans.length} ${analysis.spans.length === 1 ? 'span' : 'spans'} · ${formatCriticalPathDuration(analysis.totalWeightMs)}`;
    case 'cycle-detected':
      return 'cycle detected';
    case 'invalid-semantics':
      return 'invalid semantics';
    case 'unavailable':
      return 'unavailable';
    case 'empty':
      return 'select a span';
  }
}

/** Explains why no renderable candidate is available. */
function getCriticalPathEmptyMessage(
  analysis: ReturnType<TraceCriticalPathController['getSnapshot']>['analysis'],
): string {
  switch (analysis.status) {
    case 'cycle-detected':
      return `No candidate is claimed because the eligible bounded graph contains a cycle (${analysis.cycleSpanRefs.length} ${analysis.cycleSpanRefs.length === 1 ? 'span' : 'spans'} in the topological residue). Use adapter semantics that exclude cycle-closing edges.`;
    case 'invalid-semantics':
      return analysis.error
        ? `The configured analysis semantics are invalid: ${analysis.error}`
        : 'The configured analysis semantics are invalid.';
    case 'unavailable':
      return 'Critical-path analysis is unavailable because this legacy trace has no dependency adjacency.';
    case 'empty':
      return 'Select a visible span to compute a bounded critical-path candidate.';
    case 'ready':
      return 'No renderable critical-path candidate is available.';
  }
}

/** Formats one non-negative prepared analysis weight for compact display. */
function formatCriticalPathDuration(durationMs: number): string {
  if (durationMs >= 1_000) {
    return `${(durationMs / 1_000).toFixed(1)} s`;
  }
  if (durationMs >= 1) {
    return `${durationMs.toFixed(1)} ms`;
  }
  return `${Math.round(durationMs * 1_000)} µs`;
}
