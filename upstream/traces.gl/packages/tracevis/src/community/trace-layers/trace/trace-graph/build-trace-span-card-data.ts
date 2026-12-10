import { getDirectParentSpanRefs, isValidSourceSpanRef } from './trace-graph-internal-helpers';
import {
  buildTraceSpanBySpanRef,
  buildTraceSpanDescendants,
  getProcessIdByRankNum,
  getSelectedCardSpanRef,
  getTraceSpanChildDependenciesFromTraceGraph,
} from './trace-graph-selection-utils';
import { isCrossProcessDependencyRef, isSameProcessDependencyRef } from './trace-id-encoder';

import type {
  TraceDependencySource,
  TraceSameProcessDependencySource,
} from '../trace-graph-accessors';
import type { TraceGraph } from './trace-graph';
import type {
  TraceGraphDescendantOptions,
  TraceGraphDescendantResult,
  TraceSpanFilterMask,
} from './trace-graph-types';
import type { DependencyRef, ProcessRef, TraceDependencyRef } from './trace-id-encoder';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceDependency,
  TraceSameProcessDependency,
  TraceSpanId,
  TraceSpanTiming,
  TraceThreadId,
} from './trace-types';

const DEFAULT_TRACE_SPAN_CARD_DESCENDANT_LIMIT = 1000;
const PARENT_KEYWORD = 'PARENT';
const PARENT_KEYWORD_SET = new Set(['PARENT']);
/** Hard cap applied independently to each dependency-derived span-card section. */
export const DEFAULT_TRACE_SPAN_CARD_DEPENDENCY_LIMIT = 100;
const EMPTY_TRACE_SPAN_CARD_ENDPOINT_DEPENDENCY_ENTRY_COLLECTION = {
  entries: [],
  totalCount: 0,
  truncated: false,
} satisfies TraceSpanCardEndpointDependencyEntryCollection;

/** Dependency edge shape exposed by selected-card compatibility helpers. */
export type TraceCardDependency = TraceDependency;

/** Cross-process dependency edge shape exposed by selected-card compatibility helpers. */
export type TraceCardCrossProcessDependency = TraceCrossProcessDependency;

/** Lightweight span row used by selected-card surfaces without exposing TraceSpan objects. */
export type TraceCardSpan = {
  /** Stable process-local span ref for runtime selection and geometry. */
  spanRef: SpanRef;
  /** Stable source span id kept as display and debug metadata. */
  spanId: TraceSpanId;
  /** Owning stream id. */
  threadId: TraceThreadId;
  /** Human-readable process label attached to the span. */
  processName: string;
  /** Span display name. */
  name: string;
  /** Optional keyword labels shown in cards, search, and filters. */
  keywords?: string[];
  /** Optional unresolved cross-rank endpoint id kept for color hooks. */
  crossProcessEndpointId: TraceCrossProcessEndpointId | null;
  /** Structured unresolved cross-rank endpoints kept for color hooks. */
  crossProcessDependencyEndpoints: TraceCrossProcessEndpoint[];
  /** Primary timing key selected for the span. */
  primaryTimingKey: string;
  /** Available timing projections keyed by source. */
  timings: Record<string, TraceSpanTiming>;
  /** Optional span user data shown by the card. */
  userData?: Record<string, unknown>;
  /** Bitmask describing which graph filters matched this span. */
  filterMask: TraceSpanFilterMask;
  /** Whether this span is removed from the rendered filtered view. */
  isFiltered: boolean;
};

/** Process-aware parent-chain row for the selected span card. */
export type TraceSpanCardParentChainEntry = {
  /** Stable process-local span ref for the parent row. */
  spanRef: SpanRef;
  /** Exact parent span data resolved from the span ref. */
  span: TraceCardSpan;
  /** One-based position of the row within the full raw parent chain. */
  chainIndex: number;
  /** Whether the parent row is removed from the rendered filtered view. */
  isFiltered: boolean;
};

/** Directional dependency row for the selected span card. */
export type TraceSpanCardDependencyEntry = {
  /** Dependency edge backing the selected-card row. */
  dependency: TraceDependency;
  /** Raw dependency ref when the dependency comes from canonical storage. */
  dependencyRef: DependencyRef | null;
  /** Canonical dependency ref when the dependency is present in the current filtered view. */
  visibleDependencyRef: TraceDependencyRef | null;
  /** Stable process-local span ref for the dependency source span. */
  startSpanRef: SpanRef;
  /** Stable process-local span ref for the dependency destination span. */
  endSpanRef: SpanRef;
  /** Exact dependency source span data resolved from the span ref. */
  startSpan: TraceCardSpan;
  /** Exact dependency destination span data resolved from the span ref. */
  endSpan: TraceCardSpan;
};

/** Bounded dependency rows plus the uncapped directional count for one span-card section. */
export type TraceSpanCardDependencyEntryCollection = {
  /** Dependency rows retained under the section cap. */
  entries: TraceSpanCardDependencyEntry[];
  /** Total dependency row count before the section cap. */
  totalCount: number;
  /** Whether additional dependency rows were omitted by the section cap. */
  truncated: boolean;
};

/** Visible child-dependency row for the selected span card. */
export type TraceSpanCardChildDependency = {
  /** Dependency edge backing the child row. */
  dependency: TraceDependency;
  /** Stable process-local span ref for the child span. */
  childSpanRef: SpanRef;
  /** Exact child span data resolved from the span ref. */
  childSpan: TraceCardSpan;
};

/** Recursive descendant row reachable from the selected span card. */
export type TraceSpanCardDescendantEntry = {
  /** Dependency edge used to reach the descendant. */
  dependency: TraceDependency;
  /** Canonical dependency ref when the descendant edge is visible in the filtered graph. */
  visibleDependencyRef: TraceDependencyRef | null;
  /** Exact dependency source span data resolved from the dependency start ref. */
  startSpan: TraceCardSpan;
  /** Exact dependency destination span data resolved from the dependency end ref. */
  endSpan: TraceCardSpan;
  /** Stable process-local span ref for the descendant span. */
  childSpanRef: SpanRef;
  /** Exact descendant span data resolved from the span ref. */
  childSpan: TraceCardSpan;
  /** Stores the one-based tree depth of the descendant row. */
  depth: number;
  /** Stable source parent span id kept for compatibility/debug metadata. */
  parentSpanId: TraceSpanId;
};

