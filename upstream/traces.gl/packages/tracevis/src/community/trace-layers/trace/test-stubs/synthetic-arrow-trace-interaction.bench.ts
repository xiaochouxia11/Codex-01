import { bench, describe } from 'vitest';

import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  encodeCrossProcessDependencyRef,
  encodeSpanRef,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
} from '../trace-graph/trace-id-encoder';
import { DEFAULT_TRACE_STYLE } from '../trace-style/trace-style';
import { buildTraceViewSnapshot } from '../trace-view-snapshot';
import { TraceEngine } from '../trace-view-state/trace-engine';
import { estimateTraceParentDependencyProjectionSize } from '../trace-view-state/trace-prepared-scene-size';
import {
  buildSyntheticArrowTraceFixture,
  SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME,
} from './synthetic-arrow-trace';

import type { ProcessRef } from '../trace-graph/trace-id-encoder';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { SpanRef, TracePath } from '../trace-graph/trace-types';
import type { TraceEngineAction, TraceEngineInputs } from '../trace-view-state/trace-engine';
import type { SyntheticArrowTraceFixture } from './synthetic-arrow-trace';

const DEFAULT_TRACE_INTERACTION_BENCHMARK_ROW_COUNTS = [100_000] as const;
const TRACE_INTERACTION_BENCHMARK_ROW_COUNTS = getTraceInteractionBenchmarkRowCounts();
const TRACE_INTERACTION_PARENT_WORKLOAD_ENABLED =
  process.env.TRACEVIS_INTERACTION_PARENT_WORKLOAD === '1';
const TRACE_INTERACTION_BENCHMARK_OPTIONS = {
  iterations: 1,
  time: 0,
  warmupIterations: 0,
  warmupTime: 0,
} as const;
const EMPTY_TRACE_PATHS: TracePath[] = [];
const TRACE_INTERACTION_BENCHMARK_SETTINGS: TraceVisSettings = {
  showDependencies: true,
  sameProcessDependencyMode: 'all',
  showCrossProcessDependencies: true,
  showInstants: false,
  showCounters: false,
  showGlobalEvents: false,
  transitions: false,
  showPathsOnly: false,
  showOverview: true,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  dependencyOpacity: 0.1,
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  selectedThreadNames: [],
  sortThreads: false,
  lineRoutingMode: 'straight',
  layoutDensity: 'comfortable',
  processLayoutMode: 'interleaved',
  trackAggregationMode: 'separate-threads',
  traceOffsetMs: 0,
  traceScale: 1,
  traceColorSchemeId: 'processes',
  traceRunSummaryAggregationKey: 'latest',
  showEmptyProcesses: false,
};

/** One deterministic interaction scenario measured after its TraceEngine is prepared. */
type SyntheticTraceInteractionScenario = {
  /** Stable benchmark task label emitted with the measured result. */
  readonly name: string;
  /** Builds durable host inputs for the scenario's initial engine state. */
  readonly buildInputs: (traceGraph: TraceGraph) => TraceEngineInputs;
  /** Builds the mounted interaction applied to the prepared engine. */
  readonly buildAction: (params: {
    /** Prepared synthetic graph owning the interaction refs. */
    readonly traceGraph: TraceGraph;
    /** First visible synthetic span ref used by selection scenarios. */
    readonly firstSpanRef: SpanRef;
    /** First visible synthetic process ref used by collapse scenarios. */
    readonly firstProcessRef: ProcessRef;
  }) => TraceEngineAction;
};

