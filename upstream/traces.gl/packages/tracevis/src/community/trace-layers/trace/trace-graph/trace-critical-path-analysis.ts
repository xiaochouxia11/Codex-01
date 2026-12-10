import { isCrossProcessDependencyRef, isSameProcessDependencyRef } from './trace-id-encoder';

import type {
  TraceDependencyTraversalEdge,
  TraceDependencyTraversalProjection,
  TraceDependencyTraversalSpan,
  TraceDependencyTraversalTruncationReason,
} from './trace-dependency-traversal';
import type {
  CrossProcessDependencyRef,
  SameProcessDependencyRef,
  TraceDependencyRef,
} from './trace-id-encoder';
import type { SpanRef, TracePath } from './trace-types';

/** Stable schema version for structured critical-path analysis results. */
export const TRACE_CRITICAL_PATH_ANALYSIS_VERSION = 1;
/** Maximum finite weight accepted from adapter-defined semantics. */
export const MAX_TRACE_CRITICAL_PATH_WEIGHT_MS = 1_000_000_000_000;

/** Outcome of one bounded critical-path analysis. */
export type TraceCriticalPathAnalysisStatus =
  'ready' | 'empty' | 'unavailable' | 'cycle-detected' | 'invalid-semantics';

/** Adapter-defined eligibility and scoring semantics for a critical path. */
export type TraceCriticalPathSemantics = {
  /** Stable identifier included in structured analysis results. */
  readonly id: string;
  /** Human-readable semantics label for viewer surfaces. */
  readonly label: string;
  /** Returns whether one prepared dependency may participate in the path. */
  readonly includeDependency?: (
    dependency: TraceDependencyTraversalEdge,
    startSpan: TraceDependencyTraversalSpan,
    endSpan: TraceDependencyTraversalSpan,
  ) => boolean;
  /** Returns the non-negative finite contribution of one prepared span. */
  readonly getSpanWeightMs: (span: TraceDependencyTraversalSpan) => number;
  /** Returns the non-negative finite contribution of one prepared dependency. */
  readonly getDependencyWeightMs: (
    dependency: TraceDependencyTraversalEdge,
    startSpan: TraceDependencyTraversalSpan,
    endSpan: TraceDependencyTraversalSpan,
  ) => number;
};

/** One direction-specific truncation inherited from the bounded dependency projection. */
export type TraceCriticalPathTruncation = {
  /** Traversal direction that omitted graph data. */
  readonly direction: 'upstream' | 'downstream';
  /** Work limit or prerequisite that stopped traversal. */
  readonly reason: TraceDependencyTraversalTruncationReason;
};

/** One weighted span retained in the ordered critical-path candidate. */
export type TraceCriticalPathSpan = {
  /** Prepared span metadata from the bounded dependency projection. */
  readonly span: TraceDependencyTraversalSpan;
  /** Adapter-defined non-negative span contribution. */
  readonly weightMs: number;
  /** Cumulative candidate weight after this span. */
  readonly cumulativeWeightMs: number;
};

/** One weighted dependency retained in the ordered critical-path candidate. */
export type TraceCriticalPathDependency = {
  /** Prepared dependency metadata from the bounded dependency projection. */
  readonly dependency: TraceDependencyTraversalEdge;
  /** Adapter-defined non-negative dependency contribution. */
  readonly weightMs: number;
};

