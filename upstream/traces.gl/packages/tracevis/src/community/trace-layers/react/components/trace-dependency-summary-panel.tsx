import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { useCallback, useState, useSyncExternalStore } from 'react';

import type { SpanRef, TraceDependencySummaryController } from '../../trace';

/** Props for the bounded selected-span dependency and latency summary. */
export type TraceDependencySummaryPanelProps = {
  /** Controller that owns summary preparation over bounded dependency traversal. */
  readonly controller: TraceDependencySummaryController;
  /** Selects the span related to the longest retained wait. */
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
  /** Frames the span related to the longest retained wait. */
  readonly onZoomToSpanRef?: (spanRef: SpanRef) => void;
  /** Whether the section starts expanded. */
  readonly defaultOpen?: boolean;
  /** Optional class name appended to the section root. */
  readonly className?: string;
};

/** Renders prepared dependency summaries without reading or traversing the graph in React. */
export function TraceDependencySummaryPanel({
  controller,
  onSelectSpanRef,
  onZoomToSpanRef,
  defaultOpen = false,
  className,
}: TraceDependencySummaryPanelProps) {
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  );
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller]);
  const { summary } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [open, setOpen] = useState(defaultOpen);
  const longestSpanRef = summary.longestWait?.relatedSpan?.spanRef;

  return (
    <section
      aria-label="Dependency summary"
      className={`overflow-hidden rounded border border-border bg-card text-card-foreground ${className ?? ''}`}
      data-tracevis-component="trace-dependency-summary-panel"
      data-testid="trace-dependency-summary-panel"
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
        <span className="font-semibold">Dependency summary</span>
        <span className="ml-auto tabular-nums text-muted-foreground">
          {getSummaryLabel(summary)}
        </span>
      </button>

      {open ? (
        <div className="border-t border-border">
          {summary.status === 'ready' ? (
            <>
              <div className="grid grid-cols-3 divide-x divide-border border-b border-border text-center text-xs">
                <SummaryMetric label="Fan-in" value={String(summary.upstream.directEdgeCount)} />
                <SummaryMetric label="Fan-out" value={String(summary.downstream.directEdgeCount)} />
                <SummaryMetric label="Blocked" value={formatDuration(summary.blockedTimeMs)} />
              </div>
              {!summary.isComplete ? (
                <p className="border-b border-border bg-muted/20 px-2 py-1.5 text-xs text-muted-foreground">
                  Bounded summary; traversal omitted work due to{' '}
                  {summary.truncations
                    .map((truncation) => `${truncation.direction} ${truncation.reason}`)
                    .join(', ')}
                  .
                </p>
              ) : null}
              {summary.longestWait ? (
                <button
                  type="button"
                  disabled={longestSpanRef == null}
                  className="flex min-h-9 w-full items-center gap-2 border-b border-border px-2 text-left text-xs hover:bg-muted disabled:cursor-default"
                  onClick={() => longestSpanRef != null && onSelectSpanRef?.(longestSpanRef)}
                  onDoubleClick={() => longestSpanRef != null && onZoomToSpanRef?.(longestSpanRef)}
                >
                  <span className="text-muted-foreground">Longest wait</span>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {summary.longestWait.relatedSpan?.name ??
                      summary.longestWait.dependency.dependencyId}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatDuration(summary.longestWait.waitTimeMs)}
                  </span>
                </button>
              ) : null}
              <SummaryGroups title="Processes" groups={summary.processGroups} />
              <SummaryGroups title="Categories" groups={summary.categoryGroups} />
            </>
          ) : (
            <p className="px-3 py-3 text-xs text-muted-foreground">
              {summary.status === 'empty'
                ? 'Select a visible span to summarize its bounded dependency neighborhood.'
                : 'Dependency summaries are unavailable because this legacy trace has no dependency adjacency.'}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Renders one compact numeric summary tile. */
function SummaryMetric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="px-2 py-2">
      <div className="font-mono font-semibold tabular-nums">{value}</div>
      <div className="text-muted-foreground">{label}</div>
    </div>
  );
}

/** Renders one bounded group dimension. */
function SummaryGroups({
  title,
  groups,
}: {
  readonly title: string;
  readonly groups: ReturnType<
    TraceDependencySummaryController['getSnapshot']
  >['summary']['processGroups'];
}) {
  if (groups.length === 0) {
    return null;
  }
  return (
    <div className="border-b border-border px-2 py-2 text-xs last:border-b-0">
      <div className="mb-1 font-medium">{title}</div>
      {groups.map((group) => (
        <div key={group.id} className="flex min-w-0 items-center gap-2 py-0.5">
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{group.label}</span>
          <span className="tabular-nums">{group.edgeCount}</span>
          <span className="w-14 text-right font-mono tabular-nums">
            {formatDuration(group.totalWaitTimeMs)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Builds one compact status summary for the collapsed panel header. */
function getSummaryLabel(
  summary: ReturnType<TraceDependencySummaryController['getSnapshot']>['summary'],
): string {
  if (summary.status === 'empty') {
    return 'select a span';
  }
  if (summary.status === 'unavailable') {
    return 'unavailable';
  }
  return `${summary.neighborhoodEdgeCount} ${summary.neighborhoodEdgeCount === 1 ? 'edge' : 'edges'} · ${formatDuration(summary.totalWaitTimeMs)}`;
}

/** Formats one non-negative prepared wait value for compact display. */
function formatDuration(durationMs: number): string {
  if (durationMs >= 1_000) {
    return `${(durationMs / 1_000).toFixed(1)} s`;
  }
  if (durationMs >= 1) {
    return `${durationMs.toFixed(1)} ms`;
  }
  return `${Math.round(durationMs * 1_000)} µs`;
}
