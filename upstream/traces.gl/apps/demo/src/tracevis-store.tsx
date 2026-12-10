import { create } from 'zustand';
import {
  buildTraceRanksFromChromeTrace,
  buildTraceWhySlowAnalysisSession,
  buildTraceChunkDataFromTraceProcesses,
  addTraceSearchFilters,
  applyTraceSearchFilterState,
  collectTraceColorSchemeAttributePaths,
  createTraceSearchFilterState,
  DEFAULT_TRACE_COLOR_SCHEME,
  DEFAULT_VIS_SETTINGS,
  isChromeTraceWorkerLoadCancelledError,
  loadStaticTraceGraphRuntimeSource,
  loadChromeTraceInWorker,
  markTraceAnalysisSessionStale,
  markTraceAnalysisSessionSuperseded,
  MAX_TRACE_SMALL_MULTIPLES,
  traceLog as log,
  normalizeChromeTraceFile,
  normalizeLegacyDependencyModeVisSettings,
  normalizeLineRoutingMode,
  parseChromeTrace,
  PERFETTO_TRACE_COLOR_SCHEME,
  PROCESS_TRACE_COLOR_SCHEME,
  TraceChunkStoreLoadCancelledError,
  TraceGraph,
} from 'traces.gl/trace-layers/trace';

import { ACTIVITY_TRACE_COLOR_SCHEME } from './examples/tracevis-activity-color-scheme';
import { getTracevisExampleTrace, loadTracevisExampleBytes } from './examples/tracevis-examples';

import type {
  ChromeTraceFileSchema,
  EmbeddedTraceController,
  EmbeddedTraceContext,
  EmbeddedTraceInvestigationDossierOptions,
  StaticTraceGraphRuntimeSource,
  StaticTraceGraphRuntimeSourceOptions,
  SpanRef,
  TraceColorScheme,
  TraceAnalysisSessionSnapshot,
  TraceSearchFilterState,
  TraceStaticSourceLoadContext,
  VisSettings,
} from 'traces.gl/trace-layers/trace';
import type { StoreApi } from 'zustand';

/** Controls how extended selection affects non-selected spans and dependency overlays. */
export type ExtendedSelectionMode = 'none' | 'fade' | 'highlight' | 'both';

/** One breadcrumb entry in the standalone demo span navigation history. */
export type TraceBreadcrumbEntry = {
  /** Canonical span ref for the breadcrumb entry. */
  spanRef: SpanRef;
  /** Display name shown for the breadcrumb entry. */
  spanName?: string | null;
  /** Keyword labels copied from the selected span for badge styling. */
  spanKeywords?: string[] | null;
  /** Background color used by the breadcrumb badge. */
  blockColor?: string | null;
  /** Foreground text color used by the breadcrumb badge. */
  blockTextColor?: string | null;
};

/** Identifies which traces.gl trace slot owns a loaded trace. */
export type TraceSource = 'example' | 'uploaded' | 'primary' | 'secondary';

/** Identifies one trace payload independent of its parsed data. */
export type TraceIdentifier = {
  /** Stable trace id or uploaded file id. */
  traceId: string;
  /** Trace slot owning this trace. */
  source: TraceSource;
  /** Optional run id associated with the trace. */
  runId?: string | null;
};

/** Input used when loading or parsing one trace. */
export type TraceLoadParams = TraceIdentifier & {
  /** Human-readable name used by the prepared runtime graph. */
  displayName?: string;
  /** Raw Chrome trace bytes when loading from an uploaded file. */
  arrayBuffer?: ArrayBuffer;
  /** Already-parsed trace payload when bypassing file parsing. */
  traceJson?: unknown;
  /** Internal cancellation signal supplied by the demo load coordinator. */
  signal?: AbortSignal;
};

/** User-visible progress for one trace moving through the demo loading pipeline. */
export type TraceLoadProgress = {
  /** Current loading phase. */
  phase: 'downloading' | 'parsing' | 'preparing';
  /** Human-readable description of the current work. */
  message: string;
  /** Decompressed JSON bytes accepted so far when measurable. */
  loadedBytes?: number;
  /** Expected decompressed JSON size when known. */
  totalBytes?: number | null;
};

/** One ordered static trace selected for a demo runtime role. */
export type TracevisTraceRuntimeSelection = TraceIdentifier & {
  /** Human-readable label shown for this selected trace. */
  displayName: string;
};

/** Store-owned runtime and graph published for one selected static trace. */
export type TracevisTraceRuntime = TraceIdentifier & {
  /** Stable key derived from trace id, source, and run id. */
  key: string;
  /** Normalized nullable run id. */
  runId: string | null;
  /** Human-readable label shown for this selected trace. */
  displayName: string;
  /** Static store-backed source retaining the finalized trace chunks. */
  runtimeSource: StaticTraceGraphRuntimeSource;
  /** Immutable graph currently published for this selected trace. */
  traceGraph: TraceGraph;
};

/** Metadata for one uploaded trace in the demo catalog. */
export type UploadedTraceMetadata = {
  /** Stable trace id derived from the uploaded filename. */
  traceId: string;
  /** Optional run id when one can be inferred by callers. */
  runId: string | null;
  /** Trace format label shown in the catalog. */
  type: string;
  /** Short display name for the trace. */
  name: string;
};