/** Captures one bounded recursive descendant traversal result for span-card rendering. */
export type TraceSpanCardDescendantResult = Omit<TraceGraphDescendantResult, 'entries'> & {
  /** Descendant rows in traversal order, truncated to the requested limit. */
  entries: TraceSpanCardDescendantEntry[];
};

/** Cross-process endpoint row for the selected span card. */
export type TraceSpanCardEndpointDependencyEntry = {
  /** Endpoint metadata attached to the selected span. */
  endpoint: TraceCrossProcessEndpoint;
  /** Resolved dependency when the endpoint is backed by a loaded edge. */
  dependency: TraceCrossProcessDependency | null;
  /** Canonical dependency ref when the dependency is present in the current filtered view. */
  visibleDependencyRef: TraceDependencyRef | null;
  /** Resolved target span for direct navigation and labels, when loaded. */
  targetSpan: TraceCardSpan | null;
};

/** Bounded cross-rank endpoint rows plus the uncapped endpoint count for one span card. */
export type TraceSpanCardEndpointDependencyEntryCollection = {
  /** Cross-rank endpoint rows retained under the section cap. */
  entries: TraceSpanCardEndpointDependencyEntry[];
  /** Total cross-rank endpoint count before the section cap. */
  totalCount: number;
  /** Whether additional cross-rank endpoint rows were omitted by the section cap. */
  truncated: boolean;
};

/** Complete selected-span data bundle consumed by TraceSpanCard. */
export type TraceSpanCardModel = {
  /** Exact selected span data resolved from the card input ref. */
  span: TraceCardSpan;
  /** Earliest graph-relative time shared by timings and histogram tabs. */
  traceMinTimeMs: number;
  /** Human-readable process label for the selected span. */
  processName: string;
  /** Human-readable thread or stream label for the selected span. */
  streamLabel: string;
  /** Incoming dependency rows for visible parent/dependency rendering. */
  visibleIncomingDependencyEntries: TraceSpanCardDependencyEntry[];
  /** Total visible incoming dependency count before card row capping. */
  visibleIncomingDependencyEntryCount: number;
  /** Whether visible incoming dependency rows were capped. */
  visibleIncomingDependencyEntriesTruncated: boolean;
  /** Incoming dependency rows including hidden spans. */
  fullIncomingDependencyEntries: TraceSpanCardDependencyEntry[];
  /** Total incoming dependency count including hidden spans before card row capping. */
  fullIncomingDependencyEntryCount: number;
  /** Whether incoming dependency rows including hidden spans were capped. */
  fullIncomingDependencyEntriesTruncated: boolean;
  /** Outgoing dependency rows for visible dependent/dependency rendering. */
  visibleOutgoingDependencyEntries: TraceSpanCardDependencyEntry[];
  /** Total visible outgoing dependency count before card row capping. */
  visibleOutgoingDependencyEntryCount: number;
  /** Whether visible outgoing dependency rows were capped. */
  visibleOutgoingDependencyEntriesTruncated: boolean;
  /** Outgoing dependency rows including hidden spans. */
  fullOutgoingDependencyEntries: TraceSpanCardDependencyEntry[];
  /** Total outgoing dependency count including hidden spans before card row capping. */
  fullOutgoingDependencyEntryCount: number;
  /** Whether outgoing dependency rows including hidden spans were capped. */
  fullOutgoingDependencyEntriesTruncated: boolean;
  /** Full parent chain regardless of filtering. */
  fullParentChain: TraceSpanCardParentChainEntry[];
  /** Visible parent chain after filtering. */
  visibleParentChain: TraceSpanCardParentChainEntry[];
  /** Cross-process dependency endpoint rows for the compact cross-rank summary. */
  endpointsWithDeps: TraceSpanCardEndpointDependencyEntry[];
  /** Total cross-rank endpoint count before card row capping. */
  endpointDependencyEntryCount: number;
  /** Whether cross-rank endpoint rows were capped. */
  endpointsWithDepsTruncated: boolean;
};

/** Builds the lightweight span-card span row for one exact runtime span ref. */
export function buildTraceCardSpan(params: {
  /** Graph that owns the span ref. */
  traceGraph: Readonly<TraceGraph>;
  /** Exact runtime span ref to resolve. */
  spanRef: SpanRef;
}): TraceCardSpan | null {
  const block = params.traceGraph.getSpanDetailSource(params.spanRef);
  if (!block) {
    return null;
  }

  const filterReason = params.traceGraph.spanFilterReason(params.spanRef);
  return {
    spanRef: params.spanRef,
    spanId: block.spanId,
    threadId: block.threadId,
    processName: block.processName,
    name: block.name,
    keywords: block.keywords ? [...block.keywords] : undefined,
    crossProcessEndpointId: block.crossProcessEndpointId,
    crossProcessDependencyEndpoints: [...block.crossProcessDependencyEndpoints],
    primaryTimingKey: block.primaryTimingKey,
    timings: block.timings,
    userData: block.userData,
    filterMask: filterReason.filterMask,
    isFiltered: filterReason.isFiltered,
  };
}

/** Returns the selected-card dependency edge without materializing block-id state. */
export function buildTraceCardDependency(params: {
  /** Dependency edge currently used as the card source. */
  dependency: Readonly<TraceDependency>;
  /** Optional graph source kept for call sites that already carry it. */
  traceGraph?: unknown;
}): TraceCardDependency {
  return params.dependency;
}

/** Returns the selected-card cross-process dependency edge without materializing block-id state. */
export function buildTraceCardCrossProcessDependency(params: {
  /** Cross-process dependency edge currently used as the card source. */
  dependency: Readonly<TraceCrossProcessDependency>;
}): TraceCardCrossProcessDependency {
  return params.dependency;
}

