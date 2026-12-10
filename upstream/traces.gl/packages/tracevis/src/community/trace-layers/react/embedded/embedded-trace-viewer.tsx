import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import {
  buildEmbeddedTraceFollowUpMessage,
  buildEmbeddedTraceViewState,
  formatTimeMs,
  shouldPersistEmbeddedTraceUpdate,
} from '../../trace';
import { DeckTraceGraph } from '../components/deck-trace-graph/deck-trace-graph';
import { TraceTrackManager } from '../components/track-manager/trace-track-manager';
import { useEmbeddedTraceController } from './use-embedded-trace-controller';

import type {
  EmbeddedTraceController,
  EmbeddedTraceHost,
  TraceEngine,
  TraceSelectedSpan,
} from '../../trace';
import type {
  DeckTraceGraphHandle,
  DeckTraceGraphReactConfig,
} from '../components/deck-trace-graph/deck-trace-graph';

/** Props for the host-agnostic embedded traces.gl prototype shell. */
export type EmbeddedTraceViewerProps = {
  /** Mounted engine that owns trace interaction and prepared render state. */
  readonly engine: TraceEngine;
  /** Host capabilities used for persistence, presentation, and conversation actions. */
  readonly host: EmbeddedTraceHost;
  /** Generic source family identifier published in bounded live context. */
  readonly sourceKind: string;
  /** Short accessible title rendered above the trace. */
  readonly title: string;
  /** Optional classes applied to the outer embedded surface. */
  readonly className?: string;
  /** Optional classes applied directly to the deck viewer. */
  readonly viewerClassName?: string;
  /** React-only traces.gl configuration passed through to the deck viewer. */
  readonly reactConfig?: DeckTraceGraphReactConfig;
  /** Whether to render the engine-backed reorderable process manager beside the trace. */
  readonly showTrackManager?: boolean;
  /** Optional host-specific follow-up builder for selected spans. */
  readonly buildFollowUpMessage?: (selectedSpans: readonly TraceSelectedSpan[]) => string | null;
  /** Receives the mounted controller and a null notification when it is detached. */
  readonly onControllerChange?: (controller: EmbeddedTraceController | null) => void;
};