/** Demo-only traces.gl state used by the standalone app. */
export type TracevisDemoState = {
  /** Any error during file load or parse. */
  errorMap: Record<string, Error>;
  /** Whether a trace load is currently running. */
  isLoading: boolean;
  /** Whether any trace data has been accepted by the store. */
  dataLoaded: boolean;
  /** Selected examples currently being downloaded, decompressed, or prepared. */
  loadingTraceIdMap: Record<string, boolean>;
  /** Stable wall-clock start timestamp for each visible trace load. */
  traceLoadStartedAtMsMap: Record<string, number>;
  /** Loading progress keyed by trace id. */
  traceLoadProgressMap: Record<string, TraceLoadProgress>;
  /** Active static runtime requests keyed by canonical trace identity. */
  activeTraceRuntimeLoadMap: Record<string, TraceRuntimeLoadRequestState>;
  /** Active visualization settings. */
  visSettings: VisSettings;
  /** Available color schemes for the demo. */
  traceColorSchemes: TraceColorScheme[];
  /** Current selected color scheme with fallback behavior. */
  selectedTraceColorScheme: TraceColorScheme;
  /** Uploaded trace bytes keyed by trace id. */
  uploadedTraces: Record<string, ArrayBuffer>;
  /** Metadata for uploaded trace files. */
  uploadedTraceMetadatas: UploadedTraceMetadata[];
  /** Ordered source descriptors defining the current primary, comparison, and small-multiple roles. */
  selectedTraceRuntimeSelection: readonly TracevisTraceRuntimeSelection[];
  /** Loaded runtimes retained only while their source remains selected, including pending batches. */
  selectedTraceRuntimeMap: Readonly<Record<string, TracevisTraceRuntime>>;
  /** Last atomically published settled runtime batch; failed source slots are null. */
  selectedTraceRuntimeSlots: readonly (TracevisTraceRuntime | null)[];
  /** Search filters applied to current and subsequently loaded runtime graphs. */
  traceSearchFilterState: TraceSearchFilterState;
  /** Map of selected built-in example traces. */
  exampleTraceSelectionMap: Record<string, boolean>;
  /** Explicit preset request; identity changes allow reapplying the same preset. */
  examplePresetRequest: { traceId: string; presetId: string } | null;
  /** Requests a catalog preset without reloading the trace. */
  applyExamplePreset: (traceId: string, presetId: string) => void;
  /** Map of selected uploaded traces. */
  uploadedTraceSelectionMap: Record<string, boolean>;
  /** Time range selected in the trace viewer. */
  timeRange: { startTimeMs: number; endTimeMs: number } | null;
  /** Canonical runtime span refs to highlight. */
  highlightedSpanRefs: SpanRef[];
  /** Mode controlling how extended selection is rendered. */
  extendedSelectionMode: ExtendedSelectionMode;
  /** Initial selection state resolved by the demo. */
  defaultSelectionState: {
    /** The demo evaluates defaults immediately. */
    evaluated: boolean;
    /** Canonical default selected span refs resolved from the current graph when available. */
    selectedSpanRefs?: SpanRef[];
    /** Expanded process ids applied before user interaction. */
    expandedProcessIds?: string[];
  };
  /** Canonical runtime selected span refs. */
  selectedSpanRefs: SpanRef[];
  /** Expanded process ids. */
  expandedProcessIds: string[];
  /** Ordered history of spans the user has navigated through. */
  breadcrumb: TraceBreadcrumbEntry[];
  /** Index of the currently active breadcrumb entry, or -1 when unset. */
  breadcrumbIndex: number;
  /** Latest immutable evidence-first selected-span analysis. */
  whySlowAnalysisSession: TraceAnalysisSessionSnapshot | null;
  /** Previous terminal analysis retained when an explicit successor starts. */
  previousWhySlowAnalysisSession: TraceAnalysisSessionSnapshot | null;
  /** Monotonic explicit why-slow request generation. */
  whySlowAnalysisGeneration: number;
  /** Bounded user-facing analysis failure, or null after a successful start. */
  whySlowAnalysisError: string | null;
  /** Records or clears an error for a named trace operation. */
  setError: (name: string, error: unknown | null | undefined) => void;
  /** Get the currently selected color scheme with fallback behavior. */
  getSelectedTraceColorScheme: () => TraceColorScheme;
  /** Merge multiple visualization settings at once. */
  setVisSettings: (settings: Partial<VisSettings>) => void;
  /** Update one visualization setting. */
  setVisSetting: <K extends keyof VisSettings>(setting: K, value: VisSettings[K]) => void;
  /** Update the selected color scheme id. */
  setTraceColorSchemeId: (schemeId: string) => void;
  /** Update dependency opacity. */
  setVisDependencyOpacity: (value: number) => void;
  /** Update the minimum block duration filter. */
  setVisMinBlockTimeMs: (value: number) => void;
  /** Update dependency line routing. */
  setVisLineRoutingMode: (value: 'straight' | 'curve') => void;
  /** Update stream display mode. */
  setVisStreamDisplayMode: (value: 'active' | 'all' | 'selected' | 'minimal') => void;
  /** Update selected stream names. */
  setVisSelectedStreamNames: (selectedThreadNames: string[]) => void;
  /** Update popup mode. */
  setVisPopupMode: (value: 'popup' | 'tab') => void;
  /** Upload and parse local trace files. */
  uploadTraceFiles: (files: File[]) => Promise<void>;
  /** Load one source into a static runtime, sharing any request for the same identity. */
  loadTraceRuntime: (
    params: TraceLoadParams,
    displayName: string,
  ) => Promise<TracevisTraceRuntime | null>;
  /** Reconcile the ordered selected sources and start any missing runtime loads. */
  setSelectedTraceRuntimeSelection: (selection: readonly TracevisTraceRuntimeSelection[]) => void;
  /** Replace the first ready graph while retaining its store-backed runtime source. */
  updatePrimaryTraceRuntimeGraph: (update: (traceGraph: TraceGraph) => TraceGraph) => void;
  /** Publish search filters and apply them to every ready runtime graph. */
  setTraceSearchFilterState: (searchFilterState: TraceSearchFilterState) => void;
  /** Cancel an in-flight trace load without retaining worker state. */
  cancelTraceLoad: (params: TraceIdentifier) => void;
  /** Update built-in example trace selection state. */
  setExampleTraceSelectionMap: (
    selectionMap: Record<string, boolean>,
    /** False when restoring a bookmarked presentation instead of requesting a fresh default. */
    applyPresetDefaults?: boolean,
  ) => void;
  /** Update uploaded trace selection state. */
  setUploadedTraceSelectionMap: (selectionMap: Record<string, boolean>) => void;
  /** Update selected time range. */
  setSelectedTimeRange: (timeRange: { startTimeMs: number; endTimeMs: number } | null) => void;
  /** Sets highlighted runtime span refs. */
  setHighlightedSpanRefs: (highlightedSpanRefs: SpanRef[]) => void;
  /** Updates extended selection rendering mode. */
  setExtendedSelectionMode: (mode: ExtendedSelectionMode) => void;
  /** Updates canonical selected span refs. */
  setSelectedSpanRefs: (selectedSpanRefs: SpanRef[]) => void;
  /** Updates expanded process ids. */
  setExpandedProcessIds: (processIds: string[]) => void;
  /** Append a span to the breadcrumb history. */
  pushBreadcrumb: (entry: TraceBreadcrumbEntry) => void;
  /** Navigate to an item in the breadcrumb history. */
  goToBreadcrumb: (index: number) => void;
  /** Clear breadcrumb history. */
  clearBreadcrumb: () => void;
  /** Starts one bounded evidence-first analysis for the mounted primary selection. */
  startWhySlowAnalysis: (
    controller: EmbeddedTraceController | null,
    options?: Partial<
      Pick<EmbeddedTraceInvestigationDossierOptions, 'dependencyLimit' | 'maxDepth'>
    >,
  ) => TraceAnalysisSessionSnapshot | Error;
  /** Returns one retained analysis snapshot by its exact session id. */
  getWhySlowAnalysisStatus: (sessionId: string) => TraceAnalysisSessionSnapshot | Error;
  /** Invalidates the active analysis when the mounted controller scope no longer matches it. */
  observeWhySlowAnalysisContext: (context: EmbeddedTraceContext) => void;
  /** Primary selection/navigation entrypoint from runtime interactions. */
  navigateToSpanRef: (spanRef: SpanRef) => void;
};