/** Returns original dependency-chain rows without visible-only rewiring. */
export function getTraceSpanDependencyChain(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  dependencyKey: string,
): TraceCardSpan[] {
  if (dependencyKey.toUpperCase() === PARENT_KEYWORD) {
    return getTraceSpanParentDependencyChainEntries(traceGraph, spanRef).map((entry) => entry.span);
  }

  return buildDependencyChainFromSourceAdapter({
    spanRef,
    dependencyKey,
    traceGraph,
  });
}

/** Returns original parent dependency rows without visible-only rewiring. */
export function getTraceSpanParentDependencyChainEntries(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
): TraceSpanCardParentChainEntry[] {
  return buildParentDependencyChainBySpanRef({
    spanRef,
    traceGraph,
    useVisibleParents: false,
  });
}

/** Returns dependency-chain rows whose endpoints remain visible after filtering. */
export function getTraceSpanVisibleDependencyChain(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  dependencyKey: string,
): TraceCardSpan[] {
  if (dependencyKey.toUpperCase() === PARENT_KEYWORD) {
    return buildParentDependencyChainBySpanRef({
      spanRef,
      traceGraph,
      useVisibleParents: true,
    }).map((entry) => entry.span);
  }

  return buildDependencyChainFromSourceAdapter({
    spanRef,
    dependencyKey,
    traceGraph,
    visibleOnly: true,
  });
}

/** Builds process-aware parent-chain rows for the selected span card. */
export function getTraceSpanParentChainEntries(params: {
  /** Exact selected span ref. */
  spanRef: SpanRef;
  /** Graph that owns the selected span. */
  traceGraph: Readonly<TraceGraph>;
  /** Whether hidden parent rows should be included. */
  includeHidden: boolean;
}): TraceSpanCardParentChainEntry[] {
  const fullParentChain = getTraceSpanParentDependencyChainEntries(
    params.traceGraph,
    params.spanRef,
  );
  const parentChain = params.includeHidden
    ? fullParentChain
    : fullParentChain.filter((entry) => !entry.isFiltered);
  return parentChain;
}

/** Builds process-aware incoming dependency rows for the selected span card. */
export function getTraceSpanIncomingDependencyEntries(params: {
  /** Exact selected span ref. */
  spanRef: SpanRef;
  /** Graph that owns the selected span. */
  traceGraph: Readonly<TraceGraph>;
  /** Whether hidden dependency rows should be included. */
  includeHidden: boolean;
  /** Maximum dependency rows to materialize. */
  limit?: number;
}): TraceSpanCardDependencyEntry[] {
  return getTraceSpanDirectionalDependencyEntryCollection({
    ...params,
    direction: 'incoming',
  }).entries;
}

/** Builds process-aware outgoing dependency rows for the selected span card. */
export function getTraceSpanOutgoingDependencyEntries(params: {
  /** Exact selected span ref. */
  spanRef: SpanRef;
  /** Graph that owns the selected span. */
  traceGraph: Readonly<TraceGraph>;
  /** Whether hidden dependency rows should be included. */
  includeHidden: boolean;
  /** Maximum dependency rows to materialize. */
  limit?: number;
}): TraceSpanCardDependencyEntry[] {
  return getTraceSpanDirectionalDependencyEntryCollection({
    ...params,
    direction: 'outgoing',
  }).entries;
}

/** Returns visible child dependencies reachable from the provided span ref. */
export function getTraceSpanChildDependencies(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
): TraceSpanCardChildDependency[] {
  const block = buildTraceSpanBySpanRef(traceGraph, spanRef);
  if (!block) {
    return [];
  }

  return getTraceSpanChildDependenciesFromTraceGraph(block, traceGraph).flatMap((entry) => {
    const childSpanRef = getSelectedCardSpanRef(traceGraph, entry.childBlock);
    if (childSpanRef == null) {
      return [];
    }

    const childSpan = buildTraceCardSpan({ traceGraph, spanRef: childSpanRef });
    return childSpan
      ? [
          {
            dependency: buildTraceCardDependency({
              dependency: entry.dependency,
              traceGraph,
            }),
            childSpanRef,
            childSpan,
          } satisfies TraceSpanCardChildDependency,
        ]
      : [];
  });
}

/** Returns recursive descendant rows reachable from the selected span card. */
export function getTraceSpanDescendants(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  options: TraceGraphDescendantOptions = {},
): TraceSpanCardDescendantResult {
  const block = buildTraceSpanBySpanRef(traceGraph, spanRef, {
    includeDependencySources: false,
  });
  if (!block) {
    return {
      entries: [],
      isTruncated: false,
      truncatedCount: 0,
      truncationCountIsExact: true,
      limit: options.limit ?? DEFAULT_TRACE_SPAN_CARD_DESCENDANT_LIMIT,
    };
  }

  const result = buildTraceSpanDescendants({
    block,
    traceGraph,
    includeHidden: options.includeHidden ?? false,
    keywords: options.keywords ?? PARENT_KEYWORD_SET,
    limit: options.limit ?? DEFAULT_TRACE_SPAN_CARD_DESCENDANT_LIMIT,
    computeExactTruncatedCount: options.computeExactTruncatedCount ?? true,
    maxTraversalNodes: options.maxTraversalNodes,
  });
  return {
    ...result,
    entries: result.entries.flatMap((entry) => {
      const processRef = traceGraph.getProcessRefBySpanRef(spanRef);
      const childSpanRef =
        entry.childBlock.spanRef ??
        (processRef == null
          ? null
          : traceGraph.getProcessScopedSpanRef(processRef, entry.childBlock.spanId));
      if (childSpanRef == null) {
        return [];
      }
      const childSpan = buildTraceCardSpan({
        traceGraph,
        spanRef: childSpanRef,
      });
      const { startSpanRef, endSpanRef } = resolveDependencySpanRefs(
        traceGraph,
        childSpanRef,
        entry.dependency,
      );
      const startSpan =
        startSpanRef != null ? buildTraceCardSpan({ traceGraph, spanRef: startSpanRef }) : null;
      const endSpan =
        endSpanRef != null ? buildTraceCardSpan({ traceGraph, spanRef: endSpanRef }) : null;
      if (!childSpan || !startSpan || !endSpan) {
        return [];
      }
      return [
        {
          dependency: entry.dependency,
          visibleDependencyRef: getVisibleCanonicalDependencyRef(traceGraph, entry.dependency),
          startSpan,
          endSpan,
          childSpanRef,
          childSpan,
          depth: entry.depth,
          parentSpanId: entry.parentSpanId,
        } satisfies TraceSpanCardDescendantEntry,
      ];
    }),
  };
}

