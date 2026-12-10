import type {
  TraceDependencyTraversalBranch,
  TraceDependencyTraversalDirection,
  TraceDependencyTraversalEdge,
  TraceDependencyTraversalProjection,
  TraceDependencyTraversalSpan,
  TraceDependencyTraversalTruncationReason,
} from './trace-dependency-traversal';
import type { ProcessRef, TraceDependencyRef } from './trace-id-encoder';

/** Stable schema version for structured dependency-summary results. */
export const TRACE_DEPENDENCY_SUMMARY_VERSION = 1;
/** Maximum named process or category groups retained in one summary. */
export const MAX_TRACE_DEPENDENCY_SUMMARY_GROUPS = 12;

/** Outcome of one bounded selected-span dependency summary. */
export type TraceDependencySummaryStatus = 'ready' | 'empty' | 'unavailable';

/** One direction-specific truncation inherited from the bounded dependency projection. */
export type TraceDependencySummaryTruncation = {
  /** Traversal direction that omitted graph data. */
  readonly direction: TraceDependencyTraversalDirection;
  /** Work limit or prerequisite that stopped traversal. */
  readonly reason: TraceDependencyTraversalTruncationReason;
};

/** The highest known wait dependency retained by a summary scope. */
export type TraceDependencySummaryLongestWait = {
  /** Direction of the dependency relative to the selected origin. */
  readonly direction: TraceDependencyTraversalDirection;
  /** Prepared dependency metadata from the bounded projection. */
  readonly dependency: TraceDependencyTraversalEdge;
  /** Related endpoint span in the dependency direction, when retained. */
  readonly relatedSpan: TraceDependencyTraversalSpan | null;
  /** Non-negative finite wait contribution. */
  readonly waitTimeMs: number;
};

/** Aggregate latency and cardinality metrics for one traversal direction. */
export type TraceDependencyDirectionSummary = {
  /** Direction represented by this aggregate. */
  readonly direction: TraceDependencyTraversalDirection;
  /** Unique retained edges directly touching the selected origin. */
  readonly directEdgeCount: number;
  /** Unique retained edges anywhere in the bounded directional neighborhood. */
  readonly neighborhoodEdgeCount: number;
  /** Raw adjacency candidates inspected by the bounded traversal. */
  readonly inspectedDependencyCount: number;
  /** Edges with a known finite wait value. */
  readonly knownWaitEdgeCount: number;
  /** Edges without a known finite wait value. */
  readonly unknownWaitEdgeCount: number;
  /** Sum of non-negative known waits on direct origin edges. */
  readonly directWaitTimeMs: number;
  /** Sum of non-negative known waits across the retained neighborhood. */
  readonly totalWaitTimeMs: number;
  /** Highest known wait in this direction, or null when every wait is unknown. */
  readonly longestWait: TraceDependencySummaryLongestWait | null;
};

/** One bounded process or category aggregation row. */
export type TraceDependencySummaryGroup = {
  /** Stable group identifier within its aggregation dimension. */
  readonly id: string;
  /** Human-readable group label. */
  readonly label: string;
  /** Number of unique retained edges assigned to the group. */
  readonly edgeCount: number;
  /** Number of group edges with a known finite wait. */
  readonly knownWaitEdgeCount: number;
  /** Sum of non-negative known waits assigned to the group. */
  readonly totalWaitTimeMs: number;
  /** Highest known group wait, or null when every wait is unknown. */
  readonly longestWaitTimeMs: number | null;
  /** Whether this row combines groups omitted by the named-group limit. */
  readonly aggregatedOther: boolean;
};

/** Immutable bounded dependency and latency summary for one selected origin. */
export type TraceDependencySummary = {
  /** Stable structured-result schema version. */
  readonly version: typeof TRACE_DEPENDENCY_SUMMARY_VERSION;
  /** Summary outcome. */
  readonly status: TraceDependencySummaryStatus;
  /** Selected origin span, or null when no visible origin exists. */
  readonly origin: TraceDependencyTraversalSpan | null;
  /** Upstream fan-in and wait metrics. */
  readonly upstream: TraceDependencyDirectionSummary;
  /** Downstream fan-out and wait metrics. */
  readonly downstream: TraceDependencyDirectionSummary;
  /** Unique retained dependencies across both bounded directions. */
  readonly neighborhoodEdgeCount: number;
  /** Sum of non-negative known waits across unique retained dependencies. */
  readonly totalWaitTimeMs: number;
  /** Edge-attributed direct incoming wait; overlapping waits may make this exceed wall time. */
  readonly blockedTimeMs: number;
  /** Highest known wait across the unique bounded neighborhood. */
  readonly longestWait: TraceDependencySummaryLongestWait | null;
  /** Bounded aggregation by the related endpoint's owning process. */
  readonly processGroups: readonly TraceDependencySummaryGroup[];
  /** Bounded aggregation by parent status or the first dependency keyword. */
  readonly categoryGroups: readonly TraceDependencySummaryGroup[];
  /** Whether the traversal proved that no reachable graph data was omitted. */
  readonly isComplete: boolean;
  /** Direction-specific limits or prerequisites that prevented completeness. */
  readonly truncations: readonly TraceDependencySummaryTruncation[];
};

