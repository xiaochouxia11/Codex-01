import { buildTraceCriticalPathAnalysis } from '../trace-graph/trace-critical-path-analysis';
import { buildTraceDependencySummary } from '../trace-graph/trace-dependency-summary';

import type {
  TraceCriticalPathAnalysisStatus,
  TraceCriticalPathDependency,
  TraceCriticalPathSpan,
  TraceCriticalPathTruncation,
} from '../trace-graph/trace-critical-path-analysis';
import type {
  TraceDependencyDirectionSummary,
  TraceDependencySummaryGroup,
  TraceDependencySummaryLongestWait,
  TraceDependencySummaryStatus,
  TraceDependencySummaryTruncation,
} from '../trace-graph/trace-dependency-summary';
import type {
  TraceDependencyTraversalBranch,
  TraceDependencyTraversalEdge,
  TraceDependencyTraversalLimits,
  TraceDependencyTraversalProjection,
  TraceDependencyTraversalSpan,
  TraceDependencyTraversalTruncationReason,
} from '../trace-graph/trace-dependency-traversal';
import type { SpanRef, TraceSpanId } from '../trace-graph/trace-types';
import type {
  EmbeddedTraceContext,
  EmbeddedTraceControllerFailure,
} from './embedded-trace-controller';

/** Default maximum dependency hops inspected by one embedded causal query. */
export const DEFAULT_EMBEDDED_TRACE_CAUSAL_MAX_DEPTH = 4;
/** Default maximum related spans retained in each causal direction. */
export const DEFAULT_EMBEDDED_TRACE_CAUSAL_MAX_SPANS = 16;
/** Default maximum dependency candidates inspected in each causal direction. */
export const DEFAULT_EMBEDDED_TRACE_CAUSAL_MAX_DEPENDENCIES = 32;
/** Hard maximum dependency hops accepted by the embedded causal boundary. */
export const MAX_EMBEDDED_TRACE_CAUSAL_DEPTH = 8;
/** Hard maximum related spans retained in each embedded causal direction. */
export const MAX_EMBEDDED_TRACE_CAUSAL_SPANS = 24;
/** Hard maximum dependencies retained in each embedded causal direction. */
export const MAX_EMBEDDED_TRACE_CAUSAL_DEPENDENCIES = 32;
/** Maximum dependency keywords accepted by one embedded causal query. */
export const MAX_EMBEDDED_TRACE_CAUSAL_KEYWORDS = 8;
/** Maximum characters accepted in one embedded causal keyword. */
export const MAX_EMBEDDED_TRACE_CAUSAL_KEYWORD_LENGTH = 80;

/** Direction requested from the bounded dependency-path query. */
export type EmbeddedTraceCausalDirection = 'upstream' | 'downstream' | 'both';

/** Shared strict options for one bounded embedded causal query. */
export type EmbeddedTraceCausalQueryOptions = {
  /** Stable span id to inspect, or the current primary selection when omitted. */
  readonly spanId?: TraceSpanId;
  /** Opaque selector returned for an ambiguous span id. */
  readonly spanSelector?: string;
  /** Maximum dependency hops inspected in each direction. */
  readonly maxDepth?: number;
  /** Maximum related spans retained in each direction. */
  readonly maxSpans?: number;
  /** Maximum dependency candidates inspected in each direction. */
  readonly maxDependencies?: number;
  /** Optional case-insensitive dependency labels accepted by the traversal. */
  readonly dependencyKeywords?: readonly string[];
};

/** Options for one bounded embedded dependency-path query. */
export type EmbeddedTraceDependencyPathsQueryOptions = EmbeddedTraceCausalQueryOptions & {
  /** Causal branches included in the result. */
  readonly direction?: EmbeddedTraceCausalDirection;
};

/** Model-safe span reference retained by embedded causal results. */
export type EmbeddedTraceCausalSpan = {
  /** Stable external span id when available. */
  readonly spanId: string | null;
  /** Opaque selector tied to the mounted graph, or null when no stable id exists. */
  readonly spanSelector: string | null;
  /** Human-readable bounded span name. */
  readonly name: string;
  /** Human-readable bounded process name. */
  readonly processName: string | null;
  /** Stable bounded owning thread id. */
  readonly threadId: string | null;
  /** One-based dependency distance from the origin, or zero for the origin. */
  readonly depth: number;
  /** Finite primary start time in milliseconds when available. */
  readonly startTimeMs: number | null;
  /** Finite primary end time in milliseconds when available. */
  readonly endTimeMs: number | null;
  /** Finite primary duration in milliseconds when available. */
  readonly durationMs: number | null;
};