/** Immutable structured result for one bounded origin-relative critical-path analysis. */
export type TraceCriticalPathAnalysis = {
  /** Stable structured-result schema version. */
  readonly version: typeof TRACE_CRITICAL_PATH_ANALYSIS_VERSION;
  /** Analysis outcome. */
  readonly status: TraceCriticalPathAnalysisStatus;
  /** Stable adapter semantics identifier, bounded for display and serialization. */
  readonly semanticsId: string;
  /** Human-readable adapter semantics label, bounded for display. */
  readonly semanticsLabel: string;
  /** Selected origin span, or null when no visible origin exists. */
  readonly origin: TraceDependencyTraversalSpan | null;
  /** Ordered weighted spans in the critical-path candidate. */
  readonly spans: readonly TraceCriticalPathSpan[];
  /** Ordered weighted dependencies between candidate spans. */
  readonly dependencies: readonly TraceCriticalPathDependency[];
  /** Existing renderable path contract, or null when analysis cannot produce a path. */
  readonly path: TracePath | null;
  /** Sum of retained span contributions. */
  readonly spanWeightMs: number;
  /** Sum of retained dependency contributions. */
  readonly dependencyWeightMs: number;
  /** Total candidate weight. */
  readonly totalWeightMs: number;
  /** Whether the bounded projection proved that no reachable graph data was omitted. */
  readonly isComplete: boolean;
  /** Direction-specific projection limits or prerequisites that prevented completeness. */
  readonly truncations: readonly TraceCriticalPathTruncation[];
  /** Bounded span refs left in topological cyclic residue, in deterministic order. */
  readonly cycleSpanRefs: readonly SpanRef[];
  /** Bounded safe error text for invalid adapter semantics. */
  readonly error: string | null;
};

/** Inputs for one bounded critical-path computation over a prepared dependency projection. */
export type TraceCriticalPathAnalysisOptions = {
  /** Bounded origin-relative dependency projection. */
  readonly projection: TraceDependencyTraversalProjection;
  /** Optional adapter-defined edge eligibility and weighting semantics. */
  readonly semantics?: TraceCriticalPathSemantics;
};

/** Default generic semantics: every dependency, span duration, and dependency wait time. */
export const DEFAULT_TRACE_CRITICAL_PATH_SEMANTICS: TraceCriticalPathSemantics = {
  id: 'duration-plus-wait',
  label: 'Duration + wait',
  getSpanWeightMs: (span) => span.durationMs ?? 0,
  getDependencyWeightMs: (dependency) => dependency.waitTimeMs ?? 0,
};

/**
 * Computes the deterministic maximum-weight directed path through the selected origin.
 *
 * The supplied projection owns all traversal bounds. A cyclic eligible neighborhood returns
 * `cycle-detected` because a longest path in a general cyclic graph is not a safe critical-path
 * claim. A truncated projection may still return a bounded candidate with `isComplete: false`.
 */
export function buildTraceCriticalPathAnalysis(
  options: TraceCriticalPathAnalysisOptions,
): TraceCriticalPathAnalysis {
  const semantics = options.semantics ?? DEFAULT_TRACE_CRITICAL_PATH_SEMANTICS;
  const metadata = buildAnalysisMetadata(options.projection, semantics);
  if (options.projection.origin == null) {
    return createEmptyAnalysis(metadata, 'empty', null);
  }
  if (!options.projection.adjacencyAvailable) {
    return createEmptyAnalysis(metadata, 'unavailable', null);
  }

  const graph = buildWeightedAnalysisGraph(options.projection, semantics);
  if ('error' in graph) {
    return createEmptyAnalysis(metadata, 'invalid-semantics', graph.error);
  }
  const topological = buildStableTopologicalOrder(graph.nodes, graph.edges);
  if (topological.cycleSpanRefs.length > 0) {
    return {
      ...createEmptyAnalysis(metadata, 'cycle-detected', null),
      cycleSpanRefs: topological.cycleSpanRefs,
    };
  }

  const selectedEdges = buildMaximumWeightPathThroughOrigin(
    graph,
    topological.orderedSpanRefs,
    options.projection.origin.spanRef,
  );
  const candidate = buildCriticalPathCandidate(
    graph,
    selectedEdges,
    options.projection.origin,
    metadata.semanticsId,
  );
  return {
    ...metadata,
    status: 'ready',
    spans: candidate.spans,
    dependencies: candidate.dependencies,
    path: candidate.path,
    spanWeightMs: candidate.spanWeightMs,
    dependencyWeightMs: candidate.dependencyWeightMs,
    totalWeightMs: candidate.totalWeightMs,
    cycleSpanRefs: [],
    error: null,
  };
}

