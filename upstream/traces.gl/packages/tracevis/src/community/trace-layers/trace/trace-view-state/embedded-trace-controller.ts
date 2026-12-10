import { iterateTraceGraphSpanRefs } from '../trace-graph-accessors';
import { buildTraceDependencyTraversalProjection } from '../trace-graph/trace-dependency-traversal';
import { isSpanRef } from '../trace-graph/trace-id-encoder';
import { buildTraceSpanInvestigationDossier } from '../trace-graph/trace-span-investigation-dossier';
import { buildTraceSpanInvestigationEvidence } from '../trace-graph/trace-span-investigation-evidence';
import { searchTraceSpanCandidates } from '../trace-graph/trace-span-name-search';
import {
  buildEmbeddedTraceCausalProjectionOptions,
  buildEmbeddedTraceCriticalPath,
  buildEmbeddedTraceDependencyPaths,
  buildEmbeddedTraceDependencySummary,
  validateEmbeddedTraceCausalQueryOptions,
} from './embedded-trace-causal-context';
import { buildTraceSpanContext } from './trace-span-context';

import type { TraceSpanSearchScope } from '../trace-graph/trace-graph-types';
import type { TraceDependencyTraversalProjection } from '../trace-graph/trace-dependency-traversal';
import type { TraceSpanInvestigationDossier } from '../trace-graph/trace-span-investigation-dossier';
import type { TraceSpanInvestigationEvidence } from '../trace-graph/trace-span-investigation-evidence';
import type { SpanRef, TraceSpanId } from '../trace-graph/trace-types';
import type {
  EmbeddedTraceCausalQueryOptions,
  EmbeddedTraceCriticalPathResult,
  EmbeddedTraceDependencyPathsQueryOptions,
  EmbeddedTraceDependencyPathsResult,
  EmbeddedTraceDependencySummaryResult,
} from './embedded-trace-causal-context';
import type { TraceEngine } from './trace-engine';
import type { TraceSpanContextV1 } from './trace-span-context';

const MAX_SELECTED_SPAN_SUMMARIES = 16;
const MAX_CONTEXT_STRING_LENGTH = 256;
const MAX_SPAN_SEARCH_RESULTS = 16;

/** Absolute trace-time window currently visible in the embedded timeline. */
export type EmbeddedTraceVisibleTimeWindow = {
  /** Inclusive visible start time in milliseconds. */
  readonly startTimeMs: number;
  /** Inclusive visible end time in milliseconds. */
  readonly endTimeMs: number;
};

/** Bounded model-safe summary of one selected span. */
export type EmbeddedTraceSelectedSpanSummary = {
  /** Stable external span identifier. */
  readonly spanId: string;
  /** Human-readable span name. */
  readonly name: string;
  /** Human-readable owning process name. */
  readonly processName: string;
  /** Stable owning thread identifier. */
  readonly threadId: string;
};

/** Bounded ambiguous-span candidate that can be passed back to a controller action. */
export type EmbeddedTraceSpanCandidate = EmbeddedTraceSelectedSpanSummary & {
  /** Opaque selector valid only for this mounted graph revision. */
  readonly spanSelector: string;
};

/** Bounded exact span returned by loaded-trace discovery. */
export type EmbeddedTraceSpanSearchMatch = EmbeddedTraceSpanCandidate & {
  /** Finite absolute start time, or null when unavailable. */
  readonly startTimeMs: number | null;
  /** Finite absolute end time, or null when unavailable. */
  readonly endTimeMs: number | null;
  /** Finite duration, or null when unavailable. */
  readonly durationMs: number | null;
  /** Whether the current graph filters hide this exact span. */
  readonly filtered: boolean;
};

/** Bounded live state published by an embedded traces.gl controller. */
export type EmbeddedTraceContext = {
  /** Context schema version. */
  readonly version: 1;
  /** Host-supplied generic source family identifier. */
  readonly sourceKind: string;
  /** Monotonic mounted-engine revision. */
  readonly engineRevision: number;
  /** Total number of selected spans before summary truncation. */
  readonly selectedSpanCount: number;
  /** Bounded summaries for the leading selected spans. */
  readonly selectedSpans: readonly EmbeddedTraceSelectedSpanSummary[];
  /** Whether additional selected spans were omitted from this context. */
  readonly selectedSpansTruncated: boolean;
  /** Current visible absolute trace-time window. */
  readonly visibleTimeWindow: EmbeddedTraceVisibleTimeWindow;
  /** Number of processes in the currently displayed graph projections. */
  readonly displayedProcessCount: number;
  /** Number of processes in the unfiltered mounted graph datasets. */
  readonly totalProcessCount: number;
};