/** Model-safe dependency reference retained by embedded causal results. */
export type EmbeddedTraceCausalDependency = {
  /** Stable bounded dependency id when available. */
  readonly dependencyId: string | null;
  /** Stable source span id when available. */
  readonly startSpanId: string | null;
  /** Stable destination span id when available. */
  readonly endSpanId: string | null;
  /** Finite wait duration in milliseconds when available. */
  readonly waitTimeMs: number | null;
  /** Whether the source marks the dependency as bidirectional. */
  readonly bidirectional: boolean;
  /** Whether the dependency is classified as a parent relation. */
  readonly isParent: boolean;
  /** Bounded semantic dependency labels. */
  readonly keywords: readonly string[];
  /** Whether additional source labels were omitted. */
  readonly keywordsTruncated: boolean;
  /** Whether this edge reached a span already visited in the same direction. */
  readonly repeatedTarget: boolean;
};

/** One model-safe bounded causal branch. */
export type EmbeddedTraceDependencyBranch = {
  /** Causal direction represented by this branch. */
  readonly direction: 'upstream' | 'downstream';
  /** Unique related span references in breadth-first discovery order. */
  readonly spans: readonly EmbeddedTraceCausalSpan[];
  /** Visible dependencies retained under the work bound. */
  readonly dependencies: readonly EmbeddedTraceCausalDependency[];
  /** Raw adjacency candidates inspected, including rejected candidates. */
  readonly inspectedDependencyCount: number;
  /** Number of edges that reached an already visited span. */
  readonly repeatedSpanCount: number;
  /** Whether reachable graph data was omitted. */
  readonly isTruncated: boolean;
  /** Explicit limits or prerequisites that caused omission. */
  readonly truncationReasons: readonly TraceDependencyTraversalTruncationReason[];
};

/** Bounded model-safe dependency paths for one exact or selected origin. */
export type EmbeddedTraceDependencyPaths = {
  /** Stable result schema version. */
  readonly version: 1;
  /** Query outcome. */
  readonly status: 'ready' | 'empty' | 'unavailable';
  /** Requested branch direction. */
  readonly direction: EmbeddedTraceCausalDirection;
  /** Selected origin span, or null when no visible origin exists. */
  readonly origin: EmbeddedTraceCausalSpan | null;
  /** Whether sparse dependency adjacency is available. */
  readonly adjacencyAvailable: boolean;
  /** Normalized work and output limits applied independently to each direction. */
  readonly limits: TraceDependencyTraversalLimits;
  /** Upstream branch when requested. */
  readonly upstream: EmbeddedTraceDependencyBranch | null;
  /** Downstream branch when requested. */
  readonly downstream: EmbeddedTraceDependencyBranch | null;
};

/** Successful embedded dependency-path query result. */
export type EmbeddedTraceDependencyPathsSuccess = {
  /** Indicates that the bounded query completed. */
  readonly ok: true;
  /** Model-safe dependency path projection. */
  readonly paths: EmbeddedTraceDependencyPaths;
  /** Latest bounded viewer state. */
  readonly context: EmbeddedTraceContext;
};

/** Result of one embedded dependency-path query. */
export type EmbeddedTraceDependencyPathsResult =
  EmbeddedTraceDependencyPathsSuccess | EmbeddedTraceControllerFailure;

/** The highest known model-safe wait dependency in one summary scope. */
export type EmbeddedTraceDependencySummaryLongestWait = {
  /** Direction of the dependency relative to the origin. */
  readonly direction: 'upstream' | 'downstream';
  /** Bounded dependency identity and semantics. */
  readonly dependency: EmbeddedTraceCausalDependency;
  /** Related endpoint span when retained. */
  readonly relatedSpan: EmbeddedTraceCausalSpan | null;
  /** Non-negative finite wait contribution. */
  readonly waitTimeMs: number;
};