/** Inner action and host-echo measurements emitted after one benchmark task. */
type SyntheticTraceInteractionMeasurement = {
  /** Stable benchmark task label. */
  readonly scenario: string;
  /** Semantic action applied to the mounted engine. */
  readonly actionType: TraceEngineAction['type'];
  /** Time spent applying the direct mounted interaction. */
  readonly actionDurationMs: number;
  /** Time spent accepting the matching durable host echo. */
  readonly hostEchoDurationMs: number;
  /** Whether the matching host echo produced a semantic engine update. */
  readonly hostEchoProducedUpdate: boolean;
  /** Interaction update classification derived from immutable owner identity changes. */
  readonly updateKind: 'overlay-only' | 'focused-relayout' | 'base-relayout';
  /** Whether the direct action replaced the owned base layout array. */
  readonly baseLayoutsChanged: boolean;
  /** Whether the direct action replaced the owned expanded layout roots. */
  readonly baseLayoutExpansionStateChanged: boolean;
  /** Whether the direct action replaced the active layout array. */
  readonly activeLayoutsChanged: boolean;
  /** Whether the direct action rebuilt foreground prepared scenes. */
  readonly foregroundScenesChanged: boolean;
  /** Whether the direct action rebuilt overview prepared scenes. */
  readonly overviewScenesChanged: boolean;
  /** Whether the direct action rebuilt prepared path data. */
  readonly pathDataChanged: boolean;
  /** Engine revision published by the direct action. */
  readonly actionRevision: number;
  /** Engine revision after accepting the matching host echo. */
  readonly hostEchoRevision: number;
  /** Optional estimated retained bytes after the measured action. */
  traceEngineRetainedSizeBytes?: number | null;
  /** Optional estimated retained layout bytes after the measured action. */
  traceLayoutSizeBytes?: number | null;
  /** Optional estimated retained prepared deck-input bytes after the measured action. */
  traceDeckInputsSizeBytes?: number | null;
};

/** Prepared state kept outside one measured interaction callback. */
type SyntheticTraceInteractionBenchmarkState = {
  /** Mounted engine receiving the measured action. */
  readonly engine: TraceEngine;
  /** Durable inputs used to build the mounted engine and host echo. */
  readonly inputs: TraceEngineInputs;
};

const TRACE_INTERACTION_SCENARIOS: readonly SyntheticTraceInteractionScenario[] = [
  {
    name: 'raw select + host echo',
    buildInputs: (traceGraph) => buildTraceEngineInputs(traceGraph),
    buildAction: ({ firstSpanRef }) => ({ type: 'selectSpan', spanRef: firstSpanRef }),
  },
  {
    name: 'dependency-chain shift-select + host echo',
    buildInputs: (traceGraph) =>
      buildTraceEngineInputs(traceGraph, {
        selectionPolicy: { type: 'dependency-chain' },
      }),
    buildAction: ({ firstSpanRef }) => ({
      type: 'selectSpan',
      spanRef: firstSpanRef,
      isExtendedSelection: true,
    }),
  },
  {
    name: 'collapse one process + host echo',
    buildInputs: (traceGraph) => buildTraceEngineInputs(traceGraph),
    buildAction: ({ firstProcessRef }) => ({
      type: 'toggleProcess',
      graphIndex: 0,
      processRef: firstProcessRef,
    }),
  },
  {
    name: 'expand one process + host echo',
    buildInputs: (traceGraph) =>
      buildTraceEngineInputs(traceGraph, {
        defaultExpandProcess: false,
      }),
    buildAction: ({ firstProcessRef }) => ({
      type: 'toggleProcess',
      graphIndex: 0,
      processRef: firstProcessRef,
    }),
  },
  {
    name: 'expand all processes + host echo',
    buildInputs: (traceGraph) =>
      buildTraceEngineInputs(traceGraph, {
        defaultExpandProcess: false,
      }),
    buildAction: () => ({ type: 'setAllProcessesExpanded', expand: true }),
  },
  {
    name: 'collapse all processes + host echo',
    buildInputs: (traceGraph) => buildTraceEngineInputs(traceGraph),
    buildAction: () => ({ type: 'setAllProcessesExpanded', expand: false }),
  },
  ...(TRACE_INTERACTION_PARENT_WORKLOAD_ENABLED ? buildSyntheticParentInteractionScenarios() : []),
];