/** Stable error codes returned by embedded controller operations. */
export type EmbeddedTraceControllerErrorCode =
  | 'span_not_found'
  | 'span_id_ambiguous'
  | 'selection_empty'
  | 'viewer_not_ready'
  | 'invalid_time'
  | 'invalid_query'
  | 'span_context_unavailable';

/** Explicit failure returned without throwing across an embedding boundary. */
export type EmbeddedTraceControllerError = {
  /** Stable machine-readable failure code. */
  readonly code: EmbeddedTraceControllerErrorCode;
  /** Concise safe failure description. */
  readonly message: string;
  /** Bounded candidate summaries when a stable span id is ambiguous. */
  readonly candidates?: readonly EmbeddedTraceSpanCandidate[];
};

/** Shared explicit failure returned by embedded controller operations. */
export type EmbeddedTraceControllerFailure = {
  /** Indicates that the operation was rejected. */
  readonly ok: false;
  /** Explicit safe failure suitable for a model-facing tool result. */
  readonly error: EmbeddedTraceControllerError;
  /** Latest bounded state retained after the rejected operation. */
  readonly context: EmbeddedTraceContext;
};

/** Result of one embedded traces.gl controller operation. */
export type EmbeddedTraceControllerResult =
  | {
      /** Indicates that the operation was accepted. */
      readonly ok: true;
      /** Latest bounded state immediately after the operation. */
      readonly context: EmbeddedTraceContext;
    }
  | EmbeddedTraceControllerFailure;

/** Bounded result of one loaded-span discovery pass. */
export type EmbeddedTraceSpanSearchResult =
  | {
      /** Indicates that the search completed. */
      readonly ok: true;
      /** Normalized literal query used for the search. */
      readonly query: string;
      /** Total loaded matches found without retaining every match. */
      readonly matchCount: number;
      /** Duration-ranked bounded exact matches. */
      readonly matches: readonly EmbeddedTraceSpanSearchMatch[];
      /** Whether additional matches were omitted. */
      readonly matchesTruncated: boolean;
      /** Latest bounded viewer state. */
      readonly context: EmbeddedTraceContext;
    }
  | EmbeddedTraceControllerFailure;

/** Bounded result containing structured context for one exact span. */
export type EmbeddedTraceSpanContextResult =
  | {
      /** Indicates that span context was produced. */
      readonly ok: true;
      /** Versioned bounded selected-span evidence. */
      readonly spanContext: TraceSpanContextV1;
      /** Latest bounded viewer state. */
      readonly context: EmbeddedTraceContext;
    }
  | EmbeddedTraceControllerFailure;

/** Bounded options for investigating a selected or explicitly identified mounted span. */
export type EmbeddedTraceInvestigationOptions = {
  /** Stable span identifier; defaults to the primary selected span when omitted. */
  readonly spanId?: TraceSpanId;
  /** Opaque graph-generation-bound selector for an otherwise ambiguous span identifier. */
  readonly spanSelector?: string;
  /** Maximum dependency rows retained independently for each direction. */
  readonly dependencyLimit?: number;
  /** Whether to prepare bounded same-name peer evidence; explicit investigations default to true. */
  readonly includePeerComparison?: boolean;
};

/** Safe evidence or an explicit failure returned by one mounted-span investigation. */
export type EmbeddedTraceInvestigationResult =
  | {
      /** Indicates that bounded investigation evidence was successfully prepared. */
      readonly ok: true;
      /** Latest bounded state of the mounted viewer. */
      readonly context: EmbeddedTraceContext;
      /** Safe bounded timing and dependency evidence for the selected span. */
      readonly evidence: TraceSpanInvestigationEvidence;
    }
  | EmbeddedTraceControllerFailure;

/** Bounded exact-span options for preparing one framework-neutral multi-hop dossier. */
export type EmbeddedTraceInvestigationDossierOptions = EmbeddedTraceInvestigationOptions & {
  /** Maximum retained causal spans including the anchor; defaults to four and never exceeds eight. */
  readonly maxDepth?: number;
};

/** Safe multi-hop dossier or an explicit exact-span investigation failure. */
export type EmbeddedTraceInvestigationDossierResult =
  | {
      /** Indicates that bounded exact-span causal evidence was prepared successfully. */
      readonly ok: true;
      /** Latest safe mounted viewer state without changing the active selection. */
      readonly context: EmbeddedTraceContext;
      /** Safe graph-bounded causal chain, confidence-graded clues, and filter evidence. */
      readonly dossier: TraceSpanInvestigationDossier;
    }
  | EmbeddedTraceControllerFailure;