/** Inputs for one summary over an already bounded dependency projection. */
export type TraceDependencySummaryOptions = {
  /** Bounded origin-relative dependency projection. */
  readonly projection: TraceDependencyTraversalProjection;
};

/** Builds fan-in/out, wait, and bounded group summaries without accessing the trace graph. */
export function buildTraceDependencySummary(
  options: TraceDependencySummaryOptions,
): TraceDependencySummary {
  const { projection } = options;
  const truncations = buildSummaryTruncations(projection);
  const emptyUpstream = buildDirectionSummary(projection.upstream, projection.origin);
  const emptyDownstream = buildDirectionSummary(projection.downstream, projection.origin);
  if (projection.origin == null) {
    return createNonReadySummary(projection, 'empty', truncations, emptyUpstream, emptyDownstream);
  }
  if (!projection.adjacencyAvailable) {
    return createNonReadySummary(
      projection,
      'unavailable',
      truncations,
      emptyUpstream,
      emptyDownstream,
    );
  }

  const upstream = buildDirectionSummary(projection.upstream, projection.origin);
  const downstream = buildDirectionSummary(projection.downstream, projection.origin);
  const uniqueEdges = buildUniqueSummaryEdges(projection);
  const knownEdges = uniqueEdges.filter((entry) => entry.waitTimeMs != null);
  return {
    version: TRACE_DEPENDENCY_SUMMARY_VERSION,
    status: 'ready',
    origin: projection.origin,
    upstream,
    downstream,
    neighborhoodEdgeCount: uniqueEdges.length,
    totalWaitTimeMs: sumWaits(knownEdges),
    blockedTimeMs: upstream.directWaitTimeMs,
    longestWait: findLongestWait(uniqueEdges),
    processGroups: buildSummaryGroups(uniqueEdges, getProcessGroupIdentity),
    categoryGroups: buildSummaryGroups(uniqueEdges, getCategoryGroupIdentity),
    isComplete: truncations.length === 0,
    truncations,
  };
}

type SummaryEdge = {
  /** Direction in which this edge was first retained. */
  readonly direction: TraceDependencyTraversalDirection;
  /** Prepared dependency row. */
  readonly dependency: TraceDependencyTraversalEdge;
  /** Direction-relative endpoint span, when retained. */
  readonly relatedSpan: TraceDependencyTraversalSpan | null;
  /** Normalized non-negative wait, or null when unavailable. */
  readonly waitTimeMs: number | null;
};

type GroupIdentity = {
  /** Stable group key. */
  readonly id: string;
  /** Human-readable group label. */
  readonly label: string;
};

type MutableSummaryGroup = {
  id: string;
  label: string;
  edgeCount: number;
  knownWaitEdgeCount: number;
  totalWaitTimeMs: number;
  longestWaitTimeMs: number | null;
};

/** Builds one direction aggregate from unique retained branch edges. */
function buildDirectionSummary(
  branch: TraceDependencyTraversalBranch,
  origin: TraceDependencyTraversalSpan | null,
): TraceDependencyDirectionSummary {
  const spanByRef = buildProjectionSpanMap(origin, branch.spans);
  const seenDependencyRefs = new Set<TraceDependencyRef>();
  const edges: SummaryEdge[] = [];
  for (const dependency of branch.dependencies) {
    if (seenDependencyRefs.has(dependency.dependencyRef)) {
      continue;
    }
    seenDependencyRefs.add(dependency.dependencyRef);
    edges.push(buildSummaryEdge(branch.direction, dependency, spanByRef));
  }
  const directEdges =
    origin == null ? [] : edges.filter((entry) => dependencyTouchesOrigin(entry, origin.spanRef));
  return {
    direction: branch.direction,
    directEdgeCount: directEdges.length,
    neighborhoodEdgeCount: edges.length,
    inspectedDependencyCount: branch.inspectedDependencyCount,
    knownWaitEdgeCount: edges.filter((entry) => entry.waitTimeMs != null).length,
    unknownWaitEdgeCount: edges.filter((entry) => entry.waitTimeMs == null).length,
    directWaitTimeMs: sumWaits(directEdges),
    totalWaitTimeMs: sumWaits(edges),
    longestWait: findLongestWait(edges),
  };
}