const MAX_SEMANTICS_LABEL_LENGTH = 120;
const MAX_ERROR_LENGTH = 240;
const SCORE_EPSILON = 1e-9;

type AnalysisMetadata = Pick<
  TraceCriticalPathAnalysis,
  'version' | 'semanticsId' | 'semanticsLabel' | 'origin' | 'isComplete' | 'truncations'
>;

type WeightedAnalysisNode = {
  /** Prepared span represented by this analysis node. */
  readonly span: TraceDependencyTraversalSpan;
  /** Validated adapter-defined span contribution. */
  readonly weightMs: number;
  /** Stable projection order used for deterministic tie-breaking. */
  readonly order: number;
};

type WeightedAnalysisEdge = {
  /** Prepared dependency represented by this analysis edge. */
  readonly dependency: TraceDependencyTraversalEdge;
  /** Validated adapter-defined dependency contribution. */
  readonly weightMs: number;
  /** Stable projection order used for deterministic tie-breaking. */
  readonly order: number;
};

type WeightedAnalysisGraph = {
  /** Unique weighted nodes keyed by runtime span identity. */
  readonly nodes: ReadonlyMap<SpanRef, WeightedAnalysisNode>;
  /** Eligible weighted edges in deterministic projection order. */
  readonly edges: readonly WeightedAnalysisEdge[];
};

type CriticalPathCandidate = Pick<
  TraceCriticalPathAnalysis,
  'spans' | 'dependencies' | 'path' | 'spanWeightMs' | 'dependencyWeightMs' | 'totalWeightMs'
>;

/** Builds shared result metadata and inherited truncation evidence. */
function buildAnalysisMetadata(
  projection: TraceDependencyTraversalProjection,
  semantics: TraceCriticalPathSemantics,
): AnalysisMetadata {
  const truncations: TraceCriticalPathTruncation[] = [];
  for (const reason of projection.upstream.truncationReasons) {
    truncations.push({ direction: 'upstream', reason });
  }
  for (const reason of projection.downstream.truncationReasons) {
    truncations.push({ direction: 'downstream', reason });
  }
  return {
    version: TRACE_CRITICAL_PATH_ANALYSIS_VERSION,
    semanticsId: boundText(semantics.id, MAX_SEMANTICS_LABEL_LENGTH),
    semanticsLabel: boundText(semantics.label, MAX_SEMANTICS_LABEL_LENGTH),
    origin: projection.origin,
    isComplete: truncations.length === 0,
    truncations,
  };
}

/** Creates a non-ready analysis while preserving bounded metadata. */
function createEmptyAnalysis(
  metadata: AnalysisMetadata,
  status: Exclude<TraceCriticalPathAnalysisStatus, 'ready'>,
  error: string | null,
): TraceCriticalPathAnalysis {
  return {
    ...metadata,
    status,
    spans: [],
    dependencies: [],
    path: null,
    spanWeightMs: 0,
    dependencyWeightMs: 0,
    totalWeightMs: 0,
    cycleSpanRefs: [],
    error: error == null ? null : boundSafeErrorText(error),
  };
}