/** Root demo app state. */
export type AppState = {
  /** Standalone traces.gl demo state. */
  tracevis: TracevisDemoState;
};

/** Store-owned runtime state for one active trace load. */
type TraceRuntimeLoadRequestState = {
  /** Controller that cancels fetch, decompression, and worker preparation for this request. */
  abortController: AbortController;
  /** Observable terminal outcome shared by callers requesting the same trace. */
  promise: Promise<TracevisTraceRuntime | null>;
};

const MAX_BREADCRUMB_ENTRIES = 20;

/** Builds the stable cache key used for parsed trace data and load de-duplication. */
const makeTraceKey = (params: TraceIdentifier) =>
  `${params.source}:${params.runId ?? ''}:${params.traceId}`;

/** Removes common Chrome trace payload extensions from upload display ids. */
const normalizeTraceId = (filename: string): string => filename.replace(/\.(json|jsonl|pb)$/i, '');

/** Lets React commit loading feedback before a synchronous trace-preparation phase begins. */
async function yieldToMainThread(): Promise<void> {
  const scheduler = (
    globalThis as typeof globalThis & {
      scheduler?: { yield?: () => Promise<void> };
    }
  ).scheduler;
  if (scheduler?.yield) {
    await scheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Gives React and deck.gl a painted cleanup boundary before replacing a large trace graph. */
async function yieldAfterTraceViewerRelease(): Promise<void> {
  if (typeof requestAnimationFrame === 'function') {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Creates the isolated Vite module worker used for one Chrome trace preparation. */
function createChromeTraceWorker(): Worker {
  return new Worker(new URL('./workers/chrome-trace-loader.worker.ts', import.meta.url), {
    type: 'module',
    name: 'tracevis-chrome-trace-loader',
  });
}

/** Standalone traces.gl demo store. */
export const useRoomStore = create<AppState>()((set, get) => ({
  tracevis: {
    errorMap: {},
    isLoading: false,
    dataLoaded: false,
    loadingTraceIdMap: {},
    traceLoadStartedAtMsMap: {},
    traceLoadProgressMap: {},
    activeTraceRuntimeLoadMap: {},
    visSettings: DEFAULT_VIS_SETTINGS,
    traceColorSchemes: [
      PROCESS_TRACE_COLOR_SCHEME,
      ACTIVITY_TRACE_COLOR_SCHEME,
      PERFETTO_TRACE_COLOR_SCHEME,
    ],
    selectedTraceColorScheme: DEFAULT_TRACE_COLOR_SCHEME,
    uploadedTraces: {},
    uploadedTraceMetadatas: [],
    selectedTraceRuntimeSelection: [],
    selectedTraceRuntimeMap: {},
    selectedTraceRuntimeSlots: [],
    traceSearchFilterState: createTraceSearchFilterState(),
    exampleTraceSelectionMap: {},
    examplePresetRequest: null,
    applyExamplePreset(traceId, presetId) {
      if (!getTracevisExampleTrace(traceId)?.presets?.some((preset) => preset.id === presetId))
        return;
      set((state) => ({
        tracevis: { ...state.tracevis, examplePresetRequest: { traceId, presetId } },
      }));
    },
    uploadedTraceSelectionMap: {},
    timeRange: null,
    highlightedSpanRefs: [],
    extendedSelectionMode: 'fade',
    defaultSelectionState: { evaluated: true, selectedSpanRefs: [], expandedProcessIds: [] },
    selectedSpanRefs: [],
    expandedProcessIds: [],
    breadcrumb: [],
    breadcrumbIndex: -1,
    whySlowAnalysisSession: null,
    previousWhySlowAnalysisSession: null,
    whySlowAnalysisGeneration: 0,
    whySlowAnalysisError: null,

    setError(name, error) {
      const errorMap = { ...get().tracevis.errorMap };
      if (error) {
        errorMap[name] = error instanceof Error ? error : new Error(String(error));
      } else {
        delete errorMap[name];
      }
      set((state) => ({ tracevis: { ...state.tracevis, errorMap } }));
    },

    getSelectedTraceColorScheme() {
      const { traceColorSchemes, visSettings } = get().tracevis;
      return resolveTraceColorScheme(traceColorSchemes, visSettings.traceColorSchemeId);
    },

    setVisSettings(settings) {
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          ...buildSettingsPatch(state.tracevis, settings),
        },
      }));
    },

    setVisSetting(setting, value) {
      get().tracevis.setVisSettings({ [setting]: value } as Partial<VisSettings>);
    },

    setTraceColorSchemeId(schemeId) {
      get().tracevis.setVisSettings({ traceColorSchemeId: schemeId });
    },

    setVisDependencyOpacity(value) {
      get().tracevis.setVisSettings({ dependencyOpacity: value });
    },

    setVisMinBlockTimeMs(value) {
      get().tracevis.setVisSettings({ minBlockTimeMs: value });
    },

    setVisLineRoutingMode(value) {
      get().tracevis.setVisSettings({ lineRoutingMode: value });
    },

    setVisStreamDisplayMode(value) {
      get().tracevis.setVisSettings({ threadDisplayMode: value });
    },

    setVisSelectedStreamNames(selectedThreadNames) {
      get().tracevis.setVisSettings({ selectedThreadNames });
    },

    setVisPopupMode(value) {
      get().tracevis.setVisSettings({ popupMode: value });
    },

    async uploadTraceFiles(files) {
      set((state) => ({ tracevis: { ...state.tracevis, isLoading: true } }));

      for (const file of files) {
        if (!/\.json$/i.test(file.name)) {
          get().tracevis.setError(
            file.name,
            new Error('Only Chrome trace JSON files are supported.'),
          );
          continue;
        }

        try {
          const arrayBuffer = await file.arrayBuffer();
          const traceId = normalizeTraceId(file.name);
          const metadata: UploadedTraceMetadata = {
            traceId,
            runId: null,
            type: 'chrome_trace',
            name: traceId,
          };

          set((state) => ({
            tracevis: buildUploadedTracePatch(state.tracevis, traceId, arrayBuffer, metadata),
          }));

          const runtime = await get().tracevis.loadTraceRuntime(
            {
              traceId,
              source: 'uploaded',
              runId: null,
              arrayBuffer,
            },
            metadata.name,
          );
          if (!runtime && get().tracevis.errorMap[traceId]) {
            set((state) => ({
              tracevis: removeRejectedUploadedTrace(state.tracevis, traceId, arrayBuffer),
            }));
          }
        } catch (error) {
          if (isTraceLoadCancellation(error)) {
            continue;
          }
          log.probe(0, 'tracevis-demo uploadTraceFiles failed', { file, error })();
          get().tracevis.setError(file.name, error);
        }
      }

      set((state) => ({
        tracevis: {
          ...state.tracevis,
          isLoading: false,
          dataLoaded: true,
        },
      }));
    },

    async loadTraceRuntime(params, displayName) {
      const key = makeTraceKey(params);
      const existing = get().tracevis.selectedTraceRuntimeMap[key];
      if (existing) {
        return existing;
      }

      const activeRequest = get().tracevis.activeTraceRuntimeLoadMap[key];
      if (activeRequest && !activeRequest.abortController.signal.aborted) {
        return activeRequest.promise;
      }

      const loadStartedAtMs = Date.now();
      get().tracevis.setError(params.traceId, null);
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          loadingTraceIdMap: {
            ...state.tracevis.loadingTraceIdMap,
            [params.traceId]: true,
          },
          traceLoadStartedAtMsMap: {
            ...state.tracevis.traceLoadStartedAtMsMap,
            [params.traceId]: loadStartedAtMs,
          },
        },
      }));
      const abortController = new AbortController();
      const promise = loadStaticTraceGraphRuntimeSource<TraceLoadParams, TraceLoadProgress>({
        source: {
          ...params,
          displayName,
          signal: abortController.signal,
          arrayBuffer:
            params.arrayBuffer ??
            (params.source === 'uploaded'
              ? get().tracevis.uploadedTraces[params.traceId]
              : undefined),
        },
        adapter: {
          load: (source, context) => prepareStaticTraceRuntimeOptions(source, context, get),
        },
        signal: abortController.signal,
        onProgress: (progress) => publishTraceLoadProgress(set, get, params.traceId, progress),
      })
        .then((runtimeSource): TracevisTraceRuntime => ({
          key,
          traceId: params.traceId,
          source: params.source,
          runId: params.runId ?? null,
          displayName,
          runtimeSource,
          traceGraph: new TraceGraph(runtimeSource),
        }))
        .then((runtime) => retainSelectedTraceRuntime(set, get, runtime))
        .catch((error: unknown) => {
          if (isTraceLoadCancellation(error) || abortController.signal.aborted) {
            return null;
          }
          log.probe(0, 'tracevis-demo loadTraceRuntime failed', { params, error })();
          get().tracevis.setError(params.traceId, error);
          return null;
        });
      const request: TraceRuntimeLoadRequestState = { abortController, promise };
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          activeTraceRuntimeLoadMap: {
            ...state.tracevis.activeTraceRuntimeLoadMap,
            [key]: request,
          },
        },
      }));
      try {
        return await promise;
      } finally {
        set((state) => {
          if (state.tracevis.activeTraceRuntimeLoadMap[key] !== request) {
            return state;
          }
          const loadingTraceIdMap = { ...state.tracevis.loadingTraceIdMap };
          const traceLoadStartedAtMsMap = { ...state.tracevis.traceLoadStartedAtMsMap };
          const traceLoadProgressMap = { ...state.tracevis.traceLoadProgressMap };
          const activeTraceRuntimeLoadMap = { ...state.tracevis.activeTraceRuntimeLoadMap };
          delete loadingTraceIdMap[params.traceId];
          delete traceLoadStartedAtMsMap[params.traceId];
          delete traceLoadProgressMap[params.traceId];
          delete activeTraceRuntimeLoadMap[key];
          return {
            tracevis: {
              ...state.tracevis,
              loadingTraceIdMap,
              traceLoadStartedAtMsMap,
              traceLoadProgressMap,
              activeTraceRuntimeLoadMap,
            },
          };
        });
      }
    },

    cancelTraceLoad(params) {
      get().tracevis.activeTraceRuntimeLoadMap[makeTraceKey(params)]?.abortController.abort();
    },

    setSelectedTraceRuntimeSelection(selection) {
      reconcileSelectedTraceRuntimeSelection(set, get, selection);
    },

    updatePrimaryTraceRuntimeGraph(update) {
      updateReadyTraceRuntimeSlots(set, (runtime, readyIndex) =>
        readyIndex === 0 ? { ...runtime, traceGraph: update(runtime.traceGraph) } : runtime,
      );
    },

    setTraceSearchFilterState(traceSearchFilterState) {
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          traceSearchFilterState,
          selectedTraceRuntimeSlots: state.tracevis.selectedTraceRuntimeSlots.map((runtime) =>
            runtime
              ? {
                  ...runtime,
                  traceGraph: applyTraceSearchFilterState(
                    runtime.traceGraph,
                    traceSearchFilterState,
                  ),
                }
              : null,
          ),
        },
      }));
    },

    setExampleTraceSelectionMap(exampleTraceSelectionMap, applyPresetDefaults = true) {
      const previousSelectionMap = get().tracevis.exampleTraceSelectionMap;
      for (const [traceId, selected] of Object.entries(previousSelectionMap)) {
        if (selected && !exampleTraceSelectionMap[traceId]) {
          get().tracevis.cancelTraceLoad({ traceId, source: 'example' });
        }
      }
      set((state) => {
        let configuredState = state.tracevis;
        let traceSearchFilterState = state.tracevis.traceSearchFilterState;

        // Apply catalog defaults only on selection transitions so subsequent user edits survive.
        for (const [traceId, selected] of Object.entries(exampleTraceSelectionMap)) {
          if (!selected || previousSelectionMap[traceId]) {
            continue;
          }

          const defaultConfiguration = getTracevisExampleTrace(traceId)?.defaultConfiguration;
          if (!defaultConfiguration) {
            continue;
          }

          if (defaultConfiguration.traceColorSchemeId !== undefined) {
            configuredState = {
              ...configuredState,
              ...buildSettingsPatch(configuredState, {
                traceColorSchemeId: defaultConfiguration.traceColorSchemeId,
              }),
            };
          }

          for (const searchFilter of defaultConfiguration.searchFilters ?? []) {
            traceSearchFilterState = addTraceSearchFilters(traceSearchFilterState, searchFilter);
          }
        }

        const didChangeSearchFilters =
          traceSearchFilterState !== state.tracevis.traceSearchFilterState;

        return {
          tracevis: {
            ...configuredState,
            exampleTraceSelectionMap,
            examplePresetRequest: (() => {
              if (!applyPresetDefaults) return null;
              const traceId = Object.keys(exampleTraceSelectionMap).find(
                (id) => exampleTraceSelectionMap[id],
              );
              if (!traceId) return null;
              if (previousSelectionMap[traceId]) return state.tracevis.examplePresetRequest;
              const preset = getTracevisExampleTrace(traceId)?.presets?.[0];
              return preset ? { traceId, presetId: preset.id } : null;
            })(),
            ...(didChangeSearchFilters
              ? {
                  traceSearchFilterState,
                  selectedTraceRuntimeSlots: state.tracevis.selectedTraceRuntimeSlots.map(
                    (runtime) =>
                      runtime
                        ? {
                            ...runtime,
                            traceGraph: applyTraceSearchFilterState(
                              runtime.traceGraph,
                              traceSearchFilterState,
                            ),
                          }
                        : null,
                  ),
                }
              : {}),
          },
        };
      });
    },

    setUploadedTraceSelectionMap(uploadedTraceSelectionMap) {
      const previousSelectionMap = get().tracevis.uploadedTraceSelectionMap;
      for (const [traceId, selected] of Object.entries(previousSelectionMap)) {
        if (selected && !uploadedTraceSelectionMap[traceId]) {
          get().tracevis.cancelTraceLoad({ traceId, source: 'uploaded' });
        }
      }
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          uploadedTraceSelectionMap,
        },
      }));
    },

    setSelectedTimeRange(timeRange) {
      set((state) => ({ tracevis: { ...state.tracevis, timeRange } }));
    },

    setHighlightedSpanRefs(highlightedSpanRefs) {
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          highlightedSpanRefs: dedupeScalarArray(highlightedSpanRefs),
        },
      }));
    },

    setExtendedSelectionMode(extendedSelectionMode) {
      set((state) => ({ tracevis: { ...state.tracevis, extendedSelectionMode } }));
    },

    setSelectedSpanRefs(selectedSpanRefs) {
      const dedupedSelectedSpanRefs = dedupeScalarArray(selectedSpanRefs);
      set((state) => {
        if (areScalarArraysEqual(state.tracevis.selectedSpanRefs, dedupedSelectedSpanRefs)) {
          return state;
        }
        const staleSession = state.tracevis.whySlowAnalysisSession
          ? markTraceAnalysisSessionStale(state.tracevis.whySlowAnalysisSession)
          : null;
        return {
          tracevis: {
            ...state.tracevis,
            selectedSpanRefs: dedupedSelectedSpanRefs,
            whySlowAnalysisSession: staleSession ?? state.tracevis.whySlowAnalysisSession,
            whySlowAnalysisError: null,
          },
        };
      });
    },

    setExpandedProcessIds(processIds) {
      const dedupedProcessIds = dedupeScalarArray(processIds);
      set((state) => {
        if (areScalarArraysEqual(state.tracevis.expandedProcessIds, dedupedProcessIds)) {
          return state;
        }
        return {
          tracevis: {
            ...state.tracevis,
            expandedProcessIds: dedupedProcessIds,
          },
        };
      });
    },

    pushBreadcrumb(entry) {
      if (entry.spanRef == null) {
        return;
      }

      const normalizedEntry = normalizeBreadcrumbEntry(entry);
      set((state) => {
        const existingIndex = state.tracevis.breadcrumb.findIndex(
          (crumb) => crumb.spanRef === normalizedEntry.spanRef,
        );
        let breadcrumb = state.tracevis.breadcrumb;
        let breadcrumbIndex = state.tracevis.breadcrumbIndex;

        if (existingIndex >= 0) {
          breadcrumb = breadcrumb.map((crumb, index) =>
            index === existingIndex ? mergeBreadcrumbEntry(crumb, normalizedEntry) : crumb,
          );
          breadcrumbIndex = existingIndex;
        } else {
          breadcrumb =
            breadcrumbIndex >= 0 && breadcrumbIndex < breadcrumb.length - 1
              ? breadcrumb.slice(0, breadcrumbIndex + 1)
              : [...breadcrumb];
          breadcrumb.push(normalizedEntry);
          if (breadcrumb.length > MAX_BREADCRUMB_ENTRIES) {
            breadcrumb = breadcrumb.slice(breadcrumb.length - MAX_BREADCRUMB_ENTRIES);
          }
          breadcrumbIndex = breadcrumb.length - 1;
        }

        return {
          tracevis: {
            ...state.tracevis,
            breadcrumb,
            breadcrumbIndex,
          },
        };
      });
    },

    goToBreadcrumb(index) {
      const target = get().tracevis.breadcrumb[index];
      if (!target) {
        return;
      }
      set((state) => ({
        tracevis: { ...state.tracevis, breadcrumbIndex: index },
      }));
      get().tracevis.setSelectedSpanRefs([target.spanRef]);
    },

    clearBreadcrumb() {
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          breadcrumb: [],
          breadcrumbIndex: -1,
        },
      }));
    },

    startWhySlowAnalysis(controller, options = {}) {
      if (!controller?.investigateSpanDossier) {
        const error = new Error('The mounted viewer does not support bounded why-slow analysis.');
        set((state) => ({
          tracevis: { ...state.tracevis, whySlowAnalysisError: error.message },
        }));
        return error;
      }
      const result = controller.investigateSpanDossier({
        ...options,
        includePeerComparison: true,
      });
      if (!result.ok) {
        const error = new Error(result.error.message);
        set((state) => ({
          tracevis: { ...state.tracevis, whySlowAnalysisError: error.message },
        }));
        return error;
      }
      const generation = get().tracevis.whySlowAnalysisGeneration + 1;
      const session = buildTraceWhySlowAnalysisSession({
        sessionId: `tracevis-analysis-${generation}`,
        generation,
        sourceKind: result.context.sourceKind,
        engineRevision: result.context.engineRevision,
        dossier: result.dossier,
      });
      if (!session) {
        const error = new Error('Unable to publish a bounded why-slow analysis session.');
        set((state) => ({
          tracevis: { ...state.tracevis, whySlowAnalysisError: error.message },
        }));
        return error;
      }
      set((state) => ({
        tracevis: {
          ...state.tracevis,
          previousWhySlowAnalysisSession: state.tracevis.whySlowAnalysisSession
            ? (markTraceAnalysisSessionSuperseded(state.tracevis.whySlowAnalysisSession) ??
              state.tracevis.whySlowAnalysisSession)
            : state.tracevis.previousWhySlowAnalysisSession,
          whySlowAnalysisSession: session,
          whySlowAnalysisGeneration: generation,
          whySlowAnalysisError: null,
        },
      }));
      return session;
    },

    getWhySlowAnalysisStatus(sessionId) {
      const { whySlowAnalysisSession, previousWhySlowAnalysisSession } = get().tracevis;
      const session = [whySlowAnalysisSession, previousWhySlowAnalysisSession].find(
        (candidate) => candidate?.sessionId === sessionId,
      );
      return session ?? new Error('The requested bounded analysis session is unavailable.');
    },

    observeWhySlowAnalysisContext(context) {
      set((state) => {
        const session = state.tracevis.whySlowAnalysisSession;
        if (
          !session ||
          session.status === 'stale' ||
          session.status === 'superseded' ||
          isTraceAnalysisSessionContextCurrent(session, context)
        ) {
          return state;
        }
        return {
          tracevis: {
            ...state.tracevis,
            whySlowAnalysisSession:
              markTraceAnalysisSessionStale(session) ?? state.tracevis.whySlowAnalysisSession,
            whySlowAnalysisError: null,
          },
        };
      });
    },

    navigateToSpanRef(spanRef) {
      get().tracevis.setSelectedSpanRefs([spanRef]);
    },
  },
}));

