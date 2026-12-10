import type { TraceGraph } from './trace-graph';
import type { ProcessRef, TraceDependencyRef } from './trace-id-encoder';
import type { SpanRef, TraceDependencyId, TraceSpanId, TraceThreadId } from './trace-types';

/** Default maximum dependency depth retained in each traversal direction. */
export const DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_DEPTH = 4;
/** Default maximum related spans retained in each traversal direction. */
export const DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_SPANS = 64;
/** Default maximum dependency entries inspected in each traversal direction. */
export const DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_DEPENDENCIES = 128;
/** Hard maximum dependency depth accepted by the public traversal projection. */
export const MAX_TRACE_DEPENDENCY_TRAVERSAL_DEPTH = 16;
/** Hard maximum related spans retained in each traversal direction. */
export const MAX_TRACE_DEPENDENCY_TRAVERSAL_SPANS = 256;
/** Hard maximum dependency entries inspected in each traversal direction. */
export const MAX_TRACE_DEPENDENCY_TRAVERSAL_DEPENDENCIES = 512;

/** One causal direction relative to the selected origin span. */
export type TraceDependencyTraversalDirection = 'upstream' | 'downstream';

/** Explicit normalized work and output limits applied independently to each direction. */
export type TraceDependencyTraversalLimits = {
  /** Maximum number of dependency hops from the origin. */
  readonly maxDepth: number;
  /** Maximum number of related spans, excluding the origin. */
  readonly maxSpans: number;
  /** Maximum number of dependency entries inspected; retained edges cannot exceed this count. */
  readonly maxDependencies: number;
};

/** Reason one traversal branch stopped before exhausting the reachable graph. */
export type TraceDependencyTraversalTruncationReason =
  'adjacency-unavailable' | 'depth' | 'spans' | 'dependencies';

/** Prepared span row consumed by traversal viewers without graph access. */
export type TraceDependencyTraversalSpan = {
  /** Exact graph-global runtime span ref. */
  readonly spanRef: SpanRef;
  /** Stable external span id when available. */
  readonly spanId: TraceSpanId | null;
  /** Human-readable span name. */
  readonly name: string;
  /** Human-readable owning process name. */
  readonly processName: string | null;
  /** Exact graph-runtime owning process ref. */
  readonly processRef: ProcessRef | null;
  /** Stable owning thread id. */
  readonly threadId: TraceThreadId | null;
  /** One-based dependency distance from the origin, or zero for the origin. */
  readonly depth: number;
  /** Span that exposed this row during breadth-first traversal, or null for the origin. */
  readonly viaSpanRef: SpanRef | null;
  /** Dependency used to discover this row, or null for the origin. */
  readonly viaDependencyRef: TraceDependencyRef | null;
  /** Finite primary start time in milliseconds when available. */
  readonly startTimeMs: number | null;
  /** Finite primary end time in milliseconds when available. */
  readonly endTimeMs: number | null;
  /** Finite primary duration in milliseconds when available. */
  readonly durationMs: number | null;
};

/** Prepared dependency edge retained by one traversal branch. */
export type TraceDependencyTraversalEdge = {
  /** Exact canonical or projected runtime dependency ref. */
  readonly dependencyRef: TraceDependencyRef;
  /** Stable source dependency id when available. */
  readonly dependencyId: TraceDependencyId | null;
  /** Exact visible source span ref. */
  readonly startSpanRef: SpanRef;
  /** Exact visible destination span ref. */
  readonly endSpanRef: SpanRef;
  /** Finite wait duration in milliseconds when available. */
  readonly waitTimeMs: number | null;
  /** Whether the source marks the dependency as bidirectional. */
  readonly bidirectional: boolean;
  /** Whether the dependency is classified as a parent relation. */
  readonly isParent: boolean;
  /** Bounded semantic dependency labels. */
  readonly keywords: readonly string[];
  /** Whether additional dependency labels were omitted. */
  readonly keywordsTruncated: boolean;
  /** Whether this edge reached a span already visited in the same direction. */
  readonly repeatedTarget: boolean;
};

/** One bounded cycle-safe branch prepared in breadth-first order. */
export type TraceDependencyTraversalBranch = {
  /** Causal direction represented by this branch. */
  readonly direction: TraceDependencyTraversalDirection;
  /** Unique related spans in breadth-first discovery order. */
  readonly spans: readonly TraceDependencyTraversalSpan[];
  /** Visible dependencies retained under the edge budget. */
  readonly dependencies: readonly TraceDependencyTraversalEdge[];
  /** Number of adjacency entries inspected, including entries rejected by filters. */
  readonly inspectedDependencyCount: number;
  /** Number of edges that reached an already visited span. */
  readonly repeatedSpanCount: number;
  /** Whether reachable graph data was omitted. */
  readonly isTruncated: boolean;
  /** Explicit limits or prerequisites that caused omission. */
  readonly truncationReasons: readonly TraceDependencyTraversalTruncationReason[];
};