/** Host-facing control surface for one mounted embedded traces.gl viewer. */
export type EmbeddedTraceController = {
  /** Finds bounded duration-ranked spans using a literal loaded-trace query. */
  readonly findSpans: (
    query: string,
    limit?: number,
    searchScope?: TraceSpanSearchScope,
  ) => EmbeddedTraceSpanSearchResult;
  /** Returns bounded structured evidence for an exact or currently selected span. */
  readonly getSpanContext: (
    spanId?: TraceSpanId,
    spanSelector?: string,
  ) => EmbeddedTraceSpanContextResult;
  /** Returns bounded evidence and conservative signals for an exact or selected span. */
  readonly investigateSpan?: (
    options?: EmbeddedTraceInvestigationOptions,
  ) => EmbeddedTraceInvestigationResult;
  /** Returns a bounded multi-hop evidence dossier for an exact or selected span. */
  readonly investigateSpanDossier?: (
    options?: EmbeddedTraceInvestigationDossierOptions,
  ) => EmbeddedTraceInvestigationDossierResult;
  /** Returns bounded cycle-safe dependency paths for an exact or selected span. */
  readonly getDependencyPaths: (
    options?: EmbeddedTraceDependencyPathsQueryOptions,
  ) => EmbeddedTraceDependencyPathsResult;
  /** Returns bounded dependency and latency aggregates for an exact or selected span. */
  readonly getDependencySummary: (
    options?: EmbeddedTraceCausalQueryOptions,
  ) => EmbeddedTraceDependencySummaryResult;
  /** Returns a bounded duration-plus-wait critical-path candidate through a span. */
  readonly getCriticalPath: (
    options?: EmbeddedTraceCausalQueryOptions,
  ) => EmbeddedTraceCriticalPathResult;
  /** Selects the unique mounted span with the requested stable id. */
  readonly selectSpan: (
    spanId: TraceSpanId,
    spanSelector?: string,
  ) => EmbeddedTraceControllerResult;
  /** Selects and focuses a unique span, or focuses the current primary selection when omitted. */
  readonly focusSpan: (
    spanId?: TraceSpanId,
    spanSelector?: string,
  ) => EmbeddedTraceControllerResult;
  /** Selects and zooms to the unique mounted span with the requested stable id. */
  readonly zoomToSpan: (
    spanId: TraceSpanId,
    spanSelector?: string,
  ) => EmbeddedTraceControllerResult;
  /** Clears all mounted span and dependency selection state. */
  readonly clearSelection: () => EmbeddedTraceControllerResult;
  /** Centers the mounted viewport on one absolute trace timestamp. */
  readonly centerOnTime: (timeMs: number) => EmbeddedTraceControllerResult;
  /** Fits the mounted viewport to one exact absolute trace-time window. */
  readonly fitTimeWindow: (startTimeMs: number, endTimeMs: number) => EmbeddedTraceControllerResult;
  /** Resets the mounted viewport to the current graph bounds. */
  readonly resetView: () => EmbeddedTraceControllerResult;
  /** Expands or collapses every displayed process. */
  readonly setAllProcessesExpanded: (expand: boolean) => EmbeddedTraceControllerResult;
  /** Returns the latest bounded live context. */
  readonly getContext: () => EmbeddedTraceContext;
  /** Subscribes to engine and viewport context changes. */
  readonly subscribe: (listener: (context: EmbeddedTraceContext) => void) => () => void;
};

/** Minimal presentation port used by the headless controller for viewport-only actions. */
export type EmbeddedTraceViewportPort = {
  /** Zooms the visible viewport to one resolved runtime span ref. */
  readonly zoomToSpanRef: (spanRef: SpanRef) => void;
  /** Centers the visible viewport on one absolute trace timestamp. */
  readonly centerOnTime: (timeMs: number) => void;
  /** Fits the visible viewport to one absolute trace-time window. */
  readonly fitTimeWindow: (startTimeMs: number, endTimeMs: number) => void;
  /** Resets the visible viewport to the mounted graph bounds. */
  readonly resetView: () => void;
};

/** Mutable adapter retained only for the lifetime of one embedded viewer controller. */
export type EmbeddedTraceControllerAdapter = {
  /** Public controller exposed to the embedding host. */
  readonly controller: EmbeddedTraceController;
  /** Publishes an engine-driven state change to controller subscribers. */
  readonly publishContext: () => void;
  /** Updates the visible time window and publishes it when it changed. */
  readonly setVisibleTimeWindow: (timeWindow: EmbeddedTraceVisibleTimeWindow) => void;
};