/** Model-safe aggregate latency metrics for one causal direction. */
export type EmbeddedTraceDependencyDirectionSummary = {
  /** Direction represented by this aggregate. */
  readonly direction: 'upstream' | 'downstream';
  /** Unique retained edges directly touching the origin. */
  readonly directEdgeCount: number;
  /** Unique retained edges in the bounded directional neighborhood. */
  readonly neighborhoodEdgeCount: number;
  /** Raw adjacency candidates inspected by bounded traversal. */
  readonly inspectedDependencyCount: number;
  /** Edges with a known finite wait value. */
  readonly knownWaitEdgeCount: number;
  /** Edges without a known finite wait value. */
  readonly unknownWaitEdgeCount: number;
  /** Sum of known non-negative waits on direct origin edges. */
  readonly directWaitTimeMs: number;
  /** Sum of known non-negative waits in this bounded direction. */
  readonly totalWaitTimeMs: number;
  /** Highest known wait in this direction. */
  readonly longestWait: EmbeddedTraceDependencySummaryLongestWait | null;
};

/** Model-safe bounded process or category aggregation row. */
export type EmbeddedTraceDependencySummaryGroup = {
  /** Human-readable bounded group label. */
  readonly label: string;
  /** Number of unique retained edges assigned to the group. */
  readonly edgeCount: number;
  /** Group edges with a known finite wait. */
  readonly knownWaitEdgeCount: number;
  /** Sum of known non-negative waits assigned to the group. */
  readonly totalWaitTimeMs: number;
  /** Highest known group wait, or null when every wait is unknown. */
  readonly longestWaitTimeMs: number | null;
  /** Whether this row combines groups omitted by the named-group limit. */
  readonly aggregatedOther: boolean;
};

/** Model-safe dependency and latency summary for one selected origin. */
export type EmbeddedTraceDependencySummary = {
  /** Stable result schema version. */
  readonly version: 1;
  /** Summary outcome. */
  readonly status: TraceDependencySummaryStatus;
  /** Selected origin span, or null when no visible origin exists. */
  readonly origin: EmbeddedTraceCausalSpan | null;
  /** Upstream fan-in and wait metrics. */
  readonly upstream: EmbeddedTraceDependencyDirectionSummary;
  /** Downstream fan-out and wait metrics. */
  readonly downstream: EmbeddedTraceDependencyDirectionSummary;
  /** Highest known wait across the retained bounded neighborhood. */
  readonly longestWait: EmbeddedTraceDependencySummaryLongestWait | null;
  /** Unique retained dependencies across both bounded directions. */
  readonly neighborhoodEdgeCount: number;
  /** Sum of known non-negative waits across unique retained dependencies. */
  readonly totalWaitTimeMs: number;
  /** Edge-attributed direct incoming wait, which may overlap in wall time. */
  readonly blockedTimeMs: number;
  /** Bounded aggregation by related endpoint process. */
  readonly processGroups: readonly EmbeddedTraceDependencySummaryGroup[];
  /** Bounded aggregation by parent status or dependency keyword. */
  readonly categoryGroups: readonly EmbeddedTraceDependencySummaryGroup[];
  /** Whether bounded traversal proved that no reachable data was omitted. */
  readonly isComplete: boolean;
  /** Direction-specific limits or prerequisites that prevented completeness. */
  readonly truncations: readonly TraceDependencySummaryTruncation[];
};

/** Successful embedded dependency-summary query result. */
export type EmbeddedTraceDependencySummarySuccess = {
  /** Indicates that the bounded query completed. */
  readonly ok: true;
  /** Model-safe dependency and latency summary. */
  readonly summary: EmbeddedTraceDependencySummary;
  /** Latest bounded viewer state. */
  readonly context: EmbeddedTraceContext;
};

/** Result of one embedded dependency-summary query. */
export type EmbeddedTraceDependencySummaryResult =
  EmbeddedTraceDependencySummarySuccess | EmbeddedTraceControllerFailure;