/** Initializes the standalone demo store. Reserved for future one-time setup. */
export function initStore() {}

/** Zustand store alias chunk for demo shell compatibility. */
export const roomStore = useRoomStore;
/** Zustand store alias chunk for app code that expects a named store export. */
export const store = roomStore;
/** Hook alias used by demo panels. */
export const useAppStore = useRoomStore;

/** Returns whether one mounted-controller update still matches an analysis session's exact scope. */
function isTraceAnalysisSessionContextCurrent(
  session: TraceAnalysisSessionSnapshot,
  context: EmbeddedTraceContext,
): boolean {
  return (
    context.sourceKind === session.scope.sourceKind &&
    context.engineRevision === session.scope.engineRevision &&
    context.selectedSpanCount === 1 &&
    context.selectedSpans[0]?.spanId === session.scope.selectedSpanId
  );
}

/** Parse one app-owned source into neutral static runtime options without retaining raw inputs. */
async function prepareStaticTraceRuntimeOptions(
  params: TraceLoadParams,
  context: TraceStaticSourceLoadContext<TraceLoadProgress>,
  get: StoreApi<AppState>['getState'],
): Promise<StaticTraceGraphRuntimeSourceOptions> {
  const example = params.source === 'example' ? getTracevisExampleTrace(params.traceId) : null;
  const declaredSpanAttributePaths = collectTraceColorSchemeAttributePaths(
    get().tracevis.traceColorSchemes,
  );
  if (example?.ranks) {
    return {
      identityKey: `tracevis-demo:${makeTraceKey(params)}`,
      name: params.displayName ?? params.traceId,
      spanLayout: example.spanLayout,
      chunks: buildTraceChunkDataFromTraceProcesses(example.ranks, {
        declaredSpanAttributePaths,
        retainSpanUserDataJson: example.retainSpanUserDataJson,
      }),
      crossProcessDependencies: example.crossProcessDependencies ?? [],
    };
  }

  let traceJson = (params.traceJson ?? example?.traceJson) as
    ChromeTraceFileSchema | null | undefined;
  let arrayBuffer = params.arrayBuffer;
  if (!traceJson) {
    if (example) {
      arrayBuffer =
        (await loadTracevisExampleBytes(example, {
          signal: context.signal,
          onProgress(progress) {
            context.reportProgress({
              ...progress,
              message: 'Downloading and decompressing trace…',
            });
          },
        })) ?? undefined;
    }
    if (!arrayBuffer && params.source === 'uploaded') {
      arrayBuffer = get().tracevis.uploadedTraces[params.traceId];
    }
    if (arrayBuffer) {
      const prepared = await loadChromeTraceInWorker(arrayBuffer, {
        createWorker: createChromeTraceWorker,
        declaredSpanAttributePaths,
        retainSpanUserDataJson: example?.retainSpanUserDataJson,
        signal: context.signal,
        transferInput: params.source === 'example',
        onProgress(progress) {
          context.reportProgress({
            phase: progress.phase === 'parsing' ? 'parsing' : 'preparing',
            message: progress.message,
            loadedBytes: progress.processedBytes,
            totalBytes: progress.totalBytes,
          });
        },
      });
      return {
        identityKey: `tracevis-demo:${makeTraceKey(params)}`,
        name: params.displayName ?? params.traceId,
        spanLayout: params.source === 'example' ? example?.spanLayout : undefined,
        chunks: prepared.chunks,
        ...(prepared.crossProcessDependencyTable
          ? { crossProcessDependencyTable: prepared.crossProcessDependencyTable }
          : { crossProcessDependencies: prepared.crossProcessDependencies }),
      };
    }
  }

  traceJson = normalizeChromeTraceFile(traceJson);
  if (!traceJson) {
    throw new Error('Unrecognized trace file format.');
  }

  context.reportProgress({ phase: 'preparing', message: 'Indexing trace events…' });
  await yieldToMainThread();
  const trace = parseChromeTrace(traceJson, { log });
  context.reportProgress({ phase: 'preparing', message: 'Building processes and tracks…' });
  await yieldToMainThread();
  const { ranks, crossProcessDependencies } = buildTraceRanksFromChromeTrace(trace, { log });
  return {
    identityKey: `tracevis-demo:${makeTraceKey(params)}`,
    name: params.displayName ?? params.traceId,
    spanLayout: params.source === 'example' ? example?.spanLayout : undefined,
    chunks: buildTraceChunkDataFromTraceProcesses(ranks, {
      declaredSpanAttributePaths,
      retainSpanUserDataJson: example?.retainSpanUserDataJson,
    }),
    crossProcessDependencies,
  };
}