/** Inputs used to create one framework-neutral embedded controller adapter. */
export type CreateEmbeddedTraceControllerAdapterOptions = {
  /** Mounted trace engine receiving controller actions. */
  readonly engine: TraceEngine;
  /** Generic source family identifier included in bounded context. */
  readonly sourceKind: string;
  /** Returns the currently mounted presentation port, when ready. */
  readonly getViewportPort: () => EmbeddedTraceViewportPort | null;
};

/** Creates a controller and its framework-neutral lifecycle adapter. */
export function createEmbeddedTraceControllerAdapter({
  engine,
  sourceKind,
  getViewportPort,
}: CreateEmbeddedTraceControllerAdapterOptions): EmbeddedTraceControllerAdapter {
  const listeners = new Set<(context: EmbeddedTraceContext) => void>();
  let visibleTimeWindow = getFullTraceTimeWindow(engine);

  const getContext = () => buildEmbeddedTraceContext(engine, sourceKind, visibleTimeWindow);
  const publishContext = () => {
    if (listeners.size === 0) {
      return;
    }
    const context = getContext();
    listeners.forEach((listener) => listener(context));
  };
  const success = (): EmbeddedTraceControllerResult => ({ ok: true, context: getContext() });
  const failure = (
    code: EmbeddedTraceControllerErrorCode,
    message: string,
    candidates?: readonly EmbeddedTraceSpanCandidate[],
  ): EmbeddedTraceControllerFailure => ({
    ok: false,
    error: { code, message, ...(candidates ? { candidates } : {}) },
    context: getContext(),
  });
  const spanResolver = createEmbeddedTraceSpanResolver(engine);
  const prepareCausalProjection = (
    options: EmbeddedTraceDependencyPathsQueryOptions,
  ):
    | { readonly ok: true; readonly projection: TraceDependencyTraversalProjection }
    | { readonly ok: false; readonly error: EmbeddedTraceControllerError } => {
    const validationError = validateEmbeddedTraceCausalQueryOptions(options);
    if (validationError) {
      return {
        ok: false,
        error: { code: 'invalid_query', message: validationError },
      };
    }
    const selectedSpanRef = engine.getSelectedSpanRefs()[0] ?? null;
    const resolved =
      options.spanId == null
        ? selectedSpanRef == null
          ? ({
              ok: false,
              error: {
                code: 'selection_empty' as const,
                message: 'No span is selected for causal analysis.',
              },
            } as const)
          : ({ ok: true, spanRef: selectedSpanRef } as const)
        : spanResolver.resolve(options.spanId, options.spanSelector);
    if (!resolved.ok) {
      return resolved;
    }
    return {
      ok: true,
      projection: buildTraceDependencyTraversalProjection({
        traceGraph: engine.getSnapshot().primaryTraceGraph,
        originSpanRef: resolved.spanRef,
        ...buildEmbeddedTraceCausalProjectionOptions(options),
      }),
    };
  };

  const controller: EmbeddedTraceController = {
    findSpans: (query, limit = MAX_SPAN_SEARCH_RESULTS, searchScope = 'name') => {
      const normalizedQuery = query.trim();
      if (
        !normalizedQuery ||
        normalizedQuery.length > MAX_CONTEXT_STRING_LENGTH ||
        normalizedQuery.startsWith('/')
      ) {
        return failure(
          'invalid_query',
          'Provide a non-empty literal span query; regular expressions are not accepted.',
        );
      }
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > MAX_SPAN_SEARCH_RESULTS ||
        (searchScope !== 'name' && searchScope !== 'all-fields')
      ) {
        return failure(
          'invalid_query',
          `Span discovery accepts a result limit from 1 through ${MAX_SPAN_SEARCH_RESULTS} and a supported search scope.`,
        );
      }
      const snapshot = engine.getSnapshot();
      const traceGraph = snapshot.primaryTraceGraph;
      const search = searchTraceSpanCandidates(traceGraph, normalizedQuery, limit, {
        collectMatchingSpanRefs: false,
        searchScope,
      });
      return {
        ok: true,
        query: truncateContextString(normalizedQuery),
        matchCount: search.matchCount,
        matches: search.records.map((record) => ({
          spanId: truncateContextString(String(record.spanId)),
          name: truncateContextString(record.blockName),
          processName: truncateContextString(record.processName),
          threadId: truncateContextString(
            String(traceGraph.getSpanStreamId(record.spanRef) ?? record.threadName),
          ),
          spanSelector: spanResolver.getSelector(record.spanRef),
          startTimeMs: finiteOrNull(record.primaryTiming.startTimeMs),
          endTimeMs: finiteOrNull(record.primaryTiming.endTimeMs),
          durationMs: finiteOrNull(record.primaryTiming.durationMs),
          filtered: record.filterReason.isFiltered,
        })),
        matchesTruncated: search.isCapped,
        context: getContext(),
      };
    },
    getSpanContext: (spanId, spanSelector) => {
      const selectedSpanRef = engine.getSelectedSpanRefs()[0] ?? null;
      const resolved =
        spanId == null
          ? selectedSpanRef == null
            ? ({
                ok: false,
                error: {
                  code: 'selection_empty',
                  message: 'No span is selected to inspect.',
                },
              } as const)
            : ({ ok: true, spanRef: selectedSpanRef } as const)
          : spanResolver.resolve(spanId, spanSelector);
      if (!resolved.ok) {
        return failure(resolved.error.code, resolved.error.message, resolved.error.candidates);
      }
      const spanContext = buildTraceSpanContext(
        engine.getSnapshot().primaryTraceGraph,
        resolved.spanRef,
      );
      if (!spanContext) {
        return failure(
          'span_context_unavailable',
          'Bounded structured context is unavailable for this span.',
        );
      }
      return { ok: true, spanContext, context: getContext() };
    },
    investigateSpan: (options = {}) => {
      if (options.spanSelector != null && options.spanId == null) {
        return failure(
          'invalid_query',
          'An exact span selector requires its corresponding span identifier.',
        );
      }
      const selectedSpanRef = engine.getSelectedSpanRefs()[0] ?? null;
      const resolved =
        options.spanId == null
          ? selectedSpanRef == null
            ? ({
                ok: false,
                error: {
                  code: 'selection_empty' as const,
                  message: 'No span is selected to investigate.',
                },
              } as const)
            : ({ ok: true, spanRef: selectedSpanRef } as const)
          : spanResolver.resolve(options.spanId, options.spanSelector);
      if (!resolved.ok) {
        return failure(resolved.error.code, resolved.error.message, resolved.error.candidates);
      }
      const snapshot = engine.getSnapshot();
      const evidence = buildTraceSpanInvestigationEvidence({
        traceGraph: snapshot.primaryTraceGraph,
        spanRef: resolved.spanRef,
        dependencyLimit: options.dependencyLimit,
        timingKey: snapshot.settings?.traceRunSummaryAggregationKey,
        includePeerComparison: options.includePeerComparison !== false,
        getSpanSelector: spanResolver.getSelector,
      });
      if (!evidence) {
        return failure(
          'span_not_found',
          'The requested span is not available in the current trace.',
        );
      }
      return { ok: true, context: getContext(), evidence };
    },
    investigateSpanDossier: (options = {}) => {
      if (options.spanSelector != null && options.spanId == null) {
        return failure(
          'invalid_query',
          'An exact span selector requires its corresponding span identifier.',
        );
      }
      if (
        options.maxDepth != null &&
        (!Number.isSafeInteger(options.maxDepth) || options.maxDepth < 1 || options.maxDepth > 8)
      ) {
        return failure('invalid_query', 'The investigation dossier depth must be between 1 and 8.');
      }
      const selectedSpanRef = engine.getSelectedSpanRefs()[0] ?? null;
      const resolved =
        options.spanId == null
          ? selectedSpanRef == null
            ? ({
                ok: false,
                error: {
                  code: 'selection_empty' as const,
                  message: 'No span is selected to investigate.',
                },
              } as const)
            : ({ ok: true, spanRef: selectedSpanRef } as const)
          : spanResolver.resolve(options.spanId, options.spanSelector);
      if (!resolved.ok) {
        return failure(resolved.error.code, resolved.error.message, resolved.error.candidates);
      }
      const snapshot = engine.getSnapshot();
      const dossier = buildTraceSpanInvestigationDossier({
        traceGraph: snapshot.primaryTraceGraph,
        spanRef: resolved.spanRef,
        dependencyLimit: options.dependencyLimit,
        maxDepth: options.maxDepth,
        timingKey: snapshot.settings?.traceRunSummaryAggregationKey,
        includePeerComparison: options.includePeerComparison !== false,
        getSpanSelector: spanResolver.getSelector,
      });
      if (!dossier) {
        return failure(
          'span_not_found',
          'The requested span is not available in the current trace.',
        );
      }
      return { ok: true, context: getContext(), dossier };
    },
    getDependencyPaths: (options = {}) => {
      const prepared = prepareCausalProjection(options);
      if (!prepared.ok) {
        return failure(prepared.error.code, prepared.error.message, prepared.error.candidates);
      }
      return {
        ok: true,
        paths: buildEmbeddedTraceDependencyPaths(
          prepared.projection,
          options.direction ?? 'both',
          spanResolver.getSelector,
        ),
        context: getContext(),
      };
    },
    getDependencySummary: (options = {}) => {
      const prepared = prepareCausalProjection(options);
      if (!prepared.ok) {
        return failure(prepared.error.code, prepared.error.message, prepared.error.candidates);
      }
      return {
        ok: true,
        summary: buildEmbeddedTraceDependencySummary(prepared.projection, spanResolver.getSelector),
        context: getContext(),
      };
    },
    getCriticalPath: (options = {}) => {
      const prepared = prepareCausalProjection(options);
      if (!prepared.ok) {
        return failure(prepared.error.code, prepared.error.message, prepared.error.candidates);
      }
      return {
        ok: true,
        criticalPath: buildEmbeddedTraceCriticalPath(prepared.projection, spanResolver.getSelector),
        context: getContext(),
      };
    },
    selectSpan: (spanId, spanSelector) => {
      const resolved = spanResolver.resolve(spanId, spanSelector);
      if (!resolved.ok) {
        return failure(resolved.error.code, resolved.error.message, resolved.error.candidates);
      }
      engine.dispatch({ type: 'selectSpan', spanRef: resolved.spanRef });
      return success();
    },
    focusSpan: (spanId, spanSelector) => {
      const selectedSpanRef = engine.getSelectedSpanRefs()[0] ?? null;
      const resolved =
        spanId == null
          ? selectedSpanRef == null
            ? ({
                ok: false,
                error: {
                  code: 'selection_empty',
                  message: 'No span is selected to focus.',
                },
              } as const)
            : ({ ok: true, spanRef: selectedSpanRef } as const)
          : spanResolver.resolve(spanId, spanSelector);
      if (!resolved.ok) {
        return failure(resolved.error.code, resolved.error.message, resolved.error.candidates);
      }
      engine.dispatch({ type: 'selectSpan', spanRef: resolved.spanRef, isExtendedSelection: true });
      getViewportPort()?.zoomToSpanRef(resolved.spanRef);
      return success();
    },
    zoomToSpan: (spanId, spanSelector) => {
      const resolved = spanResolver.resolve(spanId, spanSelector);
      if (!resolved.ok) {
        return failure(resolved.error.code, resolved.error.message, resolved.error.candidates);
      }
      const viewportPort = getViewportPort();
      if (!viewportPort) {
        return failure('viewer_not_ready', 'The trace viewport is not mounted yet.');
      }
      viewportPort.zoomToSpanRef(resolved.spanRef);
      return success();
    },
    clearSelection: () => {
      engine.dispatch({ type: 'clearSelection' });
      return success();
    },
    centerOnTime: (timeMs) => {
      if (!Number.isFinite(timeMs)) {
        return failure('invalid_time', 'The requested trace time must be finite.');
      }
      const viewportPort = getViewportPort();
      if (!viewportPort) {
        return failure('viewer_not_ready', 'The trace viewport is not mounted yet.');
      }
      viewportPort.centerOnTime(timeMs);
      return success();
    },
    fitTimeWindow: (startTimeMs, endTimeMs) => {
      if (
        !Number.isFinite(startTimeMs) ||
        !Number.isFinite(endTimeMs) ||
        endTimeMs <= startTimeMs
      ) {
        return failure(
          'invalid_time',
          'The requested trace-time window must contain two finite increasing times.',
        );
      }
      const viewportPort = getViewportPort();
      if (!viewportPort) {
        return failure('viewer_not_ready', 'The trace viewport is not mounted yet.');
      }
      viewportPort.fitTimeWindow(startTimeMs, endTimeMs);
      return success();
    },
    resetView: () => {
      const viewportPort = getViewportPort();
      if (!viewportPort) {
        return failure('viewer_not_ready', 'The trace viewport is not mounted yet.');
      }
      viewportPort.resetView();
      return success();
    },
    setAllProcessesExpanded: (expand) => {
      engine.dispatch({ type: 'setAllProcessesExpanded', expand });
      return success();
    },
    getContext,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    controller,
    publishContext,
    setVisibleTimeWindow: (timeWindow) => {
      if (
        visibleTimeWindow.startTimeMs === timeWindow.startTimeMs &&
        visibleTimeWindow.endTimeMs === timeWindow.endTimeMs
      ) {
        return;
      }
      visibleTimeWindow = timeWindow;
      publishContext();
    },
  };
}

