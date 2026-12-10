import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FocusIcon,
  LocateFixedIcon,
  XIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { formatTimeMs } from '../../trace';
import { Button, Input } from './ui';

import type {
  SpanRef,
  TraceSpanTreeController,
  TraceSpanTreeRow,
  TraceSpanTreeSpanRow,
} from '../../trace';

const TRACE_SPAN_TREE_ROW_HEIGHT_PX = 26;
const TRACE_SPAN_TREE_ROW_OVERSCAN = 8;
const TRACE_SPAN_TREE_FALLBACK_VIEWPORT_HEIGHT_PX = 420;

/** Props for the reusable, application-independent Span Tree panel. */
export type TraceSpanTreePanelProps = {
  /** Optional DOM id used by external toolbar controls. */
  readonly id?: string;
  /** Controller that owns graph traversal, tree state, and immutable row projection. */
  readonly controller: TraceSpanTreeController;
  /** Exact timeline span currently selected by the host, when any. */
  readonly selectedSpanRef?: SpanRef | null;
  /** Selects one projected span in the host timeline. */
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
  /** Frames one projected span in the host timeline after a double click. */
  readonly onZoomToSpanRef?: (spanRef: SpanRef) => void;
  /** Optional close action rendered in the panel header. */
  readonly onClose?: () => void;
  /** Accessible panel heading. */
  readonly title?: string;
  /** Optional class name appended to the panel root. */
  readonly className?: string;
};

/**
 * Renders a virtualized Span Tree from controller-prepared rows without traversing the graph.
 */
export function TraceSpanTreePanel({
  id,
  controller,
  selectedSpanRef = null,
  onSelectSpanRef,
  onZoomToSpanRef,
  onClose,
  title = 'Span Tree',
  className,
}: TraceSpanTreePanelProps) {
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  );
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [durationDraft, setDurationDraft] = useState(String(snapshot.state.minDurationMs));

  useEffect(() => {
    setDurationDraft(String(snapshot.state.minDurationMs));
  }, [snapshot.state.minDurationMs]);

  const commitDurationDraft = useCallback(() => {
    const value = Number(durationDraft);
    controller.dispatch({
      type: 'set-min-duration',
      minDurationMs: Number.isFinite(value) ? Math.max(0, value) : snapshot.state.minDurationMs,
    });
  }, [controller, durationDraft, snapshot.state.minDurationMs]);

  const rows = snapshot.projection.rows;
  const firstRow = rows[0];
  const rootRow: TraceSpanTreeSpanRow | null =
    firstRow?.type === 'span' && firstRow.depth === 0 ? firstRow : null;
  const rootIsSelected = selectedSpanRef != null && snapshot.state.rootSpanRef === selectedSpanRef;

  return (
    <section
      id={id}
      aria-label={title}
      className={`flex min-h-0 flex-col border-l border-border bg-background text-foreground ${className ?? ''}`}
      data-testid="trace-span-tree-panel"
    >
      <header className="flex min-h-10 shrink-0 items-center gap-2 border-b border-border bg-card px-3">
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold">{title}</h2>
        {snapshot.state.focusStack.length > 0 ? (
          <Button
            type="button"
            aria-label="Return to previous Span Tree root"
            size="sm"
            variant="outline"
            onClick={() => controller.dispatch({ type: 'back' })}
          >
            <ChevronLeftIcon aria-hidden="true" className="h-3.5 w-3.5" />
            Back
          </Button>
        ) : null}
        {onClose ? (
          <Button
            type="button"
            aria-label={`Close ${title}`}
            size="icon-sm"
            variant="ghost"
            onClick={onClose}
          >
            <XIcon aria-hidden="true" className="h-4 w-4" />
          </Button>
        ) : null}
      </header>

      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_7rem] gap-2 border-b border-border bg-card p-2">
        <Button
          type="button"
          disabled={selectedSpanRef == null || rootIsSelected}
          className="min-w-0"
          size="sm"
          variant="outline"
          onClick={() => {
            if (selectedSpanRef != null) {
              controller.dispatch({ type: 'set-root', spanRef: selectedSpanRef });
            }
          }}
        >
          <LocateFixedIcon aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Use selection as root</span>
        </Button>
        <label className="grid grid-cols-[1fr_auto] items-center gap-1 text-xs text-muted-foreground">
          <span className="sr-only">Minimum Span Tree duration in milliseconds</span>
          <Input
            aria-label="Minimum Span Tree duration in milliseconds"
            className="h-7 min-w-0 bg-background text-right text-xs"
            min={0}
            step="any"
            type="number"
            value={durationDraft}
            onBlur={commitDurationDraft}
            onChange={(event) => setDurationDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                commitDurationDraft();
                event.currentTarget.blur();
              }
            }}
          />
          <span>ms</span>
        </label>
      </div>

      {snapshot.projection.focusAncestorRows.length > 0 ? (
        <div
          aria-label="Focused Span Tree ancestors"
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 py-1 text-xs text-muted-foreground"
        >
          {snapshot.projection.focusAncestorRows.map((row) => (
            <span key={row.key} className="contents">
              <span className="max-w-36 shrink-0 truncate" title={row.name}>
                {row.name}
              </span>
              <ChevronRightIcon aria-hidden="true" className="h-3 w-3 shrink-0" />
            </span>
          ))}
          <span className="max-w-40 shrink-0 truncate font-medium text-foreground">
            {rootRow?.name ?? 'Focused subtree'}
          </span>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
          Select a span, then use it as the tree root.
        </div>
      ) : (
        <VirtualizedTraceSpanTreeRows
          rows={rows}
          selectedSpanRef={selectedSpanRef}
          controller={controller}
          onSelectSpanRef={onSelectSpanRef}
          onZoomToSpanRef={onZoomToSpanRef}
        />
      )}

      <footer className="shrink-0 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
        {rows.length.toLocaleString()} {rows.length === 1 ? 'row' : 'rows'}
        {snapshot.projection.isTruncated ? ' · bounded result' : ''}
      </footer>
    </section>
  );
}