/** Resolves one process ref from a rank number on the owning graph. */
function getProcessRefForRankNum(
  traceGraph: Readonly<TraceGraph>,
  rankNum: number,
): ProcessRef | null {
  const processId = getProcessIdByRankNum(traceGraph).get(rankNum) ?? null;
  if (!processId) {
    return null;
  }

  const processIndex = traceGraph.processes.findIndex((process) => process.processId === processId);
  return processIndex < 0 ? null : (traceGraph.getProcessRefs()[processIndex] ?? null);
}

/** Resolves exact source span refs for one dependency entry without relying on global block ids. */
function resolveDependencySpanRefs(
  traceGraph: Readonly<TraceGraph>,
  endSpanRef: SpanRef,
  dependency: Readonly<TraceDependency>,
): {
  /** Exact source span ref for the dependency start block. */
  startSpanRef: SpanRef | null;
  /** Exact source span ref for the dependency end block. */
  endSpanRef: SpanRef | null;
} {
  if (dependency.type === 'trace-same-process-dependency') {
    const processRef = traceGraph.getProcessRefBySpanRef(endSpanRef);
    if (processRef == null) {
      return {
        startSpanRef: dependency.startSpanRef ?? null,
        endSpanRef: dependency.endSpanRef ?? null,
      };
    }

    return {
      startSpanRef: traceGraph.getProcessScopedSpanRef(processRef, dependency.startSpanId),
      endSpanRef: traceGraph.getProcessScopedSpanRef(processRef, dependency.endSpanId),
    };
  }

  const startProcessRef = getProcessRefForRankNum(traceGraph, dependency.startRankNum);
  const endProcessRef = getProcessRefForRankNum(traceGraph, dependency.endRankNum);
  return {
    startSpanRef: startProcessRef
      ? traceGraph.getProcessScopedSpanRef(startProcessRef, dependency.startSpanId)
      : (dependency.startSpanRef ?? null),
    endSpanRef: endProcessRef
      ? traceGraph.getProcessScopedSpanRef(endProcessRef, dependency.endSpanId)
      : (dependency.endSpanRef ?? null),
  };
}

/** Returns visible cross-process endpoints paired with resolved dependencies for a span card. */
export function getTraceSpanEndpointsWithDependencies(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
): TraceSpanCardEndpointDependencyEntry[] {
  return getTraceSpanEndpointDependencyEntryCollection(
    traceGraph,
    spanRef,
    Number.POSITIVE_INFINITY,
  ).entries;
}

/** Returns bounded visible cross-process endpoints paired with resolved dependencies. */
export function getTraceSpanEndpointDependencyEntryCollection(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  limit = DEFAULT_TRACE_SPAN_CARD_DEPENDENCY_LIMIT,
): TraceSpanCardEndpointDependencyEntryCollection {
  const normalizedLimit = normalizeTraceSpanCardDependencyLimit(limit);
  const span = buildTraceCardSpan({ traceGraph, spanRef });
  if (!span) {
    return EMPTY_TRACE_SPAN_CARD_ENDPOINT_DEPENDENCY_ENTRY_COLLECTION;
  }

  return getTraceSpanEndpointDependencyEntryCollectionForSpan({
    traceGraph,
    spanRef,
    span,
    limit: normalizedLimit,
  });
}

/** Builds bounded endpoint rows from an already-resolved selected-card span. */
function getTraceSpanEndpointDependencyEntryCollectionForSpan(params: {
  /** Graph that owns the selected span. */
  traceGraph: Readonly<TraceGraph>;
  /** Exact selected span ref. */
  spanRef: SpanRef;
  /** Already-resolved selected-card span. */
  span: TraceCardSpan;
  /** Normalized maximum endpoint row count. */
  limit: number;
}): TraceSpanCardEndpointDependencyEntryCollection {
  const { traceGraph, spanRef, span, limit } = params;
  return getTraceSpanEndpointDependencyEntryCollectionFromDirectionalRefs(
    traceGraph,
    spanRef,
    span,
    limit,
    traceGraph.hasActiveSpanFilter() && traceGraph.isSpanVisible(spanRef),
  );
}

/** Builds selected-card dependency rows for one direction and visibility mode. */
function getTraceSpanDirectionalDependencyEntryCollection(params: {
  spanRef: SpanRef;
  traceGraph: Readonly<TraceGraph>;
  includeHidden: boolean;
  direction: 'incoming' | 'outgoing';
  limit?: number;
}): TraceSpanCardDependencyEntryCollection {
  const limit = normalizeTraceSpanCardDependencyLimit(
    params.limit ?? DEFAULT_TRACE_SPAN_CARD_DEPENDENCY_LIMIT,
  );
  const dependencyRefSlice = params.includeHidden
    ? params.traceGraph.getSpanDirectionalDependencyRefSlice(
        params.spanRef,
        params.direction,
        limit,
        { sortByWaitTime: true },
      )
    : params.traceGraph.getVisibleDirectionalDependencyRefSlice(
        params.spanRef,
        params.direction,
        limit,
        { sortByWaitTime: true },
      );
  const entries = dependencyRefSlice.dependencyRefs
    .flatMap((dependencyRef) =>
      getTraceSpanCardDependencySource({
        traceGraph: params.traceGraph,
        dependencyRef,
        includeHidden: params.includeHidden,
      }),
    )
    .flatMap((dependencySource) =>
      dependencySource
        ? buildTraceSpanCardDependencyEntryFromSource({
            traceGraph: params.traceGraph,
            selectedSpanRef: params.spanRef,
            direction: params.direction,
            dependencySource,
            sourceVisibility: params.includeHidden ? 'raw' : 'visible',
          })
        : [],
    )
    .filter((entry) => {
      const dependencySpan = getTraceSpanCardDependencyPeerSpan(entry, params.direction);
      return params.includeHidden || !dependencySpan.isFiltered;
    })
    .sort((left, right) => right.dependency.waitTimeMs - left.dependency.waitTimeMs);
  return {
    entries,
    totalCount: dependencyRefSlice.totalCount,
    truncated: dependencyRefSlice.truncated,
  };
}