/** Builds a weighted bounded graph and validates every adapter contribution exactly once. */
function buildWeightedAnalysisGraph(
  projection: TraceDependencyTraversalProjection,
  semantics: TraceCriticalPathSemantics,
): WeightedAnalysisGraph | { readonly error: string } {
  const orderedSpans = [
    projection.origin!,
    ...projection.upstream.spans,
    ...projection.downstream.spans,
  ];
  const nodes = new Map<SpanRef, WeightedAnalysisNode>();
  try {
    for (const span of orderedSpans) {
      if (nodes.has(span.spanRef)) {
        continue;
      }
      nodes.set(span.spanRef, {
        span,
        weightMs: normalizeWeight(semantics.getSpanWeightMs(span), `span ${String(span.spanId)}`),
        order: nodes.size,
      });
    }

    const edges: WeightedAnalysisEdge[] = [];
    const seenDependencyRefs = new Set<TraceDependencyRef>();
    for (const dependency of [
      ...projection.upstream.dependencies,
      ...projection.downstream.dependencies,
    ]) {
      if (seenDependencyRefs.has(dependency.dependencyRef)) {
        continue;
      }
      seenDependencyRefs.add(dependency.dependencyRef);
      const startNode = nodes.get(dependency.startSpanRef);
      const endNode = nodes.get(dependency.endSpanRef);
      if (!startNode || !endNode) {
        continue;
      }
      if (semantics.includeDependency?.(dependency, startNode.span, endNode.span) === false) {
        continue;
      }
      edges.push({
        dependency,
        weightMs: normalizeWeight(
          semantics.getDependencyWeightMs(dependency, startNode.span, endNode.span),
          `dependency ${String(dependency.dependencyId)}`,
        ),
        order: edges.length,
      });
    }
    return { nodes, edges };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Builds a deterministic topological order and returns cyclic residue when one exists. */
function buildStableTopologicalOrder(
  nodes: ReadonlyMap<SpanRef, WeightedAnalysisNode>,
  edges: readonly WeightedAnalysisEdge[],
): { readonly orderedSpanRefs: readonly SpanRef[]; readonly cycleSpanRefs: readonly SpanRef[] } {
  const inDegree = new Map<SpanRef, number>();
  const outgoingEdges = buildOutgoingEdges(nodes, edges);
  for (const spanRef of nodes.keys()) {
    inDegree.set(spanRef, 0);
  }
  for (const edge of edges) {
    inDegree.set(edge.dependency.endSpanRef, (inDegree.get(edge.dependency.endSpanRef) ?? 0) + 1);
  }
  const queue = [...nodes.values()]
    .filter((node) => inDegree.get(node.span.spanRef) === 0)
    .sort((left, right) => left.order - right.order)
    .map((node) => node.span.spanRef);
  const orderedSpanRefs: SpanRef[] = [];
  while (queue.length > 0) {
    const spanRef = queue.shift()!;
    orderedSpanRefs.push(spanRef);
    for (const edge of outgoingEdges.get(spanRef) ?? []) {
      const endSpanRef = edge.dependency.endSpanRef;
      const nextDegree = (inDegree.get(endSpanRef) ?? 0) - 1;
      inDegree.set(endSpanRef, nextDegree);
      if (nextDegree === 0) {
        insertSpanRefByNodeOrder(queue, endSpanRef, nodes);
      }
    }
  }
  return {
    orderedSpanRefs,
    cycleSpanRefs: [...nodes.values()]
      .filter((node) => (inDegree.get(node.span.spanRef) ?? 0) > 0)
      .sort((left, right) => left.order - right.order)
      .map((node) => node.span.spanRef),
  };
}

/** Computes the maximum-weight upstream and downstream chains that meet at the origin. */
function buildMaximumWeightPathThroughOrigin(
  graph: WeightedAnalysisGraph,
  orderedSpanRefs: readonly SpanRef[],
  originSpanRef: SpanRef,
): readonly WeightedAnalysisEdge[] {
  const outgoingEdges = buildOutgoingEdges(graph.nodes, graph.edges);
  const bestScoreToNode = new Map<SpanRef, number>();
  const predecessorToNode = new Map<SpanRef, WeightedAnalysisEdge>();
  for (const spanRef of orderedSpanRefs) {
    if (!bestScoreToNode.has(spanRef)) {
      bestScoreToNode.set(spanRef, graph.nodes.get(spanRef)!.weightMs);
    }
    relaxOutgoingEdges(spanRef, bestScoreToNode, predecessorToNode, outgoingEdges, graph.nodes);
  }

  const bestScoreFromOrigin = new Map<SpanRef, number>([
    [originSpanRef, graph.nodes.get(originSpanRef)!.weightMs],
  ]);
  const predecessorFromOrigin = new Map<SpanRef, WeightedAnalysisEdge>();
  for (const spanRef of orderedSpanRefs) {
    if (!bestScoreFromOrigin.has(spanRef)) {
      continue;
    }
    relaxOutgoingEdges(
      spanRef,
      bestScoreFromOrigin,
      predecessorFromOrigin,
      outgoingEdges,
      graph.nodes,
    );
  }

  let downstreamEndSpanRef = originSpanRef;
  let downstreamScore = bestScoreFromOrigin.get(originSpanRef)!;
  for (const spanRef of orderedSpanRefs) {
    const score = bestScoreFromOrigin.get(spanRef);
    if (score != null && score > downstreamScore + SCORE_EPSILON) {
      downstreamScore = score;
      downstreamEndSpanRef = spanRef;
    }
  }
  return [
    ...reconstructPredecessorEdges(originSpanRef, predecessorToNode),
    ...reconstructPredecessorEdges(downstreamEndSpanRef, predecessorFromOrigin).filter(
      (edge) => edge.dependency.startSpanRef !== edge.dependency.endSpanRef,
    ),
  ];
}

/** Relaxes deterministic outgoing edges for one dynamic-programming score map. */
function relaxOutgoingEdges(
  spanRef: SpanRef,
  scores: Map<SpanRef, number>,
  predecessors: Map<SpanRef, WeightedAnalysisEdge>,
  outgoingEdges: ReadonlyMap<SpanRef, readonly WeightedAnalysisEdge[]>,
  nodes: ReadonlyMap<SpanRef, WeightedAnalysisNode>,
): void {
  const startScore = scores.get(spanRef);
  if (startScore == null) {
    return;
  }
  for (const edge of outgoingEdges.get(spanRef) ?? []) {
    const endSpanRef = edge.dependency.endSpanRef;
    const candidateScore = startScore + edge.weightMs + nodes.get(endSpanRef)!.weightMs;
    if (candidateScore > (scores.get(endSpanRef) ?? Number.NEGATIVE_INFINITY) + SCORE_EPSILON) {
      scores.set(endSpanRef, candidateScore);
      predecessors.set(endSpanRef, edge);
    }
  }
}

/** Reconstructs one ordered path from predecessor edges. */
function reconstructPredecessorEdges(
  endSpanRef: SpanRef,
  predecessors: ReadonlyMap<SpanRef, WeightedAnalysisEdge>,
): WeightedAnalysisEdge[] {
  const edges: WeightedAnalysisEdge[] = [];
  let currentSpanRef = endSpanRef;
  while (predecessors.has(currentSpanRef)) {
    const edge = predecessors.get(currentSpanRef)!;
    edges.push(edge);
    currentSpanRef = edge.dependency.startSpanRef;
  }
  return edges.reverse();
}

/** Builds the weighted structured candidate and existing render-path contract. */
function buildCriticalPathCandidate(
  graph: WeightedAnalysisGraph,
  selectedEdges: readonly WeightedAnalysisEdge[],
  origin: TraceDependencyTraversalSpan,
  semanticsId: string,
): CriticalPathCandidate {
  const orderedSpanRefs = selectedEdges.length
    ? [
        selectedEdges[0]!.dependency.startSpanRef,
        ...selectedEdges.map((edge) => edge.dependency.endSpanRef),
      ]
    : [origin.spanRef];
  const spans: TraceCriticalPathSpan[] = [];
  const dependencies: TraceCriticalPathDependency[] = [];
  let cumulativeWeightMs = 0;
  let spanWeightMs = 0;
  let dependencyWeightMs = 0;
  for (let index = 0; index < orderedSpanRefs.length; index += 1) {
    if (index > 0) {
      const edge = selectedEdges[index - 1]!;
      cumulativeWeightMs += edge.weightMs;
      dependencyWeightMs += edge.weightMs;
      dependencies.push({ dependency: edge.dependency, weightMs: edge.weightMs });
    }
    const node = graph.nodes.get(orderedSpanRefs[index]!)!;
    cumulativeWeightMs += node.weightMs;
    spanWeightMs += node.weightMs;
    spans.push({ span: node.span, weightMs: node.weightMs, cumulativeWeightMs });
  }
  return {
    spans,
    dependencies,
    path: buildRenderableTracePath(orderedSpanRefs, selectedEdges, origin.spanRef, semanticsId),
    spanWeightMs,
    dependencyWeightMs,
    totalWeightMs: cumulativeWeightMs,
  };
}

/** Builds the existing TracePath renderer contract from the selected weighted edges. */
function buildRenderableTracePath(
  orderedSpanRefs: readonly SpanRef[],
  selectedEdges: readonly WeightedAnalysisEdge[],
  originSpanRef: SpanRef,
  semanticsId: string,
): TracePath {
  const sameProcessDependencyRefs = new Set<SameProcessDependencyRef>();
  const crossProcessDependencyRefs = new Set<CrossProcessDependencyRef>();
  for (const edge of selectedEdges) {
    const dependencyRef = edge.dependency.dependencyRef;
    if (isSameProcessDependencyRef(dependencyRef)) {
      sameProcessDependencyRefs.add(dependencyRef);
    } else if (isCrossProcessDependencyRef(dependencyRef)) {
      crossProcessDependencyRefs.add(dependencyRef);
    }
  }
  return {
    type: 'trace-path',
    pathId: `critical-path:${semanticsId}:${String(originSpanRef)}`,
    spanRefSet: new Set(orderedSpanRefs),
    orderedSpanRefs: [...orderedSpanRefs],
    visibleSameProcessDependencyRefSet: sameProcessDependencyRefs,
    visibleCrossProcessDependencyRefSet: crossProcessDependencyRefs,
  };
}

/** Groups weighted edges by source span in deterministic projection order. */
function buildOutgoingEdges(
  nodes: ReadonlyMap<SpanRef, WeightedAnalysisNode>,
  edges: readonly WeightedAnalysisEdge[],
): ReadonlyMap<SpanRef, readonly WeightedAnalysisEdge[]> {
  const result = new Map<SpanRef, WeightedAnalysisEdge[]>();
  for (const spanRef of nodes.keys()) {
    result.set(spanRef, []);
  }
  for (const edge of edges) {
    result.get(edge.dependency.startSpanRef)?.push(edge);
  }
  return result;
}

/** Inserts a newly ready topological node according to stable projection order. */
function insertSpanRefByNodeOrder(
  queue: SpanRef[],
  spanRef: SpanRef,
  nodes: ReadonlyMap<SpanRef, WeightedAnalysisNode>,
): void {
  const order = nodes.get(spanRef)!.order;
  const insertionIndex = queue.findIndex((candidate) => nodes.get(candidate)!.order > order);
  if (insertionIndex < 0) {
    queue.push(spanRef);
  } else {
    queue.splice(insertionIndex, 0, spanRef);
  }
}

/** Validates one adapter weight before it enters path arithmetic. */
function normalizeWeight(value: number, description: string): number {
  if (!Number.isFinite(value) || value < 0 || value > MAX_TRACE_CRITICAL_PATH_WEIGHT_MS) {
    throw new Error(`Invalid critical-path weight for ${description}`);
  }
  return value;
}

/** Bounds adapter-owned text fields included in structured output. */
function boundText(value: string, maximumLength: number): string {
  const normalized = String(value);
  return normalized.length <= maximumLength
    ? normalized
    : `${normalized.slice(0, maximumLength - 1)}…`;
}

/** Removes line-oriented error detail and bounds adapter failures for structured output. */
function boundSafeErrorText(value: string): string {
  return boundText(value.replace(/\s+/g, ' ').trim(), MAX_ERROR_LENGTH);
}
