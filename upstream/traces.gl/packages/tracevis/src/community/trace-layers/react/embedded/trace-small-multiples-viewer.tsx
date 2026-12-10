import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { buildTraceSmallMultiplesLayout, TraceSmallMultiplesController } from '../../trace';
import { EmbeddedTraceViewer } from './embedded-trace-viewer';

import type {
  EmbeddedTraceController,
  EmbeddedTraceHost,
  TraceEngine,
  TraceSmallMultiplesAlignmentMode,
} from '../../trace';
import type { DeckTraceGraphReactConfig } from '../components/deck-trace-graph/deck-trace-graph';

const MemoizedEmbeddedTraceViewer = memo(EmbeddedTraceViewer);

/** One independently rendered trace in a reusable small-multiples grid. */
export type TraceSmallMultiplesViewerItem = {
  /** Unique stable identity retained across immutable graph replacements. */
  readonly id: string;
  /** Human-readable card title. */
  readonly label: string;
  /** Mounted engine that prepares this trace's independent render state. */
  readonly engine: TraceEngine;
  /** Generic bounded source family published by the embedded controller. */
  readonly sourceKind: string;
};

/** Props for the reusable synchronized trace small-multiples viewer. */
export type TraceSmallMultiplesViewerProps = {
  /** Input-ordered trace viewers, bounded by `MAX_TRACE_SMALL_MULTIPLES`. */
  readonly items: readonly TraceSmallMultiplesViewerItem[];
  /** Shared host capabilities exposed to each embedded trace card. */
  readonly host: EmbeddedTraceHost;
  /** Optional outer classes. */
  readonly className?: string;
  /** Optional React-only deck configuration shared by every card. */
  readonly reactConfig?: DeckTraceGraphReactConfig;
  /** Optional React-only deck configuration for the first card, falling back to `reactConfig`. */
  readonly primaryReactConfig?: DeckTraceGraphReactConfig;
  /** Semantic color mode applied to the shared React surface. */
  readonly themeMode?: 'light' | 'dark';
  /** Initial cross-trace time mapping. */
  readonly alignmentMode?: TraceSmallMultiplesAlignmentMode;
  /** Whether viewport synchronization starts enabled. */
  readonly synchronizeViewports?: boolean;
  /** Preferred minimum width of one trace card. */
  readonly minCellWidthPx?: number;
  /** Maximum number of responsive grid columns. */
  readonly maxColumns?: number;
  /** Deterministic available width override for tests or non-DOM hosts. */
  readonly availableWidthPx?: number;
  /** Receives the mounted coordinator and a null notification when detached. */
  readonly onControllerChange?: (controller: TraceSmallMultiplesController | null) => void;
  /** Receives the first trace's embedded controller for bounded host integrations. */
  readonly onPrimaryControllerChange?: (controller: EmbeddedTraceController | null) => void;
};