/** Returns the peer span displayed in a directional dependency row. */
function getTraceSpanCardDependencyPeerSpan(
  entry: TraceSpanCardDependencyEntry,
  direction: 'incoming' | 'outgoing',
): TraceCardSpan {
  return direction === 'incoming' ? entry.startSpan : entry.endSpan;
}

/** Builds endpoint-card rows from only cross dependencies touching one selected span. */
function getTraceSpanEndpointDependencyEntryCollectionFromDirectionalRefs(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  span: TraceCardSpan,
  limit: number,
  visibleOnly: boolean,
): TraceSpanCardEndpointDependencyEntryCollection {
  const dependencyRefs = visibleOnly
    ? Array.from(
        new Set(
          (['incoming', 'outgoing'] as const)
            .flatMap(
              (direction) =>
                traceGraph.getVisibleDirectionalDependencyRefSlice(
                  spanRef,
                  direction,
                  Number.POSITIVE_INFINITY,
                ).dependencyRefs,
            )
            .filter(isCrossProcessDependencyRef),
        ),
      )
    : [
        ...traceGraph.getSpanDirectionalCrossProcessDependencyRefSlice(spanRef, 'incoming', limit)
          .dependencyRefs,
        ...traceGraph.getSpanDirectionalCrossProcessDependencyRefSlice(spanRef, 'outgoing', limit)
          .dependencyRefs,
      ];
  const dependencyEntries = dependencyRefs
    .flatMap((dependencyRef) =>
      traceGraph.materializeCrossProcessDependency(dependencyRef, {
        source: visibleOnly ? 'visible' : 'raw',
      }),
    )
    .filter((dependency): dependency is TraceCrossProcessDependency => dependency != null);
  const endpointDependenciesByKey = new Map<string, TraceCrossProcessDependency>();

  for (const dependency of dependencyEntries) {
    endpointDependenciesByKey.set(
      createEndpointDependencyLookupKey(dependency, spanRef),
      dependency,
    );
  }

  const endpoints = visibleOnly
    ? buildTraceSpanCardVisibleCrossProcessEndpoints({
        span,
        spanRef,
        dependencies: dependencyEntries,
      })
    : span.crossProcessDependencyEndpoints;
  const entries = endpoints.slice(0, limit).map((endpoint) => {
    const dependency =
      endpointDependenciesByKey.get(createEndpointLookupKey(endpoint)) ??
      endpointDependenciesByKey.get(createReverseEndpointLookupKey(endpoint)) ??
      null;
    const targetSpanRef =
      dependency == null
        ? null
        : dependency.startSpanRef === spanRef
          ? (dependency.endSpanRef ?? null)
          : dependency.endSpanRef === spanRef
            ? (dependency.startSpanRef ?? null)
            : null;
    const targetSpan =
      targetSpanRef != null ? buildTraceCardSpan({ traceGraph, spanRef: targetSpanRef }) : null;
    return {
      endpoint,
      dependency,
      visibleDependencyRef: dependency
        ? getVisibleCanonicalDependencyRef(traceGraph, dependency)
        : null,
      targetSpan,
    } satisfies TraceSpanCardEndpointDependencyEntry;
  });
  return {
    entries,
    totalCount: endpoints.length,
    truncated: endpoints.length > entries.length,
  };
}

/** Adds stitched visible cross-process endpoints without hiding canonical unresolved endpoints. */
function buildTraceSpanCardVisibleCrossProcessEndpoints(params: {
  /** Canonical selected-card span whose ingestion endpoints remain available. */
  readonly span: TraceCardSpan;
  /** Exact visible selected span receiving stitched cross-process edges. */
  readonly spanRef: SpanRef;
  /** Visible materialized cross-process edges incident to the selected span. */
  readonly dependencies: readonly TraceCrossProcessDependency[];
}): readonly TraceCrossProcessEndpoint[] {
  if (params.dependencies.length === 0) {
    return params.span.crossProcessDependencyEndpoints;
  }

  const endpoints = [...params.span.crossProcessDependencyEndpoints];
  const endpointKeys = new Set(endpoints.map(createEndpointLookupKey));
  for (const dependency of params.dependencies) {
    const selectedIsStart = dependency.startSpanRef === params.spanRef;
    const selectedIsEnd = dependency.endSpanRef === params.spanRef;
    if (!selectedIsStart && !selectedIsEnd) {
      continue;
    }
    const endpoint = {
      type: 'cross-process-dependency-endpoint',
      endpointId: dependency.endpointId,
      spanId: params.span.spanId,
      spanRef: params.spanRef,
      startRankNum: selectedIsStart ? dependency.startRankNum : dependency.endRankNum,
      endRankNum: selectedIsStart ? dependency.endRankNum : dependency.startRankNum,
      waitTimeMs: dependency.waitTimeMs,
      waiting: dependency.waiting,
      waitNotFinished: dependency.waitNotFinished,
      ...(dependency.userData ? { userData: dependency.userData } : {}),
    } satisfies TraceCrossProcessEndpoint;
    const endpointKey = createEndpointLookupKey(endpoint);
    if (!endpointKeys.has(endpointKey)) {
      endpointKeys.add(endpointKey);
      endpoints.push(endpoint);
    }
  }
  return endpoints;
}