/** Publish progress only while the matching trace remains visibly loading. */
function publishTraceLoadProgress(
  set: StoreApi<AppState>['setState'],
  get: StoreApi<AppState>['getState'],
  traceId: string,
  progress: TraceLoadProgress,
): void {
  if (!get().tracevis.loadingTraceIdMap[traceId]) {
    return;
  }
  set((state) => ({
    tracevis: {
      ...state.tracevis,
      traceLoadProgressMap: {
        ...state.tracevis.traceLoadProgressMap,
        [traceId]: progress,
      },
    },
  }));
}

/** Retain a completed runtime only while its source remains in the bounded selected set. */
function retainSelectedTraceRuntime(
  set: StoreApi<AppState>['setState'],
  get: StoreApi<AppState>['getState'],
  runtime: TracevisTraceRuntime,
): TracevisTraceRuntime {
  const selection = get().tracevis.selectedTraceRuntimeSelection;
  if (!selection.some((item) => makeTraceKey(item) === runtime.key)) {
    runtime.runtimeSource.traceStore.dispose();
    return runtime;
  }
  set((state) => ({
    tracevis: {
      ...state.tracevis,
      selectedTraceRuntimeMap: {
        ...state.tracevis.selectedTraceRuntimeMap,
        [runtime.key]: runtime,
      },
    },
  }));
  return runtime;
}