/** Renders independently prepared trace viewers in one synchronized responsive grid. */
export function TraceSmallMultiplesViewer({
  items,
  host,
  className,
  reactConfig,
  primaryReactConfig,
  themeMode = 'light',
  alignmentMode = 'starts',
  synchronizeViewports = true,
  minCellWidthPx = 360,
  maxColumns = 3,
  availableWidthPx,
  onControllerChange,
  onPrimaryControllerChange,
}: TraceSmallMultiplesViewerProps) {
  const traceInputs = useMemo(
    () =>
      items.map(({ id, label, engine }) => {
        const traceGraph = engine.getSnapshot().primaryTraceGraph;
        return {
          id,
          label,
          minTimeMs: traceGraph.minTimeMs,
          maxTimeMs: traceGraph.maxTimeMs,
        };
      }),
    [items],
  );
  const [controller] = useState(
    () =>
      new TraceSmallMultiplesController({
        traces: traceInputs,
        alignmentMode,
        synchronizeViewports,
      }),
  );
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(() => listener()),
    [controller],
  );
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const readyTraceCount = snapshot.traces.filter(({ ready }) => ready).length;
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerMountGenerationRef = useRef(0);
  const [measuredWidthPx, setMeasuredWidthPx] = useState(0);

  useLayoutEffect(() => {
    controller.syncTraces(traceInputs);
  }, [controller, traceInputs]);

  useEffect(() => {
    controller.setAlignmentMode(alignmentMode);
  }, [alignmentMode, controller]);

  useEffect(() => {
    controller.setViewportSynchronizationEnabled(synchronizeViewports);
  }, [controller, synchronizeViewports]);

  useEffect(() => {
    const mountGeneration = ++controllerMountGenerationRef.current;
    onControllerChange?.(controller);
    return () => {
      onControllerChange?.(null);
      queueMicrotask(() => {
        if (controllerMountGenerationRef.current === mountGeneration) {
          controller.dispose();
        }
      });
    };
  }, [controller, onControllerChange]);

  useLayoutEffect(() => {
    if (availableWidthPx != null) {
      return;
    }
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const measure = () => {
      setMeasuredWidthPx(container.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [availableWidthPx]);

  const layout = useMemo(
    () =>
      buildTraceSmallMultiplesLayout({
        traceIds: items.map(({ id }) => id),
        availableWidthPx: availableWidthPx ?? measuredWidthPx,
        minCellWidthPx,
        maxColumns,
      }),
    [availableWidthPx, items, maxColumns, measuredWidthPx, minCellWidthPx],
  );

  return (
    <section
      ref={containerRef}
      aria-label="Trace small multiples"
      className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground ${themeMode === 'dark' ? 'dark' : ''} ${className ?? ''}`}
      data-theme={themeMode}
      data-testid="trace-small-multiples-viewer"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-muted px-3 py-2 text-xs">
        <strong className="text-sm font-medium">Small multiples</strong>
        <span className="text-muted-foreground">
          {items.length} {items.length === 1 ? 'trace' : 'traces'}
          {readyTraceCount < items.length ? ` · ${readyTraceCount} ready` : ''}
        </span>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Align</span>
          <select
            aria-label="Small-multiples alignment"
            className="rounded-md border border-border bg-background px-2 py-1 text-foreground"
            value={snapshot.alignmentMode}
            onChange={(event) =>
              controller.setAlignmentMode(
                event.currentTarget.value as TraceSmallMultiplesAlignmentMode,
              )
            }
          >
            <option value="starts">Trace starts</option>
            <option value="bounds">Normalized bounds</option>
            <option value="absolute">Absolute time</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-muted-foreground">
          <input
            type="checkbox"
            checked={snapshot.synchronizeViewports}
            onChange={(event) =>
              controller.setViewportSynchronizationEnabled(event.currentTarget.checked)
            }
          />
          Sync viewports
        </label>
        <button
          type="button"
          className="rounded-md border border-border bg-background px-2 py-1 text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => controller.fitAllToTraceBounds()}
        >
          Fit all
        </button>
      </header>
      {items.length === 0 ? (
        <div className="flex min-h-80 flex-1 items-center justify-center text-sm text-muted-foreground">
          Select traces to build a small-multiples view.
        </div>
      ) : (
        <div
          className="grid min-h-0 min-w-0 flex-1 gap-2 overflow-auto p-2"
          style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` }}
        >
          {layout.cells.map((cell) => {
            const item = items[cell.index];
            return item ? (
              <TraceSmallMultipleCell
                key={item.id}
                item={item}
                host={host}
                controller={controller}
                reactConfig={cell.index === 0 ? (primaryReactConfig ?? reactConfig) : reactConfig}
                row={cell.row}
                column={cell.column}
                active={snapshot.activeTraceId === item.id}
                onControllerChange={cell.index === 0 ? onPrimaryControllerChange : undefined}
              />
            ) : null;
          })}
        </div>
      )}
    </section>
  );
}

/** Mounts one independently prepared viewer and attaches it to the shared coordinator. */
const TraceSmallMultipleCell = memo(function TraceSmallMultipleCell({
  item,
  host,
  controller,
  reactConfig,
  row,
  column,
  active,
  onControllerChange,
}: {
  readonly item: TraceSmallMultiplesViewerItem;
  readonly host: EmbeddedTraceHost;
  readonly controller: TraceSmallMultiplesController;
  readonly reactConfig?: DeckTraceGraphReactConfig;
  readonly row: number;
  readonly column: number;
  readonly active: boolean;
  readonly onControllerChange?: (controller: EmbeddedTraceController | null) => void;
}) {
  const detachRef = useRef<(() => void) | null>(null);
  const handleControllerChange = useCallback(
    (embeddedController: EmbeddedTraceController | null) => {
      detachRef.current?.();
      detachRef.current = embeddedController
        ? controller.attachController(item.id, embeddedController)
        : null;
      onControllerChange?.(embeddedController);
    },
    [controller, item.id, onControllerChange],
  );
  const activateTrace = useCallback(
    () => controller.setActiveTrace(item.id),
    [controller, item.id],
  );
  useEffect(
    () => () => {
      detachRef.current?.();
      detachRef.current = null;
    },
    [controller],
  );
  useEffect(() => {
    const syncBounds = () => {
      const traceGraph = item.engine.getSnapshot().primaryTraceGraph;
      controller.syncTraceBounds(item.id, traceGraph.minTimeMs, traceGraph.maxTimeMs);
    };
    syncBounds();
    return item.engine.subscribe(syncBounds);
  }, [controller, item.engine, item.id]);
  return (
    <div
      aria-current={active ? 'true' : undefined}
      className={`min-h-80 min-w-0 overflow-hidden rounded-lg ${active ? 'ring-1 ring-ring' : ''}`}
      data-trace-id={item.id}
      data-grid-row={row}
      data-grid-column={column}
      onFocusCapture={activateTrace}
      onPointerDownCapture={activateTrace}
      onWheelCapture={activateTrace}
    >
      <MemoizedEmbeddedTraceViewer
        className="h-full"
        viewerClassName="min-h-80 flex-1"
        engine={item.engine}
        host={host}
        sourceKind={item.sourceKind}
        title={item.label}
        reactConfig={reactConfig}
        showTrackManager={false}
        onControllerChange={handleControllerChange}
      />
    </div>
  );
});