/** Resolves visible dependency rows while preserving original endpoints in raw inspector mode. */
function getTraceSpanCardDependencySource(params: {
  /** Graph owning canonical and stitched dependency references. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Canonical or stitched dependency ref requested by the current card section. */
  readonly dependencyRef: TraceDependencyRef;
  /** Whether the section deliberately exposes hidden canonical source endpoints. */
  readonly includeHidden: boolean;
}): TraceDependencySource | null {
  const dependencySource = params.traceGraph.getDependencySource(params.dependencyRef);
  if (!dependencySource || !params.includeHidden) {
    return dependencySource;
  }

  const startSpanRef = params.traceGraph.getDependencySourceStartSpan(params.dependencyRef);
  const endSpanRef = params.traceGraph.getDependencySourceEndSpan(params.dependencyRef);
  if (dependencySource.type === 'trace-cross-process-dependency') {
    return {
      ...dependencySource,
      startSpanRef,
      endSpanRef,
    };
  }

  const startSpanId = startSpanRef == null ? null : params.traceGraph.getSpanId(startSpanRef);
  const endSpanId = endSpanRef == null ? null : params.traceGraph.getSpanId(endSpanRef);
  return startSpanId == null || endSpanId == null
    ? null
    : {
        ...dependencySource,
        startSpanRef: startSpanRef ?? undefined,
        endSpanRef: endSpanRef ?? undefined,
        startSpanId,
        endSpanId,
      };
}

/** Normalizes finite dependency caps while preserving explicit unbounded card callers. */
function normalizeTraceSpanCardDependencyLimit(limit: number): number {
  return Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : Number.POSITIVE_INFINITY;
}

function buildTraceSpanCardDependencyEntryFromSource(params: {
  traceGraph: Readonly<TraceGraph>;
  selectedSpanRef: SpanRef;
  direction: 'incoming' | 'outgoing';
  dependencySource: TraceDependencySource;
  /** Whether card metadata should expose canonical or rewritten visible endpoints. */
  sourceVisibility: 'raw' | 'visible';
}): TraceSpanCardDependencyEntry[] {
  const dependency = materializeDependencyFromSource(
    params.traceGraph,
    params.dependencySource,
    params.sourceVisibility,
  );
  if (!dependency) {
    return [];
  }
  const startSpanRef = params.dependencySource.startSpanRef ?? null;
  const endSpanRef = params.dependencySource.endSpanRef ?? null;
  if (
    startSpanRef == null ||
    endSpanRef == null ||
    (params.direction === 'incoming' && endSpanRef !== params.selectedSpanRef) ||
    (params.direction === 'outgoing' && startSpanRef !== params.selectedSpanRef)
  ) {
    return [];
  }
  const startSpan = buildTraceCardSpan({
    traceGraph: params.traceGraph,
    spanRef: startSpanRef,
  });
  const endSpan = buildTraceCardSpan({
    traceGraph: params.traceGraph,
    spanRef: endSpanRef,
  });
  if (!startSpan || !endSpan) {
    return [];
  }

  return [
    {
      dependency,
      dependencyRef: getSourceDependencyRef(
        params.dependencySource.dependencyRef == null
          ? null
          : params.traceGraph.getDependencySourceRefByRef(params.dependencySource.dependencyRef),
      ),
      visibleDependencyRef: getVisibleCanonicalDependencyRef(params.traceGraph, dependency),
      startSpanRef,
      endSpanRef,
      startSpan,
      endSpan,
    } satisfies TraceSpanCardDependencyEntry,
  ];
}

/** Materializes one card dependency only after a card row needs descriptive fields. */
function materializeDependencyFromSource(
  traceGraph: Readonly<TraceGraph>,
  dependencySource: TraceDependencySource,
  sourceVisibility: 'raw' | 'visible',
): TraceDependency | null {
  return dependencySource.type === 'trace-same-process-dependency'
    ? buildSameProcessDependencyFromSource(dependencySource)
    : traceGraph.materializeCrossProcessDependency(dependencySource.dependencyRef, {
        source: sourceVisibility,
      });
}

/** Converts a ref-native same-process dependency source into the card's dependency edge shape. */
function buildSameProcessDependencyFromSource(
  dependencySource: TraceSameProcessDependencySource,
): TraceSameProcessDependency {
  return {
    type: 'trace-same-process-dependency',
    dependencyRef: getSameProcessDependencyRef(dependencySource.dependencyRef) ?? undefined,
    dependencyId: dependencySource.dependencyId,
    startSpanId: dependencySource.startSpanId,
    endSpanId: dependencySource.endSpanId,
    startSpanRef: dependencySource.startSpanRef,
    endSpanRef: dependencySource.endSpanRef,
    waitMode: dependencySource.waitMode,
    bidirectional: dependencySource.bidirectional,
    waitTimeMs: dependencySource.waitTimeMs,
    keywords: new Set(dependencySource.keywords),
    userData: dependencySource.userData,
  } satisfies TraceSameProcessDependency;
}

/** Returns a dependency ref compatible with same-process dependency objects. */
function getSameProcessDependencyRef(
  dependencyRef: TraceDependencyRef | null | undefined,
): TraceSameProcessDependency['dependencyRef'] | null {
  return dependencyRef != null && isSameProcessDependencyRef(dependencyRef) ? dependencyRef : null;
}

/** Returns one canonical dependency ref from a ref-native dependency source. */
function getSourceDependencyRef(
  dependencyRef: TraceDependencyRef | null | undefined,
): DependencyRef | null {
  return dependencyRef != null &&
    (isSameProcessDependencyRef(dependencyRef) || isCrossProcessDependencyRef(dependencyRef))
    ? (dependencyRef as DependencyRef)
    : null;
}

/** Returns one canonical dependency ref when its edge survives the active filtered view. */
function getVisibleCanonicalDependencyRef(
  traceGraph: Readonly<TraceGraph>,
  dependency: Readonly<TraceDependency>,
): TraceDependencyRef | null {
  const dependencyRef = dependency.dependencyRef;
  return dependencyRef != null &&
    (isSameProcessDependencyRef(dependencyRef) || isCrossProcessDependencyRef(dependencyRef)) &&
    traceGraph.isDependencyVisible(dependencyRef)
    ? dependencyRef
    : null;
}

