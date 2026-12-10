import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { useCallback, useState, useSyncExternalStore } from 'react';

import type {
  SpanRef,
  TraceDependencyTraversalBranch,
  TraceDependencyTraversalController,
  TraceDependencyTraversalSpan,
} from '../../trace';

/** Props for the compact selected-span dependency traversal viewer. */
export type TraceDependencyTraversalPanelProps = {
  /** Controller that owns bounded traversal preparation. */
  readonly controller: TraceDependencyTraversalController;
  /** Selects one prepared related span in the host timeline. */
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
  /** Frames one prepared related span in the host timeline. */
  readonly onZoomToSpanRef?: (spanRef: SpanRef) => void;
  /** Whether the section starts expanded. */
  readonly defaultOpen?: boolean;
  /** Optional class name appended to the section root. */
  readonly className?: string;
};

/** Renders engine-prepared upstream and downstream paths without traversing the graph in React. */
export function TraceDependencyTraversalPanel({
  controller,
  onSelectSpanRef,
  onZoomToSpanRef,
  defaultOpen = false,
  className,
}: TraceDependencyTraversalPanelProps) {
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  );
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [open, setOpen] = useState(defaultOpen);
  const projection = snapshot.projection;

  return (
    <section
      aria-label="Dependency paths"
      className={`tracevis-exploration-panel overflow-hidden rounded border border-border bg-card text-card-foreground ${className ?? ''}`}
      data-testid="trace-dependency-traversal-panel"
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
        <span className="font-semibold">Dependency paths</span>
        {!open ? (
          <span className="ml-auto tabular-nums text-muted-foreground">
            {projection.upstream.spans.length} upstream · {projection.downstream.spans.length}{' '}
            downstream
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="border-t border-border">
          <div className="flex min-h-9 items-center gap-2 border-b border-border bg-muted/30 px-2 text-xs">
            <span className="text-muted-foreground">Maximum depth</span>
            <select
              aria-label="Maximum dependency traversal depth"
              className="tracevis-exploration-select h-7 rounded border border-border bg-background px-2 text-xs text-foreground"
              value={snapshot.state.maxDepth}
              onChange={(event) =>
                controller.dispatch({
                  type: 'set-max-depth',
                  maxDepth: Number(event.currentTarget.value),
                })
              }
            >
              {[1, 2, 4, 8, 16].map((depth) => (
                <option key={depth} value={depth}>
                  {depth}
                </option>
              ))}
            </select>
            <span className="ml-auto text-muted-foreground">
              {projection.limits.maxSpans} spans · {projection.limits.maxDependencies} checks max
            </span>
          </div>

          {!projection.adjacencyAvailable ? (
            <p className="px-3 py-3 text-xs text-muted-foreground">
              Bounded traversal is unavailable because this legacy trace has no dependency
              adjacency.
            </p>
          ) : projection.origin == null ? (
            <p className="px-3 py-3 text-xs text-muted-foreground">
              Select a visible span to inspect its dependency paths.
            </p>
          ) : (
            <div className="tracevis-traversal-branches grid max-h-72 min-h-0 overflow-y-auto">
              <TraversalBranchView
                branch={projection.upstream}
                onSelectSpanRef={onSelectSpanRef}
                onZoomToSpanRef={onZoomToSpanRef}
              />
              <TraversalBranchView
                branch={projection.downstream}
                onSelectSpanRef={onSelectSpanRef}
                onZoomToSpanRef={onZoomToSpanRef}
              />
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Renders one prepared directional branch without reading the graph. */
function TraversalBranchView({
  branch,
  onSelectSpanRef,
  onZoomToSpanRef,
}: {
  branch: TraceDependencyTraversalBranch;
  onSelectSpanRef?: (spanRef: SpanRef) => void;
  onZoomToSpanRef?: (spanRef: SpanRef) => void;
}) {
  const upstream = branch.direction === 'upstream';
  const BranchIcon = upstream ? ArrowUpIcon : ArrowDownIcon;
  return (
    <div className="min-w-0">
      <div className="flex h-8 items-center gap-1.5 border-b border-border px-2 text-xs font-semibold">
        <BranchIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        <span>{upstream ? 'Upstream' : 'Downstream'}</span>
        <span className="ml-auto font-normal tabular-nums text-muted-foreground">
          {branch.spans.length} {branch.spans.length === 1 ? 'span' : 'spans'}
          {branch.spans.length > 0
            ? ` · ${branch.dependencies.length} edges · ${branch.inspectedDependencyCount} checked`
            : null}
        </span>
      </div>
      {branch.spans.length === 0 ? (
        <p className="m-0 px-2 py-2 text-xs text-muted-foreground">No visible dependencies.</p>
      ) : (
        <div role="list">
          {branch.spans.map((span) => (
            <TraversalSpanRow
              key={`${branch.direction}:${String(span.spanRef)}`}
              span={span}
              onSelectSpanRef={onSelectSpanRef}
              onZoomToSpanRef={onZoomToSpanRef}
            />
          ))}
        </div>
      )}
      {branch.isTruncated || branch.repeatedSpanCount > 0 ? (
        <p className="border-t border-border px-2 py-1.5 text-xs text-muted-foreground">
          {branch.isTruncated
            ? `Bounded by ${branch.truncationReasons.join(', ')}.`
            : 'Complete within the configured limits.'}
          {branch.repeatedSpanCount > 0
            ? ` ${branch.repeatedSpanCount} repeated or cyclic ${branch.repeatedSpanCount === 1 ? 'reference' : 'references'} skipped.`
            : ''}
        </p>
      ) : null}
    </div>
  );
}

/** Renders one prepared related-span action row. */
function TraversalSpanRow({
  span,
  onSelectSpanRef,
  onZoomToSpanRef,
}: {
  span: TraceDependencyTraversalSpan;
  onSelectSpanRef?: (spanRef: SpanRef) => void;
  onZoomToSpanRef?: (spanRef: SpanRef) => void;
}) {
  return (
    <div role="listitem">
      <button
        type="button"
        className="flex h-8 w-full min-w-0 items-center gap-2 border-b border-border/50 pr-2 text-left text-xs hover:bg-muted"
        style={{ paddingInlineStart: Math.min(span.depth, 8) * 10 + 8 }}
        title={`${span.name}${span.processName ? ` · ${span.processName}` : ''}`}
        onClick={() => onSelectSpanRef?.(span.spanRef)}
        onDoubleClick={() => onZoomToSpanRef?.(span.spanRef)}
      >
        <span className="min-w-0 flex-1 truncate font-medium">{span.name}</span>
        {span.processName ? (
          <span className="max-w-24 truncate text-muted-foreground">{span.processName}</span>
        ) : null}
        <span className="w-14 shrink-0 text-right font-mono tabular-nums text-muted-foreground">
          {formatTraversalDuration(span.durationMs)}
        </span>
      </button>
    </div>
  );
}

/** Formats one finite prepared duration for a compact inspector row. */
function formatTraversalDuration(durationMs: number | null): string {
  if (durationMs == null) {
    return '—';
  }
  if (durationMs >= 1_000) {
    return `${(durationMs / 1_000).toFixed(1)} s`;
  }
  if (durationMs >= 1) {
    return `${durationMs.toFixed(1)} ms`;
  }
  return `${Math.round(durationMs * 1_000)} µs`;
}