/** Immutable two-direction traversal prepared for one selected origin span. */
export type TraceDependencyTraversalProjection = {
  /** Prepared origin span, or null when the requested ref is not currently visible. */
  readonly origin: TraceDependencyTraversalSpan | null;
  /** Whether the loaded dataset owns sparse dependency adjacency for bounded work. */
  readonly adjacencyAvailable: boolean;
  /** Normalized limits applied independently to both directions. */
  readonly limits: TraceDependencyTraversalLimits;
  /** Dependencies that can reach the origin. */
  readonly upstream: TraceDependencyTraversalBranch;
  /** Dependencies reachable from the origin. */
  readonly downstream: TraceDependencyTraversalBranch;
};

/** Inputs for one bounded two-direction dependency traversal. */
export type TraceDependencyTraversalProjectionOptions = {
  /** Current immutable visible graph. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Exact visible origin span, or null before a selection exists. */
  readonly originSpanRef: SpanRef | null;
  /** Maximum dependency hops retained in each direction. */
  readonly maxDepth?: number;
  /** Maximum related spans retained in each direction. */
  readonly maxSpans?: number;
  /** Maximum dependency entries inspected in each direction. */
  readonly maxDependencies?: number;
  /** Optional case-insensitive dependency labels accepted by the traversal. */
  readonly dependencyKeywords?: readonly string[];
};

/**
 * Builds an immutable, deterministic, cycle-safe dependency projection under explicit work limits.
 */
export function buildTraceDependencyTraversalProjection(
  options: TraceDependencyTraversalProjectionOptions,
): TraceDependencyTraversalProjection {
  const limits = normalizeTraversalLimits(options);
  const origin =
    options.originSpanRef != null && options.traceGraph.isSpanVisible(options.originSpanRef)
      ? buildTraversalSpan(options.traceGraph, options.originSpanRef, 0, null, null)
      : null;
  const adjacencyAvailable =
    options.traceGraph.traceDataset.outgoingDependencyAdjacency !== undefined;
  const dependencyKeywords = normalizeDependencyKeywords(options.dependencyKeywords);

  return {
    origin,
    adjacencyAvailable,
    limits,
    upstream: buildTraversalBranch({
      traceGraph: options.traceGraph,
      originSpanRef: origin?.spanRef ?? null,
      direction: 'upstream',
      limits,
      dependencyKeywords,
      adjacencyAvailable,
    }),
    downstream: buildTraversalBranch({
      traceGraph: options.traceGraph,
      originSpanRef: origin?.spanRef ?? null,
      direction: 'downstream',
      limits,
      dependencyKeywords,
      adjacencyAvailable,
    }),
  };
}

const MAX_DEPENDENCY_KEYWORDS = 8;
const MAX_LABEL_LENGTH = 160;

type TraversalQueueEntry = {
  readonly spanRef: SpanRef;
  readonly depth: number;
};