/** Props consumed by the fixed-height virtualized Span Tree row viewport. */
type VirtualizedTraceSpanTreeRowsProps = {
  /** Controller-prepared flat tree rows. */
  readonly rows: readonly TraceSpanTreeRow[];
  /** Host-selected span ref. */
  readonly selectedSpanRef: SpanRef | null;
  /** Controller receiving fold and focus actions. */
  readonly controller: TraceSpanTreeController;
  /** Optional host timeline selection callback. */
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
  /** Optional host timeline zoom callback. */
  readonly onZoomToSpanRef?: (spanRef: SpanRef) => void;
};

/** Renders only the fixed-height rows intersecting the current scroll viewport. */
function VirtualizedTraceSpanTreeRows({
  rows,
  selectedSpanRef,
  controller,
  onSelectSpanRef,
  onZoomToSpanRef,
}: VirtualizedTraceSpanTreeRowsProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(TRACE_SPAN_TREE_FALLBACK_VIEWPORT_HEIGHT_PX);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const updateViewportHeight = () => {
      if (viewport.clientHeight > 0) {
        setViewportHeight(viewport.clientHeight);
      }
    };
    updateViewportHeight();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(updateViewportHeight);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const startIndex = Math.max(
    0,
    Math.floor(scrollTop / TRACE_SPAN_TREE_ROW_HEIGHT_PX) - TRACE_SPAN_TREE_ROW_OVERSCAN,
  );
  const endIndex = Math.min(
    rows.length,
    Math.ceil((scrollTop + viewportHeight) / TRACE_SPAN_TREE_ROW_HEIGHT_PX) +
      TRACE_SPAN_TREE_ROW_OVERSCAN,
  );

  return (
    <div
      ref={viewportRef}
      aria-label="Span Tree rows"
      className="min-h-0 flex-1 overflow-auto font-mono text-xs"
      role="tree"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      <div
        className="relative min-w-full"
        style={{ height: rows.length * TRACE_SPAN_TREE_ROW_HEIGHT_PX }}
      >
        {rows.slice(startIndex, endIndex).map((row, visibleIndex) => (
          <TraceSpanTreeRowView
            key={row.key}
            row={row}
            rowIndex={startIndex + visibleIndex}
            selectedSpanRef={selectedSpanRef}
            controller={controller}
            onSelectSpanRef={onSelectSpanRef}
            onZoomToSpanRef={onZoomToSpanRef}
          />
        ))}
      </div>
    </div>
  );
}