/** Atomically reconcile selected runtime slots before starting any missing source work. */
function reconcileSelectedTraceRuntimeSelection(
  set: StoreApi<AppState>['setState'],
  get: StoreApi<AppState>['getState'],
  requestedSelection: readonly TracevisTraceRuntimeSelection[],
): void {
  const selection = dedupeTraceRuntimeSelection(requestedSelection).slice(
    0,
    MAX_TRACE_SMALL_MULTIPLES,
  );
  const previousState = get().tracevis;
  if (areTraceRuntimeSelectionsEqual(previousState.selectedTraceRuntimeSelection, selection)) {
    return;
  }
  const previousRuntimeByKey = new Map<string, TracevisTraceRuntime>(
    Object.entries(previousState.selectedTraceRuntimeMap),
  );
  for (const runtime of previousState.selectedTraceRuntimeSlots) {
    if (runtime) {
      previousRuntimeByKey.set(runtime.key, runtime);
    }
  }
  const nextKeys = new Set(selection.map(makeTraceKey));
  const previousSelectedKeys = new Set(
    previousState.selectedTraceRuntimeSelection.map(makeTraceKey),
  );

  for (const previousKey of previousSelectedKeys) {
    if (!nextKeys.has(previousKey)) {
      previousState.activeTraceRuntimeLoadMap[previousKey]?.abortController.abort();
    }
  }
  const selectedTraceRuntimeMap: Record<string, TracevisTraceRuntime> = {};
  for (const key of nextKeys) {
    const runtime = previousRuntimeByKey.get(key);
    if (runtime) {
      selectedTraceRuntimeMap[key] = runtime;
    }
  }
  const publishedRuntimeSources = new Set(
    previousState.selectedTraceRuntimeSlots.flatMap((runtime) =>
      runtime ? [runtime.runtimeSource] : [],
    ),
  );
  for (const [key, runtime] of Object.entries(previousState.selectedTraceRuntimeMap)) {
    if (!nextKeys.has(key) && !publishedRuntimeSources.has(runtime.runtimeSource)) {
      runtime.runtimeSource.traceStore.dispose();
    }
  }
  const nextRuntimeSlots = selection.map((item) => {
    const runtime = previousRuntimeByKey.get(makeTraceKey(item));
    return runtime
      ? {
          ...runtime,
          displayName: item.displayName,
          traceGraph: applyTraceSearchFilterState(
            runtime.traceGraph,
            previousState.traceSearchFilterState,
          ),
        }
      : null;
  });
  const hasMissingRuntime = nextRuntimeSlots.some((runtime) => !runtime);
  const hasSharedPublishedRuntime = previousState.selectedTraceRuntimeSlots.some(
    (runtime) => runtime !== null && nextKeys.has(runtime.key),
  );
  const mustReleasePublishedViewer =
    hasMissingRuntime &&
    !hasSharedPublishedRuntime &&
    previousState.selectedTraceRuntimeSlots.some((runtime) => runtime !== null);
  const nextSelectedTraceRuntimeMap = hasMissingRuntime
    ? selectedTraceRuntimeMap
    : buildTraceRuntimeMap(nextRuntimeSlots);
  set((state) => ({
    tracevis: {
      ...state.tracevis,
      selectedTraceRuntimeSelection: selection,
      selectedTraceRuntimeMap: nextSelectedTraceRuntimeMap,
      // Keep a visible batch only when the successor reuses it; unrelated large traces must
      // release their prepared scenes before another decoded payload and worker graph arrive.
      selectedTraceRuntimeSlots: hasMissingRuntime
        ? hasSharedPublishedRuntime
          ? state.tracevis.selectedTraceRuntimeSlots
          : []
        : nextRuntimeSlots,
    },
  }));

  if (!hasMissingRuntime || !hasSharedPublishedRuntime) {
    disposeSupersededPublishedRuntimes(previousState.selectedTraceRuntimeSlots, nextRuntimeSlots);
  }

  const runtimeCompletions = selection.map((item, index) => {
    const runtime = nextRuntimeSlots[index];
    if (runtime) {
      return Promise.resolve(runtime);
    }
    if (!mustReleasePublishedViewer) {
      return get().tracevis.loadTraceRuntime(item, item.displayName);
    }
    // Clearing Zustand slots alone does not unmount deck.gl: React must commit and paint before
    // another decoded payload and worker graph compete with the outgoing trace for heap space.
    return yieldAfterTraceViewerRelease().then(() =>
      get().tracevis.selectedTraceRuntimeSelection === selection
        ? get().tracevis.loadTraceRuntime(item, item.displayName)
        : null,
    );
  });
  if (hasMissingRuntime) {
    void Promise.all(runtimeCompletions).then((runtimes) =>
      publishSelectedTraceRuntimeBatch(set, get, selection, runtimes),
    );
  }
}