/** One weighted model-safe span in a critical-path candidate. */
export type EmbeddedTraceCriticalPathSpan = {
  /** Bounded span identity and timing. */
  readonly span: EmbeddedTraceCausalSpan;
  /** Non-negative span contribution in milliseconds. */
  readonly weightMs: number;
  /** Cumulative candidate weight after this span. */
  readonly cumulativeWeightMs: number;
};

/** One weighted model-safe dependency in a critical-path candidate. */
export type EmbeddedTraceCriticalPathDependency = {
  /** Bounded dependency identity and semantics. */
  readonly dependency: EmbeddedTraceCausalDependency;
  /** Non-negative dependency contribution in milliseconds. */
  readonly weightMs: number;
};

/** Model-safe bounded critical-path candidate through one selected origin. */
export type EmbeddedTraceCriticalPath = {
  /** Stable result schema version. */
  readonly version: 1;
  /** Analysis outcome. */
  readonly status: TraceCriticalPathAnalysisStatus;
  /** Stable weighting-semantics identifier. */
  readonly semanticsId: string;
  /** Human-readable weighting-semantics label. */
  readonly semanticsLabel: string;
  /** Selected origin span, or null when no visible origin exists. */
  readonly origin: EmbeddedTraceCausalSpan | null;
  /** Ordered weighted spans in the bounded candidate. */
  readonly spans: readonly EmbeddedTraceCriticalPathSpan[];
  /** Ordered weighted dependencies between candidate spans. */
  readonly dependencies: readonly EmbeddedTraceCriticalPathDependency[];
  /** Sum of retained span contributions. */
  readonly spanWeightMs: number;
  /** Sum of retained dependency contributions. */
  readonly dependencyWeightMs: number;
  /** Total bounded candidate weight. */
  readonly totalWeightMs: number;
  /** Whether bounded traversal proved that no reachable data was omitted. */
  readonly isComplete: boolean;
  /** Direction-specific limits or prerequisites that prevented completeness. */
  readonly truncations: readonly TraceCriticalPathTruncation[];
  /** Bounded cyclic residue when analysis declines to claim a path. */
  readonly cycleSpans: readonly EmbeddedTraceCausalSpan[];
  /** Bounded safe error text for invalid weighting semantics. */
  readonly error: string | null;
};

/** Successful embedded critical-path query result. */
export type EmbeddedTraceCriticalPathSuccess = {
  /** Indicates that bounded analysis completed. */
  readonly ok: true;
  /** Model-safe critical-path candidate and completeness evidence. */
  readonly criticalPath: EmbeddedTraceCriticalPath;
  /** Latest bounded viewer state. */
  readonly context: EmbeddedTraceContext;
};

/** Result of one embedded critical-path query. */
export type EmbeddedTraceCriticalPathResult =
  EmbeddedTraceCriticalPathSuccess | EmbeddedTraceControllerFailure;

/** Returns a safe validation message for invalid causal query options. */
export function validateEmbeddedTraceCausalQueryOptions(
  options: EmbeddedTraceDependencyPathsQueryOptions,
): string | null {
  if (options.spanSelector != null && options.spanId == null) {
    return 'A span selector requires the stable span id that supplied it.';
  }
  if (
    options.direction != null &&
    !['upstream', 'downstream', 'both'].includes(options.direction)
  ) {
    return 'Dependency paths accept upstream, downstream, or both directions.';
  }
  for (const [label, value, maximum] of [
    ['maxDepth', options.maxDepth, MAX_EMBEDDED_TRACE_CAUSAL_DEPTH],
    ['maxSpans', options.maxSpans, MAX_EMBEDDED_TRACE_CAUSAL_SPANS],
    ['maxDependencies', options.maxDependencies, MAX_EMBEDDED_TRACE_CAUSAL_DEPENDENCIES],
  ] as const) {
    if (value != null && (!Number.isInteger(value) || value < 1 || value > maximum)) {
      return `${label} must be a positive integer no greater than ${maximum}.`;
    }
  }
  if (
    options.dependencyKeywords != null &&
    (!Array.isArray(options.dependencyKeywords) ||
      options.dependencyKeywords.length > MAX_EMBEDDED_TRACE_CAUSAL_KEYWORDS ||
      options.dependencyKeywords.some(
        (keyword) =>
          typeof keyword !== 'string' ||
          keyword.trim().length === 0 ||
          keyword.length > MAX_EMBEDDED_TRACE_CAUSAL_KEYWORD_LENGTH,
      ))
  ) {
    return `Dependency keywords require at most ${MAX_EMBEDDED_TRACE_CAUSAL_KEYWORDS} non-empty strings of ${MAX_EMBEDDED_TRACE_CAUSAL_KEYWORD_LENGTH} characters or fewer.`;
  }
  return null;
}