/** Builds one directional branch under the normalized traversal limits. */
function buildTraversalBranch(params: {
  traceGraph: Readonly<TraceGraph>;
  originSpanRef: SpanRef | null;
  direction: TraceDependencyTraversalDirection;
  limits: TraceDependencyTraversalLimits;
  dependencyKeywords: ReadonlySet<string>;
  adjacencyAvailable: boolean;
}): TraceDependencyTraversalBranch {
  const truncationReasons = new Set<TraceDependencyTraversalTruncationReason>();
  if (!params.adjacencyAvailable) {
    truncationReasons.add('adjacency-unavailable');
  }
  if (params.originSpanRef == null || !params.adjacencyAvailable) {
    return createTraversalBranch(params.direction, [], [], 0, 0, truncationReasons);
  }

  const spans: TraceDependencyTraversalSpan[] = [];
  const dependencies: TraceDependencyTraversalEdge[] = [];
  const visitedSpanRefs = new Set<SpanRef>([params.originSpanRef]);
  const queue: TraversalQueueEntry[] = [{ spanRef: params.originSpanRef, depth: 0 }];
  let queueIndex = 0;
  let repeatedSpanCount = 0;
  let inspectedDependencyCount = 0;
  let stopTraversal = false;

  while (queueIndex < queue.length && !stopTraversal) {
    const current = queue[queueIndex++]!;
    if (current.depth >= params.limits.maxDepth) {
      for (const candidate of iterateDirectionalDependencyCandidates(params, current.spanRef)) {
        if (inspectedDependencyCount >= params.limits.maxDependencies) {
          truncationReasons.add('dependencies');
          stopTraversal = true;
          break;
        }
        inspectedDependencyCount += 1;
        if (!candidate.visible) {
          continue;
        }
        const dependencyRef = candidate.dependencyRef;
        if (
          dependencyMatchesKeywords(params.traceGraph, dependencyRef, params.dependencyKeywords) &&
          resolveTraversalEndpoints(
            params.traceGraph,
            dependencyRef,
            current.spanRef,
            params.direction,
          )
        ) {
          truncationReasons.add('depth');
          break;
        }
      }
      continue;
    }

    for (const candidate of iterateDirectionalDependencyCandidates(params, current.spanRef)) {
      if (inspectedDependencyCount >= params.limits.maxDependencies) {
        truncationReasons.add('dependencies');
        stopTraversal = true;
        break;
      }
      inspectedDependencyCount += 1;
      if (!candidate.visible) {
        continue;
      }
      const dependencyRef = candidate.dependencyRef;
      if (!dependencyMatchesKeywords(params.traceGraph, dependencyRef, params.dependencyKeywords)) {
        continue;
      }
      const endpoints = resolveTraversalEndpoints(
        params.traceGraph,
        dependencyRef,
        current.spanRef,
        params.direction,
      );
      if (!endpoints) {
        continue;
      }
      const repeatedTarget = visitedSpanRefs.has(endpoints.nextSpanRef);
      if (!repeatedTarget && spans.length >= params.limits.maxSpans) {
        truncationReasons.add('spans');
        stopTraversal = true;
        break;
      }
      dependencies.push(
        buildTraversalEdge(params.traceGraph, dependencyRef, endpoints, repeatedTarget),
      );
      if (repeatedTarget) {
        repeatedSpanCount += 1;
        continue;
      }

      visitedSpanRefs.add(endpoints.nextSpanRef);
      const depth = current.depth + 1;
      spans.push(
        buildTraversalSpan(
          params.traceGraph,
          endpoints.nextSpanRef,
          depth,
          current.spanRef,
          dependencyRef,
        ),
      );
      queue.push({ spanRef: endpoints.nextSpanRef, depth });
    }
  }

  return createTraversalBranch(
    params.direction,
    spans,
    dependencies,
    repeatedSpanCount,
    inspectedDependencyCount,
    truncationReasons,
  );
}

/** Materializes one immutable branch result from bounded traversal accumulators. */
function createTraversalBranch(
  direction: TraceDependencyTraversalDirection,
  spans: readonly TraceDependencyTraversalSpan[],
  dependencies: readonly TraceDependencyTraversalEdge[],
  repeatedSpanCount: number,
  inspectedDependencyCount: number,
  truncationReasons: ReadonlySet<TraceDependencyTraversalTruncationReason>,
): TraceDependencyTraversalBranch {
  return {
    direction,
    spans,
    dependencies,
    inspectedDependencyCount,
    repeatedSpanCount,
    isTruncated: truncationReasons.size > 0,
    truncationReasons: [...truncationReasons],
  };
}

/** Lazily reads raw dependency candidates for one span in the requested causal direction. */
function* iterateDirectionalDependencyCandidates(
  params: Pick<Parameters<typeof buildTraversalBranch>[0], 'traceGraph' | 'direction'>,
  spanRef: SpanRef,
): ReturnType<TraceGraph['iterateSpanDirectionalDependencyRefCandidates']> {
  yield* params.traceGraph.iterateSpanDirectionalDependencyRefCandidates(
    spanRef,
    params.direction === 'upstream' ? 'incoming' : 'outgoing',
  );
}

/** Resolves a visible directional dependency into traversal endpoints. */
function resolveTraversalEndpoints(
  traceGraph: Readonly<TraceGraph>,
  dependencyRef: TraceDependencyRef,
  currentSpanRef: SpanRef,
  direction: TraceDependencyTraversalDirection,
): {
  readonly startSpanRef: SpanRef;
  readonly endSpanRef: SpanRef;
  readonly nextSpanRef: SpanRef;
} | null {
  const startSpanRef = traceGraph.getDependencyStartSpan(dependencyRef);
  const endSpanRef = traceGraph.getDependencyEndSpan(dependencyRef);
  if (startSpanRef == null || endSpanRef == null) {
    return null;
  }
  if (direction === 'upstream' && endSpanRef === currentSpanRef) {
    return { startSpanRef, endSpanRef, nextSpanRef: startSpanRef };
  }
  if (direction === 'downstream' && startSpanRef === currentSpanRef) {
    return { startSpanRef, endSpanRef, nextSpanRef: endSpanRef };
  }
  return null;
}