/** Builds bounded live context from current engine state without materializing trace rows. */
export function buildEmbeddedTraceContext(
  engine: TraceEngine,
  sourceKind: string,
  visibleTimeWindow: EmbeddedTraceVisibleTimeWindow = getFullTraceTimeWindow(engine),
): EmbeddedTraceContext {
  const snapshot = engine.getSnapshot();
  const selectedSpans = snapshot.selectedSpans
    .slice(0, MAX_SELECTED_SPAN_SUMMARIES)
    .map(({ span }) => ({
      spanId: truncateContextString(String(span.spanId)),
      name: truncateContextString(span.name),
      processName: truncateContextString(span.processName),
      threadId: truncateContextString(String(span.threadId)),
    }));
  return {
    version: 1,
    sourceKind: truncateContextString(sourceKind),
    engineRevision: snapshot.revision,
    selectedSpanCount: snapshot.selectedSpans.length,
    selectedSpans,
    selectedSpansTruncated: snapshot.selectedSpans.length > selectedSpans.length,
    visibleTimeWindow,
    displayedProcessCount: snapshot.traceGraphs.reduce(
      (count, traceGraph) => count + traceGraph.stats.processCount,
      0,
    ),
    totalProcessCount: snapshot.traceGraphs.reduce(
      (count, traceGraph) => count + traceGraph.traceDataset.processes.length,
      0,
    ),
  };
}