/** Atomically publish one settled runtime batch if it still owns the current ordered selection. */
function publishSelectedTraceRuntimeBatch(
  set: StoreApi<AppState>['setState'],
  get: StoreApi<AppState>['getState'],
  selection: readonly TracevisTraceRuntimeSelection[],
  runtimes: readonly (TracevisTraceRuntime | null)[],
): void {
  if (get().tracevis.selectedTraceRuntimeSelection !== selection) {
    return;
  }
  const currentState = get().tracevis;
  const previousRuntimeSlots = currentState.selectedTraceRuntimeSlots;
  const publishedRuntimeByKey = new Map<string, TracevisTraceRuntime>();
  for (const runtime of previousRuntimeSlots) {
    if (runtime) {
      publishedRuntimeByKey.set(runtime.key, runtime);
    }
  }
  const selectedTraceRuntimeSlots = runtimes.map((runtime, index) => {
    if (!runtime) {
      return null;
    }
    const latestRuntime =
      publishedRuntimeByKey.get(runtime.key) ??
      currentState.selectedTraceRuntimeMap[runtime.key] ??
      runtime;
    return {
      ...latestRuntime,
      displayName: selection[index]!.displayName,
      traceGraph: applyTraceSearchFilterState(
        latestRuntime.traceGraph,
        currentState.traceSearchFilterState,
      ),
    };
  });
  set((state) => ({
    tracevis: {
      ...state.tracevis,
      dataLoaded: runtimes.some(Boolean) || state.tracevis.dataLoaded,
      selectedTraceRuntimeMap: buildTraceRuntimeMap(selectedTraceRuntimeSlots),
      selectedTraceRuntimeSlots,
    },
  }));
  disposeSupersededPublishedRuntimes(previousRuntimeSlots, selectedTraceRuntimeSlots);
}

/** Build the bounded selected-runtime lookup from one settled or fully reusable batch. */
function buildTraceRuntimeMap(
  runtimeSlots: readonly (TracevisTraceRuntime | null)[],
): Record<string, TracevisTraceRuntime> {
  return Object.fromEntries(
    runtimeSlots.flatMap((runtime) => (runtime ? [[runtime.key, runtime] as const] : [])),
  );
}

/** Dispose stores that are no longer retained by the newly published runtime batch. */
function disposeSupersededPublishedRuntimes(
  previousRuntimeSlots: readonly (TracevisTraceRuntime | null)[],
  nextRuntimeSlots: readonly (TracevisTraceRuntime | null)[],
): void {
  const retainedSources = new Set(
    nextRuntimeSlots.flatMap((runtime) => (runtime ? [runtime.runtimeSource] : [])),
  );
  for (const runtime of previousRuntimeSlots) {
    if (runtime && !retainedSources.has(runtime.runtimeSource)) {
      runtime.runtimeSource.traceStore.dispose();
    }
  }
}