/** Builds unique combined summary edges in stable upstream-then-downstream order. */
function buildUniqueSummaryEdges(projection: TraceDependencyTraversalProjection): SummaryEdge[] {
  const spanByRef = buildProjectionSpanMap(projection.origin, [
    ...projection.upstream.spans,
    ...projection.downstream.spans,
  ]);
  const seenDependencyRefs = new Set<TraceDependencyRef>();
  const result: SummaryEdge[] = [];
  for (const branch of [projection.upstream, projection.downstream]) {
    for (const dependency of branch.dependencies) {
      if (seenDependencyRefs.has(dependency.dependencyRef)) {
        continue;
      }
      seenDependencyRefs.add(dependency.dependencyRef);
      result.push(buildSummaryEdge(branch.direction, dependency, spanByRef));
    }
  }
  return result;
}

/** Creates a normalized analysis edge with its direction-relative endpoint. */
function buildSummaryEdge(
  direction: TraceDependencyTraversalDirection,
  dependency: TraceDependencyTraversalEdge,
  spanByRef: ReadonlyMap<TraceDependencyTraversalSpan['spanRef'], TraceDependencyTraversalSpan>,
): SummaryEdge {
  const relatedSpanRef = direction === 'upstream' ? dependency.startSpanRef : dependency.endSpanRef;
  return {
    direction,
    dependency,
    relatedSpan: spanByRef.get(relatedSpanRef) ?? null,
    waitTimeMs: dependency.waitTimeMs == null ? null : Math.max(0, dependency.waitTimeMs),
  };
}

/** Builds a ref lookup over the bounded origin and related spans. */
function buildProjectionSpanMap(
  origin: TraceDependencyTraversalSpan | null,
  spans: readonly TraceDependencyTraversalSpan[],
): ReadonlyMap<TraceDependencyTraversalSpan['spanRef'], TraceDependencyTraversalSpan> {
  const result = new Map<TraceDependencyTraversalSpan['spanRef'], TraceDependencyTraversalSpan>();
  if (origin) {
    result.set(origin.spanRef, origin);
  }
  for (const span of spans) {
    result.set(span.spanRef, span);
  }
  return result;
}

/** Returns whether one direction-relative edge directly touches the selected origin. */
function dependencyTouchesOrigin(
  entry: SummaryEdge,
  originSpanRef: TraceDependencyTraversalSpan['spanRef'],
): boolean {
  return entry.direction === 'upstream'
    ? entry.dependency.endSpanRef === originSpanRef
    : entry.dependency.startSpanRef === originSpanRef;
}

/** Finds the stable first highest known wait edge. */
function findLongestWait(edges: readonly SummaryEdge[]): TraceDependencySummaryLongestWait | null {
  let longest: SummaryEdge | null = null;
  for (const entry of edges) {
    if (entry.waitTimeMs == null) {
      continue;
    }
    if (longest?.waitTimeMs == null || entry.waitTimeMs > longest.waitTimeMs) {
      longest = entry;
    }
  }
  return longest?.waitTimeMs == null
    ? null
    : {
        direction: longest.direction,
        dependency: longest.dependency,
        relatedSpan: longest.relatedSpan,
        waitTimeMs: longest.waitTimeMs,
      };
}

/** Sums known non-negative waits. */
function sumWaits(edges: readonly SummaryEdge[]): number {
  let total = 0;
  for (const entry of edges) {
    total = addFiniteWaitTimes(total, entry.waitTimeMs ?? 0);
  }
  return total;
}