describe.each(TRACE_INTERACTION_BENCHMARK_ROW_COUNTS)(
  'synthetic Arrow TraceEngine interactions (%i rows)',
  (rowCount) => {
    let fixture: SyntheticArrowTraceFixture | null = null;
    let traceGraph: TraceGraph | null = null;
    let firstSpanRef: SpanRef | null = null;
    let firstProcessRef: ProcessRef | null = null;
    const measurements: SyntheticTraceInteractionMeasurement[] = [];

    /** Builds shared graph state outside measured interaction callbacks. */
    async function prepareSyntheticTraceInteractionFixture(): Promise<void> {
      if (fixture && traceGraph && firstSpanRef != null && firstProcessRef != null) {
        return;
      }
      fixture = buildSyntheticArrowTraceFixture({
        identityKey: 'synthetic-arrow-trace-interaction-bench-' + rowCount,
        rowCount,
        ...(TRACE_INTERACTION_PARENT_WORKLOAD_ENABLED
          ? {
              parentDependencyEvery: 16,
              crossProcessParentEvery: 257,
              crossProcessDataEvery: 193,
              hiddenParentBridgeEvery: 128,
              hiddenParentFanout: 2,
            }
          : {}),
      });
      await yieldTraceInteractionBenchmarkWorker();
      const traceDataset = buildTraceDatasetFromReadyTraceChunks({
        name: 'synthetic-arrow-trace-interaction-' + fixture.summary.spanCount,
        ...fixture.materializationInputs,
      });
      await yieldTraceInteractionBenchmarkWorker();
      const traceViewSnapshot = TRACE_INTERACTION_PARENT_WORKLOAD_ENABLED
        ? buildTraceViewSnapshot(traceDataset, {
            spanFilters: [SYNTHETIC_ARROW_TRACE_HIDDEN_PARENT_NAME],
          })
        : undefined;
      traceGraph = new TraceGraph(
        {
          traceDataset,
          traceStore: fixture.traceStore,
        },
        traceViewSnapshot,
      );
      firstProcessRef = traceGraph.getProcessRefs()[0] ?? null;
      if (firstProcessRef == null) {
        throw new Error('Expected one synthetic process ref for interaction benchmarks.');
      }
      firstSpanRef = TRACE_INTERACTION_PARENT_WORKLOAD_ENABLED
        ? getSyntheticInteractionHiddenParentChildSpanRef(fixture, traceGraph)
        : (traceGraph.iterateVisibleSpanRefsByProcess(firstProcessRef)[Symbol.iterator]().next()
            .value ?? null);
      if (firstSpanRef == null) {
        throw new Error('Expected one synthetic span ref for interaction benchmarks.');
      }
      await yieldTraceInteractionBenchmarkWorker();
    }

    /** Emits one NDJSON summary after all measured interaction tasks complete. */
    function emitSyntheticTraceInteractionBenchmarkSummary(): void {
      if (!fixture || !traceGraph) {
        throw new Error('Expected synthetic fixture before interaction benchmark summary.');
      }
      const parentProjection = traceGraph.traceViewSnapshot.parentDependencyProjection;
      process.stdout.write(
        JSON.stringify({
          type: 'tracevis-interaction-benchmark-summary',
          rowCount,
          parentWorkloadEnabled: TRACE_INTERACTION_PARENT_WORKLOAD_ENABLED,
          semanticCounts: {
            ...fixture.summary,
            projectedParentDependencies: (parentProjection?.dependencyData.length ?? 0) / 4,
            projectedCrossProcessDependencies:
              parentProjection?.crossProcessDependencyOrdinals.length ?? 0,
          },
          parentProjectionBytes: estimateTraceParentDependencyProjectionSize(parentProjection, {
            seenBuffers: new WeakSet<ArrayBufferLike>(),
            seenObjects: new WeakSet<object>(),
          }),
          measurements,
        }) + '\n',
      );
    }

    TRACE_INTERACTION_SCENARIOS.forEach((scenario, scenarioIndex) => {
      let state: SyntheticTraceInteractionBenchmarkState | null = null;
      let measurement: SyntheticTraceInteractionMeasurement | null = null;
      const isLastScenario = scenarioIndex === TRACE_INTERACTION_SCENARIOS.length - 1;

      bench(
        scenario.name,
        async () => {
          if (!state || !traceGraph || firstSpanRef == null || firstProcessRef == null) {
            throw new Error('Expected prepared interaction benchmark state.');
          }
          measurement = measureSyntheticTraceInteraction({
            state,
            action: scenario.buildAction({
              traceGraph,
              firstSpanRef,
              firstProcessRef,
            }),
            scenario: scenario.name,
          });
        },
        {
          ...TRACE_INTERACTION_BENCHMARK_OPTIONS,
          setup: async () => {
            await prepareSyntheticTraceInteractionFixture();
            if (!traceGraph) {
              throw new Error('Expected synthetic graph after benchmark setup.');
            }
            const inputs = scenario.buildInputs(traceGraph);
            state = {
              engine: new TraceEngine(inputs),
              inputs,
            };
            measurement = null;
            await yieldTraceInteractionBenchmarkWorker();
          },
          teardown: (_task: unknown, mode: 'warmup' | 'run') => {
            if (mode !== 'run' || !state || !measurement) {
              return;
            }
            const diagnostics = state.engine.getDiagnostics({ includeRetainedSizeEstimates: true });
            measurement.traceEngineRetainedSizeBytes = diagnostics.traceEngineRetainedSizeBytes;
            measurement.traceLayoutSizeBytes = diagnostics.traceLayoutSizeBytes;
            measurement.traceDeckInputsSizeBytes = diagnostics.traceDeckInputsSizeBytes;
            measurements.push(measurement);
            if (isLastScenario) {
              emitSyntheticTraceInteractionBenchmarkSummary();
            }
          },
        },
      );
    });
  },
);