type EmbeddedTraceSpanResolution =
  | {
      /** Indicates that exactly one span matched. */
      readonly ok: true;
      /** Exact runtime ref for the uniquely matched span. */
      readonly spanRef: SpanRef;
    }
  | {
      /** Indicates that the id was missing or ambiguous. */
      readonly ok: false;
      /** Explicit safe resolution failure. */
      readonly error: EmbeddedTraceControllerError;
    };

/** Duplicate-aware resolver and opaque selector source for one controller lifetime. */
type EmbeddedTraceSpanResolver = {
  /** Resolves one stable id and optional selector against the mounted graph. */
  readonly resolve: (spanId: TraceSpanId, spanSelector?: string) => EmbeddedTraceSpanResolution;
  /** Builds one selector that remains stable until the mounted graph changes. */
  readonly getSelector: (spanRef: SpanRef) => string;
};

/** Resolves an id exactly once against the primary mounted graph and distinguishes ambiguity. */
export function resolveEmbeddedTraceSpan(
  engine: TraceEngine,
  spanId: TraceSpanId,
): EmbeddedTraceSpanResolution {
  return resolveEmbeddedTraceSpanFromIndex(
    buildEmbeddedTraceSpanResolutionIndex(engine.getSnapshot().primaryTraceGraph),
    spanId,
    engine.getSnapshot().primaryTraceGraph,
  );
}