/** Builds bounded named groups and one aggregate remainder when necessary. */
function buildSummaryGroups(
  edges: readonly SummaryEdge[],
  getIdentity: (edge: SummaryEdge) => GroupIdentity,
): TraceDependencySummaryGroup[] {
  const groups = new Map<string, MutableSummaryGroup>();
  for (const edge of edges) {
    const identity = getIdentity(edge);
    const group = groups.get(identity.id) ?? {
      ...identity,
      edgeCount: 0,
      knownWaitEdgeCount: 0,
      totalWaitTimeMs: 0,
      longestWaitTimeMs: null,
    };
    group.edgeCount += 1;
    if (edge.waitTimeMs != null) {
      group.knownWaitEdgeCount += 1;
      group.totalWaitTimeMs = addFiniteWaitTimes(group.totalWaitTimeMs, edge.waitTimeMs);
      group.longestWaitTimeMs = Math.max(group.longestWaitTimeMs ?? 0, edge.waitTimeMs);
    }
    groups.set(identity.id, group);
  }
  const ordered = [...groups.values()].sort(compareSummaryGroups);
  const named = ordered.slice(0, MAX_TRACE_DEPENDENCY_SUMMARY_GROUPS);
  const omitted = ordered.slice(MAX_TRACE_DEPENDENCY_SUMMARY_GROUPS);
  const result = named.map((group) => freezeSummaryGroup(group, false));
  if (omitted.length > 0) {
    result.push(
      freezeSummaryGroup(
        omitted.reduce<MutableSummaryGroup>(
          (combined, group) => ({
            ...combined,
            edgeCount: combined.edgeCount + group.edgeCount,
            knownWaitEdgeCount: combined.knownWaitEdgeCount + group.knownWaitEdgeCount,
            totalWaitTimeMs: addFiniteWaitTimes(combined.totalWaitTimeMs, group.totalWaitTimeMs),
            longestWaitTimeMs:
              group.longestWaitTimeMs == null
                ? combined.longestWaitTimeMs
                : Math.max(combined.longestWaitTimeMs ?? 0, group.longestWaitTimeMs),
          }),
          {
            id: 'other',
            label: `Other (${omitted.length})`,
            edgeCount: 0,
            knownWaitEdgeCount: 0,
            totalWaitTimeMs: 0,
            longestWaitTimeMs: null,
          },
        ),
        true,
      ),
    );
  }
  return result;
}

/** Adds non-negative finite waits while keeping the public aggregate JSON-safe. */
function addFiniteWaitTimes(left: number, right: number): number {
  return left > Number.MAX_VALUE - right ? Number.MAX_VALUE : left + right;
}

/** Orders groups by impact and then stable label. */
function compareSummaryGroups(left: MutableSummaryGroup, right: MutableSummaryGroup): number {
  return (
    right.edgeCount - left.edgeCount ||
    right.totalWaitTimeMs - left.totalWaitTimeMs ||
    left.label.localeCompare(right.label) ||
    left.id.localeCompare(right.id)
  );
}

/** Projects a mutable accumulator into the public immutable group contract. */
function freezeSummaryGroup(
  group: MutableSummaryGroup,
  aggregatedOther: boolean,
): TraceDependencySummaryGroup {
  return { ...group, aggregatedOther };
}

/** Groups one edge by its direction-relative endpoint process. */
function getProcessGroupIdentity(edge: SummaryEdge): GroupIdentity {
  const processRef: ProcessRef | null = edge.relatedSpan?.processRef ?? null;
  return {
    id: processRef == null ? 'process:unknown' : `process:${String(processRef)}`,
    label: edge.relatedSpan?.processName ?? 'Unknown process',
  };
}

/** Groups one edge by parent status or its first bounded keyword. */
function getCategoryGroupIdentity(edge: SummaryEdge): GroupIdentity {
  if (edge.dependency.isParent) {
    return { id: 'category:parent', label: 'Parent' };
  }
  const keyword = edge.dependency.keywords[0]?.trim();
  if (keyword) {
    return { id: `category:${keyword.toLowerCase()}`, label: keyword };
  }
  return { id: 'category:unlabeled', label: 'Unlabeled' };
}

/** Collects inherited truncation evidence in stable direction order. */
function buildSummaryTruncations(
  projection: TraceDependencyTraversalProjection,
): TraceDependencySummaryTruncation[] {
  return [
    ...projection.upstream.truncationReasons.map((reason) => ({
      direction: 'upstream' as const,
      reason,
    })),
    ...projection.downstream.truncationReasons.map((reason) => ({
      direction: 'downstream' as const,
      reason,
    })),
  ];
}

/** Creates an empty or unavailable summary with explicit inherited evidence. */
function createNonReadySummary(
  projection: TraceDependencyTraversalProjection,
  status: Exclude<TraceDependencySummaryStatus, 'ready'>,
  truncations: readonly TraceDependencySummaryTruncation[],
  upstream: TraceDependencyDirectionSummary,
  downstream: TraceDependencyDirectionSummary,
): TraceDependencySummary {
  return {
    version: TRACE_DEPENDENCY_SUMMARY_VERSION,
    status,
    origin: projection.origin,
    upstream,
    downstream,
    neighborhoodEdgeCount: 0,
    totalWaitTimeMs: 0,
    blockedTimeMs: 0,
    longestWait: null,
    processGroups: [],
    categoryGroups: [],
    isComplete: truncations.length === 0,
    truncations,
  };
}