function createEndpointLookupKey(endpoint: TraceCrossProcessEndpoint): string {
  return `${endpoint.endpointId}:${endpoint.startRankNum}:${endpoint.endRankNum}`;
}

function createReverseEndpointLookupKey(endpoint: TraceCrossProcessEndpoint): string {
  return `${endpoint.endpointId}:${endpoint.endRankNum}:${endpoint.startRankNum}`;
}

function createEndpointDependencyLookupKey(
  dependency: TraceCrossProcessDependency,
  spanRef: SpanRef,
): string {
  return dependency.startSpanRef === spanRef
    ? `${dependency.endpointId}:${dependency.startRankNum}:${dependency.endRankNum}`
    : `${dependency.endpointId}:${dependency.endRankNum}:${dependency.startRankNum}`;
}

/** Returns selected-card data for one exact span ref, deferring inactive dependency groups. */
export function getTraceSpanCardModel(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
): TraceSpanCardModel | null {
  const span = buildTraceCardSpan({ traceGraph, spanRef });
  if (!span) {
    return null;
  }

  const ownerRefs = traceGraph.getSpanOwnerRefs(spanRef);
  const stream =
    ownerRefs?.threadRef == null ? null : traceGraph.getThreadSourceByRef(ownerRefs.threadRef);
  const streamLabel = stream?.name?.trim() || span.threadId;
  const processName =
    (ownerRefs?.processRef == null
      ? null
      : traceGraph.getProcessSourceByRef(ownerRefs.processRef)?.name?.trim()) ||
    span.processName?.trim() ||
    'unknown';
  const hasActiveSpanFilter = traceGraph.hasActiveSpanFilter();
  let incomingDependencies:
    | {
        /** Full incoming rows including filtered peers. */
        readonly full: TraceSpanCardDependencyEntryCollection;
        /** Visible incoming rows for the current filtered graph. */
        readonly visible: TraceSpanCardDependencyEntryCollection;
      }
    | undefined;
  let outgoingDependencies:
    | {
        /** Full outgoing rows including filtered peers. */
        readonly full: TraceSpanCardDependencyEntryCollection;
        /** Visible outgoing rows for the current filtered graph. */
        readonly visible: TraceSpanCardDependencyEntryCollection;
      }
    | undefined;
  let endpointsWithDependencies: TraceSpanCardEndpointDependencyEntryCollection | undefined;
  let parentChains:
    | {
        /** Full parent-chain rows including filtered parents. */
        readonly full: TraceSpanCardParentChainEntry[];
        /** Visible parent-chain rows for the current filtered graph. */
        readonly visible: TraceSpanCardParentChainEntry[];
      }
    | undefined;

  /** Resolves incoming dependency card rows only after a visible tab first reads them. */
  const getIncomingDependencies = () => {
    incomingDependencies ??= (() => {
      const full = getTraceSpanDirectionalDependencyEntryCollection({
        spanRef,
        traceGraph,
        includeHidden: true,
        direction: 'incoming',
      });
      return {
        full,
        visible: hasActiveSpanFilter
          ? getTraceSpanDirectionalDependencyEntryCollection({
              spanRef,
              traceGraph,
              includeHidden: false,
              direction: 'incoming',
            })
          : full,
      };
    })();
    return incomingDependencies;
  };
  /** Resolves outgoing dependency card rows only after a visible tab first reads them. */
  const getOutgoingDependencies = () => {
    outgoingDependencies ??= (() => {
      const full = getTraceSpanDirectionalDependencyEntryCollection({
        spanRef,
        traceGraph,
        includeHidden: true,
        direction: 'outgoing',
      });
      return {
        full,
        visible: hasActiveSpanFilter
          ? getTraceSpanDirectionalDependencyEntryCollection({
              spanRef,
              traceGraph,
              includeHidden: false,
              direction: 'outgoing',
            })
          : full,
      };
    })();
    return outgoingDependencies;
  };
  /** Resolves cross-rank endpoint rows only after a visible tab first reads them. */
  const getEndpointsWithDependencies = () => {
    endpointsWithDependencies ??= (() => {
      const result = getTraceSpanEndpointDependencyEntryCollectionForSpan({
        traceGraph,
        spanRef,
        span,
        limit: DEFAULT_TRACE_SPAN_CARD_DEPENDENCY_LIMIT,
      });
      result.entries.sort((left, right) => -(left.endpoint.waitTimeMs - right.endpoint.waitTimeMs));
      return result;
    })();
    return endpointsWithDependencies;
  };
  /** Resolves parent-chain rows only after a visible tab first reads them. */
  const getParentChains = () => {
    parentChains ??= (() => {
      const full = getTraceSpanParentChainEntries({
        spanRef,
        traceGraph,
        includeHidden: true,
      });
      return {
        full,
        visible: hasActiveSpanFilter ? full.filter((entry) => !entry.isFiltered) : full,
      };
    })();
    return parentChains;
  };

  return {
    span,
    traceMinTimeMs: traceGraph.getTimeBounds().minTimeMs,
    processName,
    streamLabel,
    get visibleIncomingDependencyEntries() {
      return getIncomingDependencies().visible.entries;
    },
    get visibleIncomingDependencyEntryCount() {
      return getIncomingDependencies().visible.totalCount;
    },
    get visibleIncomingDependencyEntriesTruncated() {
      return getIncomingDependencies().visible.truncated;
    },
    get fullIncomingDependencyEntries() {
      return getIncomingDependencies().full.entries;
    },
    get fullIncomingDependencyEntryCount() {
      return getIncomingDependencies().full.totalCount;
    },
    get fullIncomingDependencyEntriesTruncated() {
      return getIncomingDependencies().full.truncated;
    },
    get visibleOutgoingDependencyEntries() {
      return getOutgoingDependencies().visible.entries;
    },
    get visibleOutgoingDependencyEntryCount() {
      return getOutgoingDependencies().visible.totalCount;
    },
    get visibleOutgoingDependencyEntriesTruncated() {
      return getOutgoingDependencies().visible.truncated;
    },
    get fullOutgoingDependencyEntries() {
      return getOutgoingDependencies().full.entries;
    },
    get fullOutgoingDependencyEntryCount() {
      return getOutgoingDependencies().full.totalCount;
    },
    get fullOutgoingDependencyEntriesTruncated() {
      return getOutgoingDependencies().full.truncated;
    },
    get fullParentChain() {
      return getParentChains().full;
    },
    get visibleParentChain() {
      return getParentChains().visible;
    },
    get endpointsWithDeps() {
      return getEndpointsWithDependencies().entries;
    },
    get endpointDependencyEntryCount() {
      return getEndpointsWithDependencies().totalCount;
    },
    get endpointsWithDepsTruncated() {
      return getEndpointsWithDependencies().truncated;
    },
  };
}

