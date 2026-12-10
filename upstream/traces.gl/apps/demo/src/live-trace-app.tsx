import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { EmbeddedTraceViewer } from 'traces.gl/trace-layers/react';
import {
  createChromeTraceIncrementalParser,
  createTraceStreamEngineController,
  createTraceStreamSession,
  DEFAULT_TRACE_STYLE,
  DEFAULT_VIS_SETTINGS,
} from 'traces.gl/trace-layers/trace';

import type {
  ChromeTraceEventSchema,
  ChromeTraceIncrementalParser,
  ChromeTraceIncrementalParserDiagnostics,
  TraceStreamEngineController,
  TraceStreamSession,
  TraceStreamSessionDiagnostics,
  TraceVisSettings,
} from 'traces.gl/trace-layers/trace';

const LIVE_TRACE_SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  showDependencies: true,
  showCrossProcessDependencies: true,
  sameProcessDependencyMode: 'all',
  minSpanTimeMs: 0,
} satisfies TraceVisSettings;

const MAX_LIVE_BATCH_COUNT = 120;

type LiveTraceRuntime = {
  /** Mutable normalized stream session owned by this example. */
  readonly session: TraceStreamSession;
  /** Stateful Chrome event delta parser owned by this example. */
  readonly parser: ChromeTraceIncrementalParser;
  /** Persistent engine binding rendered by the embedded viewer. */
  readonly controller: TraceStreamEngineController;
};

type LiveTraceBudgetDiagnostics = {
  /** Exact normalized-session budget diagnostics. */
  readonly session: TraceStreamSessionDiagnostics;
  /** Exact Chrome parser retained-state diagnostics. */
  readonly parser: ChromeTraceIncrementalParserDiagnostics;
};