/** Builds normalized core traversal options within the embedded output budget. */
export function buildEmbeddedTraceCausalProjectionOptions(
  options: EmbeddedTraceCausalQueryOptions,
): Pick<
  EmbeddedTraceCausalQueryOptions,
  'maxDepth' | 'maxSpans' | 'maxDependencies' | 'dependencyKeywords'
> {
  return {
    maxDepth: options.maxDepth ?? DEFAULT_EMBEDDED_TRACE_CAUSAL_MAX_DEPTH,
    maxSpans: options.maxSpans ?? DEFAULT_EMBEDDED_TRACE_CAUSAL_MAX_SPANS,
    maxDependencies: options.maxDependencies ?? DEFAULT_EMBEDDED_TRACE_CAUSAL_MAX_DEPENDENCIES,
    dependencyKeywords: normalizeKeywords(options.dependencyKeywords),
  };
}

/** Projects bounded dependency paths without exposing graph-runtime refs. */
export function buildEmbeddedTraceDependencyPaths(
  projection: TraceDependencyTraversalProjection,
  direction: EmbeddedTraceCausalDirection,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceDependencyPaths {
  const spanByRef = buildProjectionSpanMap(projection);
  return {
    version: 1,
    status: getCausalStatus(projection),
    direction,
    origin: buildEmbeddedCausalSpan(projection.origin, getSpanSelector),
    adjacencyAvailable: projection.adjacencyAvailable,
    limits: projection.limits,
    upstream:
      direction === 'downstream'
        ? null
        : buildEmbeddedDependencyBranch(projection.upstream, spanByRef, getSpanSelector),
    downstream:
      direction === 'upstream'
        ? null
        : buildEmbeddedDependencyBranch(projection.downstream, spanByRef, getSpanSelector),
  };
}

/** Projects a dependency summary without exposing graph-runtime refs or process-ref group ids. */
export function buildEmbeddedTraceDependencySummary(
  projection: TraceDependencyTraversalProjection,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceDependencySummary {
  const summary = buildTraceDependencySummary({ projection });
  const spanByRef = buildProjectionSpanMap(projection);
  return {
    version: summary.version,
    status: summary.status,
    origin: buildEmbeddedCausalSpan(summary.origin, getSpanSelector),
    upstream: buildEmbeddedDirectionSummary(summary.upstream, spanByRef, getSpanSelector),
    downstream: buildEmbeddedDirectionSummary(summary.downstream, spanByRef, getSpanSelector),
    neighborhoodEdgeCount: summary.neighborhoodEdgeCount,
    totalWaitTimeMs: summary.totalWaitTimeMs,
    blockedTimeMs: summary.blockedTimeMs,
    longestWait: buildEmbeddedLongestWait(summary.longestWait, spanByRef, getSpanSelector),
    processGroups: summary.processGroups.map(buildEmbeddedSummaryGroup),
    categoryGroups: summary.categoryGroups.map(buildEmbeddedSummaryGroup),
    isComplete: summary.isComplete,
    truncations: summary.truncations,
  };
}

/** Projects a default duration-plus-wait critical-path candidate without runtime refs. */
export function buildEmbeddedTraceCriticalPath(
  projection: TraceDependencyTraversalProjection,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceCriticalPath {
  const analysis = buildTraceCriticalPathAnalysis({ projection });
  const spanByRef = buildProjectionSpanMap(projection);
  return {
    version: analysis.version,
    status: analysis.status,
    semanticsId: analysis.semanticsId,
    semanticsLabel: analysis.semanticsLabel,
    origin: buildEmbeddedCausalSpan(analysis.origin, getSpanSelector),
    spans: analysis.spans.map((entry) => buildEmbeddedCriticalPathSpan(entry, getSpanSelector)),
    dependencies: analysis.dependencies.map((entry) =>
      buildEmbeddedCriticalPathDependency(entry, spanByRef),
    ),
    spanWeightMs: analysis.spanWeightMs,
    dependencyWeightMs: analysis.dependencyWeightMs,
    totalWeightMs: analysis.totalWeightMs,
    isComplete: analysis.isComplete,
    truncations: analysis.truncations,
    cycleSpans: analysis.cycleSpanRefs
      .map((spanRef) => buildEmbeddedCausalSpan(spanByRef.get(spanRef) ?? null, getSpanSelector))
      .filter((span): span is EmbeddedTraceCausalSpan => span != null),
    error: analysis.error,
  };
}

const MAX_EMBEDDED_CAUSAL_TEXT_LENGTH = 160;
const MAX_EMBEDDED_CAUSAL_EDGE_KEYWORDS = 4;

function getCausalStatus(
  projection: TraceDependencyTraversalProjection,
): EmbeddedTraceDependencyPaths['status'] {
  if (projection.origin == null) {
    return 'empty';
  }
  return projection.adjacencyAvailable ? 'ready' : 'unavailable';
}

function normalizeKeywords(keywords: readonly string[] | undefined): readonly string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const keyword of keywords ?? []) {
    const value = keyword.trim().toUpperCase();
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    normalized.push(value);
  }
  return normalized;
}

function buildProjectionSpanMap(
  projection: TraceDependencyTraversalProjection,
): ReadonlyMap<SpanRef, TraceDependencyTraversalSpan> {
  const spans = new Map<SpanRef, TraceDependencyTraversalSpan>();
  if (projection.origin) {
    spans.set(projection.origin.spanRef, projection.origin);
  }
  for (const span of [...projection.upstream.spans, ...projection.downstream.spans]) {
    spans.set(span.spanRef, span);
  }
  return spans;
}

function buildEmbeddedCausalSpan(
  span: TraceDependencyTraversalSpan | null,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceCausalSpan | null {
  if (!span) {
    return null;
  }
  return {
    spanId: boundNullableText(span.spanId),
    spanSelector: span.spanId == null ? null : boundText(getSpanSelector(span.spanRef)),
    name: boundText(span.name),
    processName: boundNullableText(span.processName),
    threadId: boundNullableText(span.threadId),
    depth: span.depth,
    startTimeMs: finiteOrNull(span.startTimeMs),
    endTimeMs: finiteOrNull(span.endTimeMs),
    durationMs: finiteOrNull(span.durationMs),
  };
}

function buildEmbeddedDependencyBranch(
  branch: TraceDependencyTraversalBranch,
  spanByRef: ReadonlyMap<SpanRef, TraceDependencyTraversalSpan>,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceDependencyBranch {
  return {
    direction: branch.direction,
    spans: branch.spans.map((span) => buildEmbeddedCausalSpan(span, getSpanSelector)!),
    dependencies: branch.dependencies.map((dependency) =>
      buildEmbeddedCausalDependency(dependency, spanByRef),
    ),
    inspectedDependencyCount: branch.inspectedDependencyCount,
    repeatedSpanCount: branch.repeatedSpanCount,
    isTruncated: branch.isTruncated,
    truncationReasons: branch.truncationReasons,
  };
}

function buildEmbeddedCausalDependency(
  dependency: TraceDependencyTraversalEdge,
  spanByRef: ReadonlyMap<SpanRef, TraceDependencyTraversalSpan>,
): EmbeddedTraceCausalDependency {
  const keywords = dependency.keywords
    .slice(0, MAX_EMBEDDED_CAUSAL_EDGE_KEYWORDS)
    .map((keyword) => boundText(keyword, MAX_EMBEDDED_TRACE_CAUSAL_KEYWORD_LENGTH));
  return {
    dependencyId: boundNullableText(dependency.dependencyId),
    startSpanId: boundNullableText(spanByRef.get(dependency.startSpanRef)?.spanId ?? null),
    endSpanId: boundNullableText(spanByRef.get(dependency.endSpanRef)?.spanId ?? null),
    waitTimeMs: finiteOrNull(dependency.waitTimeMs),
    bidirectional: dependency.bidirectional,
    isParent: dependency.isParent,
    keywords,
    keywordsTruncated:
      dependency.keywordsTruncated ||
      dependency.keywords.length > MAX_EMBEDDED_CAUSAL_EDGE_KEYWORDS,
    repeatedTarget: dependency.repeatedTarget,
  };
}

function buildEmbeddedDirectionSummary(
  summary: TraceDependencyDirectionSummary,
  spanByRef: ReadonlyMap<SpanRef, TraceDependencyTraversalSpan>,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceDependencyDirectionSummary {
  return {
    direction: summary.direction,
    directEdgeCount: summary.directEdgeCount,
    neighborhoodEdgeCount: summary.neighborhoodEdgeCount,
    inspectedDependencyCount: summary.inspectedDependencyCount,
    knownWaitEdgeCount: summary.knownWaitEdgeCount,
    unknownWaitEdgeCount: summary.unknownWaitEdgeCount,
    directWaitTimeMs: summary.directWaitTimeMs,
    totalWaitTimeMs: summary.totalWaitTimeMs,
    longestWait: buildEmbeddedLongestWait(summary.longestWait, spanByRef, getSpanSelector),
  };
}

function buildEmbeddedLongestWait(
  longestWait: TraceDependencySummaryLongestWait | null,
  spanByRef: ReadonlyMap<SpanRef, TraceDependencyTraversalSpan>,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceDependencySummaryLongestWait | null {
  if (!longestWait) {
    return null;
  }
  return {
    direction: longestWait.direction,
    dependency: buildEmbeddedCausalDependency(longestWait.dependency, spanByRef),
    relatedSpan: buildEmbeddedCausalSpan(longestWait.relatedSpan, getSpanSelector),
    waitTimeMs: longestWait.waitTimeMs,
  };
}

function buildEmbeddedSummaryGroup(
  group: TraceDependencySummaryGroup,
): EmbeddedTraceDependencySummaryGroup {
  return {
    label: boundText(group.label),
    edgeCount: group.edgeCount,
    knownWaitEdgeCount: group.knownWaitEdgeCount,
    totalWaitTimeMs: group.totalWaitTimeMs,
    longestWaitTimeMs: group.longestWaitTimeMs,
    aggregatedOther: group.aggregatedOther,
  };
}

function buildEmbeddedCriticalPathSpan(
  entry: TraceCriticalPathSpan,
  getSpanSelector: (spanRef: SpanRef) => string,
): EmbeddedTraceCriticalPathSpan {
  return {
    span: buildEmbeddedCausalSpan(entry.span, getSpanSelector)!,
    weightMs: entry.weightMs,
    cumulativeWeightMs: entry.cumulativeWeightMs,
  };
}

function buildEmbeddedCriticalPathDependency(
  entry: TraceCriticalPathDependency,
  spanByRef: ReadonlyMap<SpanRef, TraceDependencyTraversalSpan>,
): EmbeddedTraceCriticalPathDependency {
  return {
    dependency: buildEmbeddedCausalDependency(entry.dependency, spanByRef),
    weightMs: entry.weightMs,
  };
}

function boundNullableText(value: unknown): string | null {
  return value == null ? null : boundText(value);
}

/** Bounds model-facing text by encoded UTF-8 bytes without splitting a code point. */
function boundText(value: unknown, maximumBytes = MAX_EMBEDDED_CAUSAL_TEXT_LENGTH): string {
  const text = String(value);
  let byteLength = 0;
  let end = 0;
  while (end < text.length) {
    const codePoint = text.codePointAt(end)!;
    const codePointBytes = getUtf8CodePointByteLength(codePoint);
    if (byteLength + codePointBytes > maximumBytes) {
      break;
    }
    byteLength += codePointBytes;
    end += codePoint > 0xffff ? 2 : 1;
  }
  return text.slice(0, end);
}

/** Returns the UTF-8 byte length of one Unicode code point. */
function getUtf8CodePointByteLength(codePoint: number): number {
  if (codePoint <= 0x7f) {
    return 1;
  }
  if (codePoint <= 0x7ff) {
    return 2;
  }
  return codePoint <= 0xffff ? 3 : 4;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return Number.isFinite(value) ? (value as number) : null;
}