/** Build bounded ordinary-selection and focused-selection coverage for opt-in parent workloads. */
function buildSyntheticParentInteractionScenarios(): readonly SyntheticTraceInteractionScenario[] {
  return [
    {
      name: 'projected cross-parent select + host echo',
      buildInputs: (traceGraph) =>
        buildTraceEngineInputs(traceGraph, {
          selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
        }),
      buildAction: ({ firstSpanRef }) => ({
        type: 'selectSpan',
        spanRef: firstSpanRef,
      }),
    },
    {
      name: 'focused projected cross-parent select + host echo',
      buildInputs: (traceGraph) =>
        buildTraceEngineInputs(traceGraph, {
          selectionPolicy: { type: 'dependency-chain', keywords: ['PARENT'] },
        }),
      buildAction: ({ firstSpanRef }) => ({
        type: 'selectSpan',
        spanRef: firstSpanRef,
        isExtendedSelection: true,
      }),
    },
  ];
}

/** Resolve a visible child whose nearest hidden parent also has a cross-process parent. */
function getSyntheticInteractionHiddenParentChildSpanRef(
  fixture: Readonly<SyntheticArrowTraceFixture>,
  traceGraph: Readonly<TraceGraph>,
): SpanRef {
  const crossDependencies = fixture.materializationInputs.crossProcessDependencies ?? [];
  for (const [dependencyIndex, dependency] of crossDependencies.entries()) {
    if (!dependency.keywords.has('PARENT')) {
      continue;
    }
    const hiddenSpanRef = traceGraph.getDependencyEndSpan(
      encodeCrossProcessDependencyRef(dependencyIndex),
    );
    if (hiddenSpanRef == null || !traceGraph.spanIsFiltered(hiddenSpanRef)) {
      continue;
    }
    const visibleChildRef = encodeSpanRef(
      getSpanRefChunkIndex(hiddenSpanRef),
      getSpanRefRowIndex(hiddenSpanRef) + 1,
    );
    if (traceGraph.isSpanVisible(visibleChildRef)) {
      return visibleChildRef;
    }
  }
  throw new Error('Expected one visible synthetic child below a hidden cross-process parent.');
}