/** Renders a self-contained live-ingestion example using the public traces.gl APIs. */
export function LiveTraceApp() {
  const [runtime, setRuntime] = useState(createLiveTraceRuntime);
  const [budgetDiagnostics, setBudgetDiagnostics] = useState(() =>
    getLiveTraceBudgetDiagnostics(runtime),
  );
  const [isPaused, setIsPaused] = useState(false);
  const batchIndexRef = useRef(1);
  const subscribe = useCallback(
    (listener: () => void) => runtime.controller.subscribe(listener),
    [runtime],
  );
  const controllerSnapshot = useSyncExternalStore(
    subscribe,
    runtime.controller.getSnapshot,
    runtime.controller.getSnapshot,
  );

  useEffect(() => {
    if (isPaused) {
      return;
    }
    const timer = window.setInterval(() => {
      if (batchIndexRef.current >= MAX_LIVE_BATCH_COUNT) {
        setIsPaused(true);
        return;
      }
      runtime.parser.push(buildLiveChromeTraceBatch(batchIndexRef.current));
      batchIndexRef.current += 1;
      const streamChunk = runtime.parser.flush();
      if (streamChunk) {
        runtime.session.applyChunk(streamChunk);
        runtime.session.publishSnapshot();
      }
      setBudgetDiagnostics(getLiveTraceBudgetDiagnostics(runtime));
    }, 650);
    return () => window.clearInterval(timer);
  }, [isPaused, runtime]);

  useEffect(
    () => () => {
      runtime.controller.close();
      runtime.session.close();
    },
    [runtime],
  );

  const reset = (): void => {
    runtime.controller.close();
    runtime.session.close();
    batchIndexRef.current = 1;
    const nextRuntime = createLiveTraceRuntime();
    setRuntime(nextRuntime);
    setBudgetDiagnostics(getLiveTraceBudgetDiagnostics(nextRuntime));
    setIsPaused(false);
  };
  const graph = controllerSnapshot.engineSnapshot?.primaryTraceGraph;
  const budgetSummary = summarizeLiveTraceBudgets(budgetDiagnostics);

  return (
    <section className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-3 py-2">
        <div className="flex flex-wrap gap-1.5 text-xs tabular-nums" aria-live="polite">
          <span className="rounded-full border border-border bg-background px-2 py-1">
            Generation {controllerSnapshot.generation}
          </span>
          <span className="rounded-full border border-border bg-background px-2 py-1">
            {graph?.stats.spanCount ?? 0} spans
          </span>
          <span className="rounded-full border border-border bg-background px-2 py-1">
            {graph?.stats.dependencyCount ?? 0} dependencies
          </span>
          <span
            className="rounded-full border border-border bg-background px-2 py-1"
            title={budgetSummary.title}
          >
            {budgetSummary.label}
          </span>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            className="rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-accent"
            onClick={() => setIsPaused((value) => !value)}
          >
            {isPaused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            className="rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-accent"
            onClick={reset}
          >
            Reset
          </button>
        </div>
      </div>
      {controllerSnapshot.engine ? (
        <EmbeddedTraceViewer
          engine={controllerSnapshot.engine}
          host={{ displayMode: 'inline' }}
          sourceKind="chrome-trace-live"
          title="Live pipeline"
          className="min-h-0 flex-1 rounded-none border-0"
          viewerClassName="min-h-0 flex-1"
          showTrackManager
        />
      ) : (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          Starting live trace…
        </div>
      )}
    </section>
  );
}

/** Creates one seeded live stream, delta parser, and persistent engine controller. */
function createLiveTraceRuntime(): LiveTraceRuntime {
  const session = createTraceStreamSession({
    name: 'Live pipeline',
    publishIntervalMs: 0,
    budget: {
      maxSpans: 40,
      maxDependencies: 20,
      maxCounters: 32,
      maxPublishedSnapshots: 32,
    },
  });
  const parser = createChromeTraceIncrementalParser({
    name: 'Live pipeline',
    displayTimeUnit: 'us',
    budget: {
      maxRetainedSpanIntervals: 40,
    },
  });
  parser.push([
    createMetadataEvent(1, 10, 'process_name', 'Gateway'),
    createMetadataEvent(1, 10, 'thread_name', 'Ingest'),
    createMetadataEvent(2, 20, 'process_name', 'Renderer'),
    createMetadataEvent(2, 20, 'thread_name', 'Frame worker'),
    ...buildLiveChromeTraceBatch(0),
  ]);
  const initialChunk = parser.flush();
  if (initialChunk) {
    session.applyChunk(initialChunk);
    session.publishSnapshot();
  }
  const controller = createTraceStreamEngineController({
    session,
    getInputs: ({ streamSnapshot }) => ({
      traceGraph: streamSnapshot.traceGraph,
      traceStyle: DEFAULT_TRACE_STYLE,
      paths: [],
      settings: LIVE_TRACE_SETTINGS,
      defaultExpandProcess: true,
    }),
  });
  return { session, parser, controller };
}

/** Reads bounded scalar diagnostics from the two live-ingestion owners. */
function getLiveTraceBudgetDiagnostics(runtime: LiveTraceRuntime): LiveTraceBudgetDiagnostics {
  return {
    session: runtime.session.getDiagnostics(),
    parser: runtime.parser.getDiagnostics(),
  };
}

/** Builds one compact visible summary for the configured example budgets. */
function summarizeLiveTraceBudgets(diagnostics: LiveTraceBudgetDiagnostics): {
  /** Short badge label. */
  readonly label: string;
  /** Expanded hover explanation. */
  readonly title: string;
} {
  const sessionDroppedCount = Object.values(diagnostics.session.droppedCounts).reduce(
    (total, count) => total + count,
    0,
  );
  const parserDroppedCount =
    diagnostics.parser.droppedBeginSpanCount +
    diagnostics.parser.evictedSpanIntervalCount +
    diagnostics.parser.droppedFlowAnchorCount +
    diagnostics.parser.droppedFlowEdgeCount +
    diagnostics.parser.droppedOwnerEventCount;
  const omittedCount =
    sessionDroppedCount + parserDroppedCount + diagnostics.session.discardedOperationCount;
  if (diagnostics.session.budgetState === 'snapshot-limit-reached') {
    return {
      label: `Snapshot limit · ${omittedCount} omitted`,
      title: `The example preserved its latest good graph after ${diagnostics.session.budgetLimits.maxPublishedSnapshots} published snapshots.`,
    };
  }
  if (
    diagnostics.session.budgetState === 'degraded' ||
    diagnostics.parser.budgetState === 'degraded'
  ) {
    return {
      label: `Degraded · ${omittedCount} omitted`,
      title:
        'New over-budget rows or parser anchors were omitted; retained data remains interactive.',
    };
  }
  return {
    label: 'Within budgets',
    title: `Configured example limits: ${diagnostics.session.budgetLimits.maxSpans} spans, ${diagnostics.session.budgetLimits.maxDependencies} dependencies, ${diagnostics.session.budgetLimits.maxCounters} counters, and ${diagnostics.session.budgetLimits.maxPublishedSnapshots} snapshots.`,
  };
}

/** Builds one two-process Chrome event batch with a cross-process flow edge. */
function buildLiveChromeTraceBatch(batchIndex: number): ChromeTraceEventSchema[] {
  const baseTimeUs = batchIndex * 12_000;
  const flowId = `batch-${batchIndex}`;
  return [
    {
      name: `Receive batch ${batchIndex + 1}`,
      ph: 'X',
      ts: baseTimeUs,
      dur: 5_000,
      pid: 1,
      tid: 10,
      cat: 'net',
      args: { batchIndex },
    },
    {
      name: `Render batch ${batchIndex + 1}`,
      ph: 'X',
      ts: baseTimeUs + 6_000,
      dur: 4_000,
      pid: 2,
      tid: 20,
      cat: 'gpu',
      args: { batchIndex },
    },
    {
      name: 'handoff',
      ph: 's',
      ts: baseTimeUs + 3_000,
      pid: 1,
      tid: 10,
      id: flowId,
      scope: 'g',
    },
    {
      name: 'handoff',
      ph: 'f',
      ts: baseTimeUs + 7_000,
      pid: 2,
      tid: 20,
      id: flowId,
      scope: 'g',
    },
    {
      name: 'Queue depth',
      ph: 'C',
      ts: baseTimeUs + 8_000,
      pid: 1,
      tid: 10,
      args: { queued: batchIndex % 8 },
    },
  ];
}

/** Builds one Chrome metadata event for the seeded live example. */
function createMetadataEvent(
  pid: number,
  tid: number,
  name: 'process_name' | 'thread_name',
  label: string,
): ChromeTraceEventSchema {
  return {
    name,
    ph: 'M',
    pid,
    tid,
    args: { name: label },
  };
}