/** Creates a resolver whose duplicate-aware index is rebuilt only when the mounted graph changes. */
function createEmbeddedTraceSpanResolver(engine: TraceEngine): EmbeddedTraceSpanResolver {
  let indexedTraceGraph: ReturnType<TraceEngine['getSnapshot']>['primaryTraceGraph'] | null = null;
  let resolutionIndex: ReadonlyMap<TraceSpanId, readonly SpanRef[]> = new Map();
  let graphRevision = 0;
  /** Refreshes the duplicate-aware resolution state only after graph replacement. */
  const prepareResolutionState = () => {
    const traceGraph = engine.getSnapshot().primaryTraceGraph;
    if (traceGraph !== indexedTraceGraph) {
      indexedTraceGraph = traceGraph;
      resolutionIndex = buildEmbeddedTraceSpanResolutionIndex(traceGraph);
      graphRevision += 1;
    }
    return traceGraph;
  };
  return {
    resolve: (spanId, spanSelector) => {
      const traceGraph = prepareResolutionState();
      return resolveEmbeddedTraceSpanFromIndex(
        resolutionIndex,
        spanId,
        traceGraph,
        graphRevision,
        spanSelector,
      );
    },
    getSelector: (spanRef) => {
      prepareResolutionState();
      return buildSpanSelector(graphRevision, spanRef);
    },
  };
}