/** Builds the minimal durable TraceEngine inputs used by interaction benchmark scenarios. */
function buildTraceEngineInputs(
  traceGraph: TraceGraph,
  overrides: {
    /** Optional selection policy used by the mounted interaction scenario. */
    readonly selectionPolicy?: TraceEngineInputs['selectionPolicy'];
    /** Whether process rows expand by default before the measured action. */
    readonly defaultExpandProcess?: boolean;
  } = {},
): TraceEngineInputs {
  return {
    traceGraph,
    traceStyle: DEFAULT_TRACE_STYLE,
    paths: EMPTY_TRACE_PATHS,
    settings: TRACE_INTERACTION_BENCHMARK_SETTINGS,
    selectionPolicy: overrides.selectionPolicy,
    defaultExpandProcess: overrides.defaultExpandProcess ?? true,
    showCollapsedActivitySummary: true,
  };
}

/** Measures one mounted action and its matching durable host echo without timing setup work. */
function measureSyntheticTraceInteraction(params: {
  /** Prepared mounted engine and durable input bundle. */
  readonly state: SyntheticTraceInteractionBenchmarkState;
  /** Mounted interaction to apply. */
  readonly action: TraceEngineAction;
  /** Stable scenario label emitted with the result. */
  readonly scenario: string;
}): SyntheticTraceInteractionMeasurement {
  const { engine, inputs } = params.state;
  const previousSnapshot = engine.getSnapshot();
  const previousRenderSnapshot = previousSnapshot.traceViewState.renderSnapshot;
  const actionStartTime = performance.now();
  const actionUpdate = engine.dispatch(params.action);
  const actionDurationMs = performance.now() - actionStartTime;
  const actionSnapshot = engine.getSnapshot();
  const actionRenderSnapshot = actionSnapshot.traceViewState.renderSnapshot;
  const baseLayoutsChanged =
    previousSnapshot.traceViewState.baseLayouts !== actionSnapshot.traceViewState.baseLayouts;
  const baseLayoutExpansionStateChanged =
    previousSnapshot.traceViewState.baseLayoutExpansionState !==
    actionSnapshot.traceViewState.baseLayoutExpansionState;
  const activeLayoutsChanged =
    previousSnapshot.traceViewState.activeLayouts !== actionSnapshot.traceViewState.activeLayouts;
  const foregroundScenesChanged =
    previousRenderSnapshot.foregroundScenes !== actionRenderSnapshot.foregroundScenes;
  const overviewScenesChanged =
    previousRenderSnapshot.overviewScenes !== actionRenderSnapshot.overviewScenes;
  const pathDataChanged = previousRenderSnapshot.pathData !== actionRenderSnapshot.pathData;
  assertProcessCollapseFastPathOwnership({
    actionType: params.action.type,
    baseLayoutsChanged,
    baseLayoutExpansionStateChanged,
    activeLayoutsChanged,
    foregroundScenesChanged,
    overviewScenesChanged,
    pathDataChanged,
  });
  const snapshotBeforeHostEcho = actionSnapshot;
  const hostEchoStartTime = performance.now();
  const hostEchoUpdate = engine.sync({
    ...inputs,
    selectedSpanRefs: [...engine.getSelectedSpanRefs()],
    defaultExpandedProcessIds: [...engine.getSerializedExpandedProcessIds()],
  });
  const hostEchoDurationMs = performance.now() - hostEchoStartTime;
  const hostEchoSnapshot = engine.getSnapshot();
  if (hostEchoUpdate !== null || hostEchoSnapshot !== snapshotBeforeHostEcho) {
    throw new Error('Expected matching synthetic interaction host echo to remain a no-op.');
  }

  return {
    scenario: params.scenario,
    actionType: params.action.type,
    actionDurationMs: roundTraceInteractionBenchmarkDuration(actionDurationMs),
    hostEchoDurationMs: roundTraceInteractionBenchmarkDuration(hostEchoDurationMs),
    hostEchoProducedUpdate: hostEchoUpdate !== null,
    updateKind: getTraceInteractionBenchmarkUpdateKind({
      baseLayoutsChanged,
      activeLayoutsChanged,
      foregroundScenesChanged,
    }),
    baseLayoutsChanged,
    baseLayoutExpansionStateChanged,
    activeLayoutsChanged,
    foregroundScenesChanged,
    overviewScenesChanged,
    pathDataChanged,
    actionRevision: actionUpdate.revision,
    hostEchoRevision: hostEchoSnapshot.revision,
  };
}