/** Update ready runtime slots while preserving loading placeholders and source ownership. */
function updateReadyTraceRuntimeSlots(
  set: StoreApi<AppState>['setState'],
  update: (runtime: TracevisTraceRuntime, readyIndex: number) => TracevisTraceRuntime,
): void {
  set((state) => {
    let readyIndex = 0;
    let changed = false;
    const selectedTraceRuntimeSlots = state.tracevis.selectedTraceRuntimeSlots.map((runtime) => {
      if (!runtime) {
        return runtime;
      }
      const nextRuntime = update(runtime, readyIndex++);
      changed ||= nextRuntime !== runtime;
      return nextRuntime;
    });
    return changed ? { tracevis: { ...state.tracevis, selectedTraceRuntimeSlots } } : state;
  });
}

/** Remove duplicate selected identities while retaining their first role and label. */
function dedupeTraceRuntimeSelection(
  selection: readonly TracevisTraceRuntimeSelection[],
): TracevisTraceRuntimeSelection[] {
  const seen = new Set<string>();
  return selection.filter((item) => {
    const key = makeTraceKey(item);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/** Compare ordered selected source identities and their role labels. */
function areTraceRuntimeSelectionsEqual(
  left: readonly TracevisTraceRuntimeSelection[],
  right: readonly TracevisTraceRuntimeSelection[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (item, index) =>
        makeTraceKey(item) === makeTraceKey(right[index]!) &&
        item.displayName === right[index]!.displayName,
    )
  );
}

/** Returns whether a load failure was caused by user-requested cancellation. */
function isTraceLoadCancellation(error: unknown): boolean {
  return (
    error instanceof TraceChunkStoreLoadCancelledError ||
    isChromeTraceWorkerLoadCancelledError(error) ||
    (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError')
  );
}

function resolveTraceColorScheme(
  availableSchemes: ReadonlyArray<TraceColorScheme>,
  selectedSchemeId: string,
): TraceColorScheme {
  return (
    availableSchemes.find((scheme) => scheme.id === selectedSchemeId) ?? DEFAULT_TRACE_COLOR_SCHEME
  );
}

/** Resolves a selected color scheme id to one that exists in the current scheme list. */
function resolveTraceColorSchemeId(
  availableSchemes: ReadonlyArray<TraceColorScheme>,
  selectedSchemeId: string,
): string {
  return availableSchemes.some((scheme) => scheme.id === selectedSchemeId)
    ? selectedSchemeId
    : (availableSchemes[0]?.id ?? DEFAULT_VIS_SETTINGS.traceColorSchemeId);
}

/** Applies visualization setting updates while normalizing dependent fallback values. */
function buildSettingsPatch(
  state: TracevisDemoState,
  patch: Partial<VisSettings>,
): Pick<TracevisDemoState, 'visSettings' | 'selectedTraceColorScheme'> {
  const normalizedPatch = normalizeLegacyDependencyModeVisSettings(patch);
  const nextVisSettings: VisSettings = {
    ...state.visSettings,
    ...normalizedPatch,
    lineRoutingMode:
      normalizeLineRoutingMode(
        normalizedPatch.lineRoutingMode ?? state.visSettings.lineRoutingMode,
      ) ?? DEFAULT_VIS_SETTINGS.lineRoutingMode,
    traceColorSchemeId: resolveTraceColorSchemeId(
      state.traceColorSchemes,
      normalizedPatch.traceColorSchemeId ?? state.visSettings.traceColorSchemeId,
    ),
  };
  return {
    visSettings: nextVisSettings,
    selectedTraceColorScheme: resolveTraceColorScheme(
      state.traceColorSchemes,
      nextVisSettings.traceColorSchemeId,
    ),
  };
}

/**
 * Adds uploaded trace bytes and metadata, selecting the trace automatically when it is the first
 * accepted upload in the demo catalog.
 */
function buildUploadedTracePatch(
  state: TracevisDemoState,
  traceId: string,
  arrayBuffer: ArrayBuffer,
  metadata: UploadedTraceMetadata,
): TracevisDemoState {
  const isFirstUploadedTrace = state.uploadedTraceMetadatas.length === 0;
  return {
    ...state,
    uploadedTraces: {
      ...state.uploadedTraces,
      [traceId]: arrayBuffer,
    },
    uploadedTraceMetadatas: [
      ...state.uploadedTraceMetadatas.filter((item) => item.traceId !== traceId),
      metadata,
    ],
    uploadedTraceSelectionMap: isFirstUploadedTrace
      ? {
          ...state.uploadedTraceSelectionMap,
          [traceId]: true,
        }
      : state.uploadedTraceSelectionMap,
  };
}

/** Removes a rejected upload only while the catalog still owns the same input buffer. */
function removeRejectedUploadedTrace(
  state: TracevisDemoState,
  traceId: string,
  rejectedBuffer: ArrayBuffer,
): TracevisDemoState {
  if (state.uploadedTraces[traceId] !== rejectedBuffer) {
    return state;
  }
  const uploadedTraces = { ...state.uploadedTraces };
  const uploadedTraceSelectionMap = { ...state.uploadedTraceSelectionMap };
  delete uploadedTraces[traceId];
  delete uploadedTraceSelectionMap[traceId];
  return {
    ...state,
    uploadedTraces,
    uploadedTraceMetadatas: state.uploadedTraceMetadatas.filter(
      (metadata) => metadata.traceId !== traceId,
    ),
    uploadedTraceSelectionMap,
  };
}

/** Compares ordered scalar arrays used by selection and expansion state. */
function areScalarArraysEqual<T extends string | number>(
  left: readonly T[],
  right: readonly T[],
): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Removes duplicate scalar ids while preserving first-seen order. */
function dedupeScalarArray<T extends string | number>(values: readonly T[]): T[] {
  return Array.from(new Set(values));
}

/** Fills optional breadcrumb display fields with explicit nulls for stable store state. */
function normalizeBreadcrumbEntry(entry: TraceBreadcrumbEntry): TraceBreadcrumbEntry {
  return {
    spanRef: entry.spanRef,
    spanName: entry.spanName ?? null,
    spanKeywords: entry.spanKeywords ?? null,
    blockColor: entry.blockColor ?? null,
    blockTextColor: entry.blockTextColor ?? null,
  };
}

/** Merges fresher breadcrumb metadata into an existing breadcrumb entry. */
function mergeBreadcrumbEntry(
  current: TraceBreadcrumbEntry,
  next: TraceBreadcrumbEntry,
): TraceBreadcrumbEntry {
  return {
    ...current,
    spanName: current.spanName ?? next.spanName ?? null,
    spanKeywords: current.spanKeywords ?? next.spanKeywords ?? null,
    blockColor: current.blockColor ?? next.blockColor ?? null,
    blockTextColor: current.blockTextColor ?? next.blockTextColor ?? null,
  };
}