/** Builds duplicate-aware stable-id resolution state once for one mounted graph. */
function buildEmbeddedTraceSpanResolutionIndex(
  traceGraph: ReturnType<TraceEngine['getSnapshot']>['primaryTraceGraph'],
): ReadonlyMap<TraceSpanId, readonly SpanRef[]> {
  const resolutionIndex = new Map<TraceSpanId, SpanRef[]>();
  for (const spanRef of iterateTraceGraphSpanRefs(traceGraph)) {
    const spanId = traceGraph.getSpanId(spanRef);
    if (spanId == null) {
      continue;
    }
    const candidates = resolutionIndex.get(spanId) ?? [];
    if (candidates.length < MAX_SELECTED_SPAN_SUMMARIES) {
      candidates.push(spanRef);
    }
    resolutionIndex.set(spanId, candidates);
  }
  return resolutionIndex;
}

/** Resolves one stable id from prepared duplicate-aware graph state. */
function resolveEmbeddedTraceSpanFromIndex(
  resolutionIndex: ReadonlyMap<TraceSpanId, readonly SpanRef[]>,
  spanId: TraceSpanId,
  traceGraph: ReturnType<TraceEngine['getSnapshot']>['primaryTraceGraph'],
  engineRevision = 0,
  spanSelector?: string,
): EmbeddedTraceSpanResolution {
  if (!resolutionIndex.has(spanId)) {
    return {
      ok: false,
      error: {
        code: 'span_not_found',
        message: `Span id ${JSON.stringify(truncateContextString(String(spanId)))} was not found in the mounted trace.`,
      },
    };
  }
  const spanRefs = resolutionIndex.get(spanId) ?? [];
  if (spanSelector) {
    const selected = parseSpanSelector(spanSelector, engineRevision);
    if (selected != null && traceGraph.getSpanId(selected) === spanId) {
      return { ok: true, spanRef: selected };
    }
    return {
      ok: false,
      error: {
        code: 'span_not_found',
        message: 'The span selector is stale or does not match this mounted trace.',
      },
    };
  }
  if (spanRefs.length === 1) {
    return { ok: true, spanRef: spanRefs[0]! };
  }
  return {
    ok: false,
    error: {
      code: 'span_id_ambiguous',
      message: `Span id ${JSON.stringify(truncateContextString(String(spanId)))} is ambiguous in the mounted trace.`,
      candidates: spanRefs.map((spanRef) => ({
        spanId: truncateContextString(String(spanId)),
        name: truncateContextString(traceGraph.getSpanName(spanRef) ?? 'unnamed span'),
        processName: truncateContextString(
          traceGraph.getSpanRankName(spanRef) ?? 'unknown process',
        ),
        threadId: truncateContextString(
          String(traceGraph.getSpanStreamId(spanRef) ?? 'unknown thread'),
        ),
        spanSelector: buildSpanSelector(engineRevision, spanRef),
      })),
    },
  };
}

/** Builds a bounded opaque selector for one ambiguous candidate in one graph revision. */
function buildSpanSelector(engineRevision: number, spanRef: SpanRef): string {
  return `candidate:${engineRevision}:${String(spanRef)}`;
}

/** Parses an opaque selector only for its exact mounted engine revision. */
function parseSpanSelector(spanSelector: string, engineRevision: number): SpanRef | null {
  const prefix = `candidate:${engineRevision}:`;
  if (!spanSelector.startsWith(prefix)) {
    return null;
  }
  const spanRefText = spanSelector.slice(prefix.length);
  if (!/^(0|[1-9]\d*)$/.test(spanRefText)) {
    return null;
  }
  const spanRef = Number(spanRefText);
  return isSpanRef(spanRef) ? spanRef : null;
}

/** Returns the full mounted graph time range used before a viewport reports its bounds. */
export function getFullTraceTimeWindow(engine: TraceEngine): EmbeddedTraceVisibleTimeWindow {
  const traceGraphs = engine.getSnapshot().traceGraphs;
  if (traceGraphs.length === 0) {
    return { startTimeMs: 0, endTimeMs: 0 };
  }
  return {
    startTimeMs: Math.min(...traceGraphs.map((traceGraph) => traceGraph.minTimeMs)),
    endTimeMs: Math.max(...traceGraphs.map((traceGraph) => traceGraph.maxTimeMs)),
  };
}

/** Truncates one untrusted context string to the fixed model-context budget. */
function truncateContextString(value: string): string {
  return value.length <= MAX_CONTEXT_STRING_LENGTH
    ? value
    : `${value.slice(0, MAX_CONTEXT_STRING_LENGTH - 1)}…`;
}

/** Converts one timing scalar into bounded JSON-safe output. */
function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}