/**
 * Walks process-aware parent dependencies from an exact span ref.
 */
function buildParentDependencyChainBySpanRef(params: {
  /** Graph whose Arrow-backed accessors resolve parent spans. */
  traceGraph: Readonly<TraceGraph>;
  /** Exact span ref of the starting span. */
  spanRef: SpanRef;
  /** Whether hidden parents should resolve to their visible ancestors. */
  useVisibleParents: boolean;
}): TraceSpanCardParentChainEntry[] {
  const { traceGraph, spanRef, useVisibleParents } = params;
  if (!isValidSourceSpanRef(traceGraph, spanRef)) {
    return [];
  }

  const chain: TraceSpanCardParentChainEntry[] = [];
  const visited = new Set<SpanRef>([spanRef]);
  const queue = getDirectParentSpanRefs(traceGraph, spanRef).map((parentSpanRef) => ({
    chainIndex: 1,
    spanRef: parentSpanRef,
  }));
  const queued = new Set(queue.map((entry) => entry.spanRef));
  let queueIndex = 0;

  while (queueIndex < queue.length) {
    const parentEntry = queue[queueIndex++];
    if (!parentEntry) {
      continue;
    }
    const resolvedParentSpanRef =
      useVisibleParents && traceGraph.spanIsFiltered(parentEntry.spanRef)
        ? traceGraph.getTraceSpanFilteredParentRef(parentEntry.spanRef)
        : parentEntry.spanRef;
    if (resolvedParentSpanRef == null || visited.has(resolvedParentSpanRef)) {
      continue;
    }

    const parentSpan = buildTraceCardSpan({
      traceGraph,
      spanRef: resolvedParentSpanRef,
    });
    if (!parentSpan) {
      continue;
    }

    chain.push({
      spanRef: resolvedParentSpanRef,
      span: parentSpan,
      chainIndex: parentEntry.chainIndex,
      isFiltered: parentSpan.isFiltered,
    });
    visited.add(resolvedParentSpanRef);
    for (const nextParentSpanRef of getDirectParentSpanRefs(traceGraph, resolvedParentSpanRef)) {
      if (queued.has(nextParentSpanRef)) {
        continue;
      }
      queued.add(nextParentSpanRef);
      queue.push({
        chainIndex: parentEntry.chainIndex + 1,
        spanRef: nextParentSpanRef,
      });
    }
  }

  return chain;
}

/**
 * Walks one dependency-key parent chain through source dependencies and returns card-ready spans.
 */
function buildDependencyChainFromSourceAdapter(params: {
  /** Exact span ref of the starting span. */
  spanRef: SpanRef;
  /** Dependency keyword that identifies the parent chain edge to follow. */
  dependencyKey: string;
  /** Graph whose Arrow-backed accessors resolve dependency fields. */
  traceGraph: Readonly<TraceGraph>;
  /** Whether each parent hop must remain in the active visible dependency view. */
  visibleOnly?: boolean;
}): TraceCardSpan[] {
  const { spanRef, dependencyKey, traceGraph, visibleOnly = false } = params;
  const chain: TraceCardSpan[] = [];
  let currentRef: SpanRef | null = spanRef;
  const visited = new Set<SpanRef>([spanRef]);
  const normalizedKey = dependencyKey.toUpperCase();

  while (currentRef != null) {
    const parentDependencyRef: TraceDependencyRef | undefined = getDependencyChainIncomingRefs({
      traceGraph,
      spanRef: currentRef,
      visibleOnly,
    }).find(
      (dependencyRef) =>
        (visibleOnly
          ? traceGraph.getDependencyEndSpan(dependencyRef)
          : traceGraph.getDependencySourceEndSpan(dependencyRef)) === currentRef &&
        traceGraph.getDependencyHasKeyword(dependencyRef, normalizedKey),
    );
    if (parentDependencyRef == null) {
      break;
    }
    const parentRef: SpanRef | null = visibleOnly
      ? traceGraph.getDependencyStartSpan(parentDependencyRef)
      : traceGraph.getDependencySourceStartSpan(parentDependencyRef);
    const parentId = parentRef == null ? null : traceGraph.getSpanId(parentRef);
    if (parentRef == null || !parentId || visited.has(parentRef)) {
      break;
    }
    const parentSpan = buildTraceCardSpan({ traceGraph, spanRef: parentRef });
    if (!parentSpan) {
      break;
    }
    chain.push(parentSpan);
    visited.add(parentRef);
    currentRef = parentRef;
  }

  return chain;
}

/** Returns touched incoming dependency refs for one source or visible chain step. */
function getDependencyChainIncomingRefs(params: {
  /** Graph whose directional dependency refs should be read. */
  traceGraph: Readonly<TraceGraph>;
  /** Exact current span ref whose incoming edges should be inspected. */
  spanRef: SpanRef;
  /** Whether only visible dependency refs should participate in the chain. */
  visibleOnly: boolean;
}): readonly TraceDependencyRef[] {
  if (params.visibleOnly) {
    return params.traceGraph.getVisibleDirectionalDependencyRefSlice(
      params.spanRef,
      'incoming',
      Number.POSITIVE_INFINITY,
    ).dependencyRefs;
  }

  const directionalRefs = params.traceGraph.getSpanDirectionalDependencyRefs(
    params.spanRef,
    'incoming',
  );
  return [
    ...directionalRefs.sameProcessDependencyRefs,
    ...directionalRefs.crossProcessDependencyRefs,
  ];
}