/** Renders traces.gl inside a compact host surface with optional conversation actions. */
export function EmbeddedTraceViewer({
  engine,
  host,
  sourceKind,
  title,
  className,
  viewerClassName = 'min-h-80 flex-1',
  reactConfig,
  showTrackManager = true,
  buildFollowUpMessage = buildEmbeddedTraceFollowUpMessage,
  onControllerChange,
}: EmbeddedTraceViewerProps) {
  const deckRef = useRef<DeckTraceGraphHandle>(null);
  const subscribeToEngine = useCallback(
    (listener: () => void) => engine.subscribe(listener),
    [engine],
  );
  const getEngineSnapshot = useCallback(() => engine.getSnapshot(), [engine]);
  const engineSnapshot = useSyncExternalStore(
    subscribeToEngine,
    getEngineSnapshot,
    getEngineSnapshot,
  );
  const selectedSpans = engineSnapshot.selectedSpans;
  const preparedTrackState = engineSnapshot.traceViewState?.preparedTrackStates[0];
  const getViewportPort = useCallback(() => deckRef.current, []);
  const { controller, viewportWidget } = useEmbeddedTraceController({
    engine,
    sourceKind,
    getViewportPort,
  });
  const embeddedReactConfig = useMemo<DeckTraceGraphReactConfig>(
    () => ({
      ...reactConfig,
      widgets: [...(reactConfig?.widgets ?? []), ...(viewportWidget ? [viewportWidget] : [])],
    }),
    [reactConfig, viewportWidget],
  );

  useEffect(
    () =>
      engine.subscribe((update) => {
        if (host.persistViewState && shouldPersistEmbeddedTraceUpdate(update)) {
          host.persistViewState(buildEmbeddedTraceViewState(engine));
        }
      }),
    [engine, host],
  );

  useEffect(() => {
    onControllerChange?.(controller);
    return () => onControllerChange?.(null);
  }, [controller, onControllerChange]);

  const primarySelectedSpan = selectedSpans[0]?.span;
  const primarySelectedDurationMs = primarySelectedSpan
    ? primarySelectedSpan.timings[primarySelectedSpan.primaryTimingKey]?.durationMs
    : undefined;
  const selectedDurationLabel =
    primarySelectedDurationMs != null && Number.isFinite(primarySelectedDurationMs)
      ? formatTimeMs(primarySelectedDurationMs, { roundDigits: 3 })
      : null;
  const processCount = engineSnapshot.primaryTraceGraph.stats.processCount;
  const traceDurationMs =
    engineSnapshot.primaryTraceGraph.maxTimeMs - engineSnapshot.primaryTraceGraph.minTimeMs;
  const traceDurationLabel =
    Number.isFinite(traceDurationMs) && traceDurationMs >= 0
      ? formatTimeMs(traceDurationMs, { roundDigits: 3 })
      : null;
  const followUpMessage =
    buildFollowUpMessage(selectedSpans) ??
    (selectedSpans.length === 0
      ? 'Summarize the visible trace and identify potential bottlenecks.'
      : null);
  const followUpLabel =
    selectedSpans.length === 0
      ? 'Ask about trace'
      : selectedSpans.length === 1
        ? 'Explain span'
        : 'Compare spans';
  const nextDisplayMode = host.displayMode === 'inline' ? 'fullscreen' : 'inline';

  return (
    <section
      aria-label={title}
      className={`flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background text-foreground ${className ?? ''}`}
      data-tracevis-display-mode={host.displayMode}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-muted px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">{title}</h2>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>
              {processCount} {processCount === 1 ? 'process' : 'processes'}
              {traceDurationLabel ? ` · ${traceDurationLabel}` : ''}
            </span>
            {host.sendFollowUpMessage ? <span>Conversation connected</span> : null}
          </div>
        </div>
        {followUpMessage && host.sendFollowUpMessage ? (
          <button
            className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            type="button"
            onClick={() => host.sendFollowUpMessage?.(followUpMessage)}
          >
            {followUpLabel}
          </button>
        ) : null}
        {host.requestDisplayMode ? (
          <button
            className="shrink-0 rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            type="button"
            onClick={() => host.requestDisplayMode?.(nextDisplayMode)}
          >
            {host.displayMode === 'inline' ? 'Expand' : 'Return to conversation'}
          </button>
        ) : null}
      </header>
      <div className="flex min-h-0 min-w-0 flex-1">
        {showTrackManager && preparedTrackState ? (
          <aside
            aria-label="Trace process manager"
            className="w-64 shrink-0 overflow-y-auto border-r border-border bg-background p-3"
          >
            <TraceTrackManager
              title="Processes"
              searchPlaceholder="Search processes"
              trackState={preparedTrackState}
              onTrackOrderChange={(processIds) => engine.setProcessOrder(processIds)}
              onToggleTrackVisibility={(processId) => {
                const process = preparedTrackState.rows.find((row) => row.id === processId);
                engine.setProcessVisible(processId, process?.isHidden === true);
              }}
              onSetAllTracksVisible={(isVisible) => engine.setAllProcessesVisible(isVisible)}
            />
          </aside>
        ) : null}
        <DeckTraceGraph
          ref={deckRef}
          className={`min-h-0 min-w-0 ${viewerClassName}`}
          engine={engine}
          reactConfig={embeddedReactConfig}
        />
      </div>
      {primarySelectedSpan ? (
        <div
          aria-live="polite"
          className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border bg-background px-3 py-2 text-xs"
        >
          <span className="shrink-0 text-muted-foreground">
            {selectedSpans.length === 1 ? 'Selected' : `${selectedSpans.length} selected`}
          </span>
          <span className="min-w-0 truncate font-medium">{primarySelectedSpan.name}</span>
          <span className="text-muted-foreground">{primarySelectedSpan.processName}</span>
          {selectedDurationLabel ? (
            <span className="text-muted-foreground">{selectedDurationLabel}</span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