/** Props for one positioned Span Tree row. */
type TraceSpanTreeRowViewProps = {
  /** Prepared row rendered without graph lookup. */
  readonly row: TraceSpanTreeRow;
  /** Stable row index in the complete projection. */
  readonly rowIndex: number;
  /** Host-selected span ref. */
  readonly selectedSpanRef: SpanRef | null;
  /** Controller receiving fold and focus actions. */
  readonly controller: TraceSpanTreeController;
  /** Optional host timeline selection callback. */
  readonly onSelectSpanRef?: (spanRef: SpanRef) => void;
  /** Optional host timeline zoom callback. */
  readonly onZoomToSpanRef?: (spanRef: SpanRef) => void;
};

/** Renders one prepared span, timing gap, reference, or truncation row. */
function TraceSpanTreeRowView({
  row,
  rowIndex,
  selectedSpanRef,
  controller,
  onSelectSpanRef,
  onZoomToSpanRef,
}: TraceSpanTreeRowViewProps) {
  const rowStyle = {
    height: TRACE_SPAN_TREE_ROW_HEIGHT_PX,
    top: rowIndex * TRACE_SPAN_TREE_ROW_HEIGHT_PX,
    paddingInlineStart: row.depth * 14 + 4,
  };

  if (row.type === 'span') {
    const isSelected = row.spanRef === selectedSpanRef;
    return (
      <div
        aria-expanded={row.hasChildren ? row.isExpanded : undefined}
        aria-level={row.depth + 1}
        aria-selected={isSelected}
        className={`group absolute inset-x-0 flex min-w-max items-center border-b border-border/50 pr-2 ${
          isSelected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/70'
        }`}
        role="treeitem"
        style={rowStyle}
      >
        <button
          type="button"
          aria-label={`${row.isExpanded ? 'Collapse' : 'Expand'} ${row.name}`}
          disabled={!row.hasChildren}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-20"
          onClick={() => controller.dispatch({ type: 'toggle-expanded', spanRef: row.spanRef })}
        >
          {row.isExpanded ? (
            <ChevronDownIcon aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <ChevronRightIcon aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          className="min-w-32 flex-1 truncate text-left"
          title={`${row.name}${row.processName ? ` · ${row.processName}` : ''}`}
          onClick={() => onSelectSpanRef?.(row.spanRef)}
          onDoubleClick={() => onZoomToSpanRef?.(row.spanRef)}
        >
          {row.name}
        </button>
        <span className="mx-2 h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-muted">
          <span
            className="block h-full bg-primary"
            style={{ width: `${Math.min(100, Math.max(2, (row.durationRatio ?? 0) * 100))}%` }}
          />
        </span>
        <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">
          {formatTreeDuration(row.durationMs)}
        </span>
        <button
          type="button"
          aria-label={`Focus Span Tree on ${row.name}`}
          className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus:opacity-100 group-hover:opacity-100"
          onClick={() => controller.dispatch({ type: 'focus', spanRef: row.spanRef })}
        >
          <FocusIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  if (row.type === 'untracked') {
    return (
      <div
        aria-level={row.depth + 1}
        className="absolute inset-x-0 flex min-w-max items-center gap-2 border-b border-border/50 pr-3 italic text-muted-foreground"
        role="treeitem"
        style={rowStyle}
      >
        <span className="inline-flex h-6 w-6 items-center justify-center">⋯</span>
        <span className="flex-1">Untracked time</span>
        <span className="w-16 text-right tabular-nums">{formatTreeDuration(row.durationMs)}</span>
      </div>
    );
  }

  if (row.type === 'reference') {
    return (
      <button
        type="button"
        aria-level={row.depth + 1}
        className="absolute inset-x-0 flex min-w-max items-center gap-2 border-b border-border/50 pr-3 text-left text-muted-foreground hover:bg-muted/70"
        role="treeitem"
        style={rowStyle}
        onClick={() => onSelectSpanRef?.(row.targetSpanRef)}
      >
        <span className="inline-flex h-6 w-6 items-center justify-center">↩</span>
        <span>Repeated span reference</span>
      </button>
    );
  }

  return (
    <div
      aria-level={row.depth + 1}
      className="absolute inset-x-0 flex min-w-max items-center gap-2 border-b border-border/50 pr-3 text-muted-foreground"
      role="treeitem"
      style={rowStyle}
    >
      <span className="inline-flex h-6 w-6 items-center justify-center">⋯</span>
      <span>Additional rows were truncated</span>
    </div>
  );
}

/** Formats one optional prepared row duration without graph access. */
function formatTreeDuration(durationMs: number | null): string {
  return durationMs == null ? '—' : formatTimeMs(durationMs, { roundDigits: 3 });
}