/** Verifies process-only actions rebuild foreground owners while retaining invariant owners. */
function assertProcessCollapseFastPathOwnership(params: {
  /** Action type whose ownership transition was measured. */
  readonly actionType: TraceEngineAction['type'];
  /** Whether the direct action replaced the foreground base layout array. */
  readonly baseLayoutsChanged: boolean;
  /** Whether the direct action replaced the retained expanded layout roots. */
  readonly baseLayoutExpansionStateChanged: boolean;
  /** Whether the direct action replaced the renderer-facing active layout array. */
  readonly activeLayoutsChanged: boolean;
  /** Whether the direct action rebuilt foreground prepared scenes. */
  readonly foregroundScenesChanged: boolean;
  /** Whether the direct action rebuilt collapse-invariant overview scenes. */
  readonly overviewScenesChanged: boolean;
  /** Whether the direct action rebuilt collapse-invariant path data. */
  readonly pathDataChanged: boolean;
}): void {
  if (params.actionType !== 'toggleProcess' && params.actionType !== 'setAllProcessesExpanded') {
    return;
  }
  if (
    !params.baseLayoutsChanged ||
    params.baseLayoutExpansionStateChanged ||
    !params.activeLayoutsChanged ||
    !params.foregroundScenesChanged ||
    params.overviewScenesChanged ||
    params.pathDataChanged
  ) {
    throw new Error(
      'Expected process collapse actions to rebuild foreground owners while preserving expanded roots, overview scenes, and path data.',
    );
  }
}

/** Classifies one measured update from immutable layout and prepared-scene ownership changes. */
function getTraceInteractionBenchmarkUpdateKind(params: {
  /** Whether the direct action replaced owned base layouts. */
  readonly baseLayoutsChanged: boolean;
  /** Whether the direct action replaced active layouts. */
  readonly activeLayoutsChanged: boolean;
  /** Whether the direct action replaced prepared foreground scenes. */
  readonly foregroundScenesChanged: boolean;
}): SyntheticTraceInteractionMeasurement['updateKind'] {
  if (params.baseLayoutsChanged) {
    return 'base-relayout';
  }
  if (params.activeLayoutsChanged || params.foregroundScenesChanged) {
    return 'focused-relayout';
  }
  return 'overlay-only';
}

/** Resolves optional comma-separated row counts for focused local interaction benchmark runs. */
function getTraceInteractionBenchmarkRowCounts(): readonly number[] {
  const configuredRowCounts = process.env.TRACEVIS_INTERACTION_BENCHMARK_ROW_COUNTS;
  if (!configuredRowCounts) {
    return DEFAULT_TRACE_INTERACTION_BENCHMARK_ROW_COUNTS;
  }
  const rowCounts = configuredRowCounts.split(',').map((value) => Number(value.trim()));
  if (
    rowCounts.length === 0 ||
    rowCounts.some((rowCount) => !Number.isInteger(rowCount) || rowCount <= 0)
  ) {
    throw new Error(
      'TRACEVIS_INTERACTION_BENCHMARK_ROW_COUNTS must be a comma-separated list of positive integers.',
    );
  }
  return rowCounts;
}

/** Rounds one measured interaction duration for compact NDJSON benchmark output. */
function roundTraceInteractionBenchmarkDuration(durationMs: number): number {
  return Number(durationMs.toFixed(3));
}

/** Yields one event-loop turn while preparing large synthetic benchmark inputs. */
function yieldTraceInteractionBenchmarkWorker(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