/** Prepares one bounded span row for graph-free UI consumption. */
function buildTraversalSpan(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
  depth: number,
  viaSpanRef: SpanRef | null,
  viaDependencyRef: TraceDependencyRef | null,
): TraceDependencyTraversalSpan {
  return {
    spanRef,
    spanId: traceGraph.getSpanId(spanRef),
    name: boundLabel(traceGraph.getSpanName(spanRef) ?? 'Unnamed span'),
    processName: boundNullableLabel(traceGraph.getSpanRankName(spanRef)),
    processRef: traceGraph.getProcessRefBySpanRef(spanRef),
    threadId: traceGraph.getSpanStreamId(spanRef),
    depth,
    viaSpanRef,
    viaDependencyRef,
    startTimeMs: finiteOrNull(traceGraph.getSpanStartTimeMs(spanRef)),
    endTimeMs: finiteOrNull(traceGraph.getSpanEndTimeMs(spanRef)),
    durationMs: finiteOrNull(traceGraph.getSpanDurationMs(spanRef)),
  };
}

/** Prepares one bounded dependency edge for graph-free UI consumption. */
function buildTraversalEdge(
  traceGraph: Readonly<TraceGraph>,
  dependencyRef: TraceDependencyRef,
  endpoints: { readonly startSpanRef: SpanRef; readonly endSpanRef: SpanRef },
  repeatedTarget: boolean,
): TraceDependencyTraversalEdge {
  const allKeywords = [...(traceGraph.getDependencyKeywords(dependencyRef) ?? [])];
  return {
    dependencyRef,
    dependencyId: traceGraph.getDependencyId(dependencyRef),
    startSpanRef: endpoints.startSpanRef,
    endSpanRef: endpoints.endSpanRef,
    waitTimeMs: finiteOrNull(traceGraph.getDependencyWaitTimeMs(dependencyRef)),
    bidirectional: traceGraph.getDependencyBidirectional(dependencyRef) ?? false,
    isParent: traceGraph.getDependencyIsParent(dependencyRef),
    keywords: allKeywords.slice(0, MAX_DEPENDENCY_KEYWORDS).map(boundLabel),
    keywordsTruncated: allKeywords.length > MAX_DEPENDENCY_KEYWORDS,
    repeatedTarget,
  };
}

/** Returns whether one dependency contains any accepted normalized keyword. */
function dependencyMatchesKeywords(
  traceGraph: Readonly<TraceGraph>,
  dependencyRef: TraceDependencyRef,
  acceptedKeywords: ReadonlySet<string>,
): boolean {
  if (acceptedKeywords.size === 0) {
    return true;
  }
  if (acceptedKeywords.has('PARENT') && traceGraph.getDependencyIsParent(dependencyRef)) {
    return true;
  }
  for (const keyword of traceGraph.getDependencyKeywords(dependencyRef) ?? []) {
    if (acceptedKeywords.has(keyword.toUpperCase())) {
      return true;
    }
  }
  return false;
}

/** Normalizes and bounds optional dependency keyword inputs. */
function normalizeDependencyKeywords(keywords: readonly string[] | undefined): ReadonlySet<string> {
  return new Set(
    (keywords ?? [])
      .map((keyword) => keyword.trim().toUpperCase())
      .filter((keyword) => keyword.length > 0)
      .slice(0, MAX_DEPENDENCY_KEYWORDS),
  );
}

/** Normalizes configurable traversal limits against positive hard caps. */
function normalizeTraversalLimits(
  options: TraceDependencyTraversalProjectionOptions,
): TraceDependencyTraversalLimits {
  return {
    maxDepth: normalizePositiveInteger(
      options.maxDepth,
      DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_DEPTH,
      MAX_TRACE_DEPENDENCY_TRAVERSAL_DEPTH,
    ),
    maxSpans: normalizePositiveInteger(
      options.maxSpans,
      DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_SPANS,
      MAX_TRACE_DEPENDENCY_TRAVERSAL_SPANS,
    ),
    maxDependencies: normalizePositiveInteger(
      options.maxDependencies,
      DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_DEPENDENCIES,
      MAX_TRACE_DEPENDENCY_TRAVERSAL_DEPENDENCIES,
    ),
  };
}

/** Normalizes one optional positive integer with a fallback and hard maximum. */
function normalizePositiveInteger(
  value: number | undefined,
  fallback: number,
  maximum: number,
): number {
  return value == null || !Number.isFinite(value)
    ? fallback
    : Math.min(maximum, Math.max(1, Math.floor(value)));
}

/** Returns a finite number or null for unsafe numeric inputs. */
function finiteOrNull(value: number | null): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

/** Bounds a nullable human-readable label. */
function boundNullableLabel(value: string | null): string | null {
  return value == null ? null : boundLabel(value);
}

/** Bounds a human-readable label for safe compact display. */
function boundLabel(value: string): string {
  return value.length <= MAX_LABEL_LENGTH ? value : `${value.slice(0, MAX_LABEL_LENGTH - 1)}…`;
}
