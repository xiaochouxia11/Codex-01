import { traceDependencyKeywordFlagsHasParent } from './ingestion/trace-dependency-arrow-fields';
import {
  encodeSpanRef,
  getCrossProcessDependencyRefIndex,
  getProcessRefIndex,
  getSameProcessDependencyRefProcessIndex,
  getSameProcessDependencyRefRowIndex,
  getSpanRefChunkIndex,
  getSpanRefRowIndex,
  isCrossProcessDependencyRef,
  isProcessRef,
  isSpanRef,
} from './trace-graph/trace-id-encoder';

import type { TraceChunk } from './trace-chunk';
import type { TraceDataset } from './trace-dataset';
import type {
  CrossProcessDependencyRef,
  SameProcessDependencyRef,
  TraceDependencyRef,
} from './trace-graph/trace-id-encoder';
import type { SpanRef } from './trace-graph/trace-types';

/** Number of numeric columns retained for each stitched visible parent dependency. */
export const TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE = 4;

/** Snapshot-owned, immutable typed projection of parent edges across filtered spans. */
export type TraceViewParentDependencyProjection = {
  /** Source dependency ref, visible start ref, visible end ref, and cross anchor ref or NaN. */
  readonly dependencyData: Float64Array;
  /** Projected dependency ordinals sorted by visible destination ref and then ordinal. */
  readonly incomingDependencyOrdinals: Uint32Array;
  /** Projected dependency ordinals sorted by visible source ref and then ordinal. */
  readonly outgoingDependencyOrdinals: Uint32Array;
  /** Projected cross-process dependency ordinals in canonical source-dependency order. */
  readonly crossProcessDependencyOrdinals: Uint32Array;
  /** Projected same-process dependency ordinals sorted by owner process and then ordinal. */
  readonly sameProcessDependencyOrdinals: Uint32Array;
  /** Owner process indexes aligned with the sorted same-process dependency ordinals. */
  readonly sameProcessDependencyProcessIndexes: Uint32Array;
};

/**
 * Project parent edges that leave filtered spans onto their nearest visible parent ancestors.
 *
 * Construction visits only already-masked span rows and their sparse outgoing parent adjacency.
 * Arrow dependency columns, numeric ancestry maps, and cycle guards exist only during this build;
 * the returned snapshot projection retains typed numeric arrays and no maps, row objects, or keys.
 */
export function buildTraceViewParentDependencyProjection(params: {
  /** Immutable canonical dataset that owns dependency tables and sparse parent adjacency. */
  readonly dataset: Readonly<TraceDataset>;
  /** Final chunk visibility masks after every text, source, string, and topology filter. */
  readonly chunks: readonly TraceVisibleParentProjectionChunk[];
}): TraceViewParentDependencyProjection | null {
  const adjacency = params.dataset.outgoingDependencyAdjacency;
  if (!adjacency) {
    return null;
  }

  const context: TraceVisibleParentProjectionBuildContext = {
    dataset: params.dataset,
    chunkByIndex: new Map(params.dataset.chunks.map((chunk) => [chunk.chunkIndex, chunk])),
    viewChunkByIndex: new Map(params.chunks.map((chunk) => [chunk.chunkIndex, chunk])),
    sameProcessColumnsByProcessIndex: [],
    crossProcessColumns: null,
    spanProcessColumnsByChunkIndex: [],
    visibleAncestorByHiddenSpanRef: new Map(),
    visibleCanonicalParentDestinationsBySourceSpanRef: new Map(),
    projectedDestinationsBySourceSpanRef: new Map(),
    dependencyData: [],
    startProcessIndexes: [],
    endProcessIndexes: [],
  };

  for (const chunk of params.chunks) {
    const filterMaskByRow = chunk.filterMaskByRow;
    const chunkAdjacency = adjacency[chunk.chunkIndex];
    if (!filterMaskByRow || !chunkAdjacency) {
      continue;
    }
    for (let rowIndex = 0; rowIndex < chunk.rowCount; rowIndex += 1) {
      if (filterMaskByRow[rowIndex] === 0) {
        continue;
      }
      const outgoingDependencyRefs = chunkAdjacency.outgoingDependencyRefsBySpanRow[rowIndex];
      if (!outgoingDependencyRefs || outgoingDependencyRefs.length === 0) {
        continue;
      }
      const hiddenSpanRef = encodeSpanRef(chunk.chunkIndex, rowIndex);
      for (const dependencyRef of outgoingDependencyRefs) {
        appendTraceVisibleParentDependency({ context, hiddenSpanRef, dependencyRef });
      }
    }
  }

  return finalizeTraceViewParentDependencyProjection(context);
}

/** Minimal finalized chunk visibility columns required during parent projection construction. */
type TraceVisibleParentProjectionChunk = {
  /** Stable chunk slot encoded in canonical span refs. */
  readonly chunkIndex: number;
  /** Number of canonical span rows owned by the chunk. */
  readonly rowCount: number;
  /** Final row-aligned visibility mask, or null when every active row is visible. */
  readonly filterMaskByRow: Readonly<Uint8Array> | null;
};

/** Narrow Arrow scalar column borrowed only during projection construction. */
type TraceVisibleParentArrowColumn = {
  /** Read the scalar value in one canonical dependency or span row. */
  get(rowIndex: number): unknown;
};

/** Narrow parent-dependency columns borrowed from one canonical Arrow table. */
type TraceVisibleParentDependencyColumns = {
  /** Encoded canonical source span refs. */
  readonly startSpanRef: TraceVisibleParentArrowColumn | null;
  /** Encoded canonical destination span refs. */
  readonly endSpanRef: TraceVisibleParentArrowColumn | null;
  /** Same-process dependency keyword bits, or null for cross-process tables. */
  readonly keywordFlags: TraceVisibleParentArrowColumn | null;
  /** Cross-process PARENT keyword marker, or null for same-process tables. */
  readonly hasParentKeyword: TraceVisibleParentArrowColumn | null;
};

/** Nearest visible ancestor and cross-process provenance for one hidden parent-chain span. */
type TraceVisibleParentAncestorResolution = {
  /** First visible canonical ancestor selected by cross-prioritized parent traversal. */
  readonly visibleSpanRef: SpanRef;
  /** Nearest canonical cross-process parent encountered on the contracted chain, or NaN. */
  readonly crossAnchorDependencyRef: number;
};

/** One build-local depth-first ancestor frame that avoids recursive call-stack growth. */
type TraceVisibleParentAncestorFrame = {
  /** Hidden canonical span whose incoming parent edges are being resolved. */
  readonly spanRef: SpanRef;
  /** Sparse canonical incoming parent refs for the hidden span. */
  readonly incomingDependencyRefs: readonly TraceDependencyRef[];
  /** Current dependency family pass: cross first, then same-process. */
  dependencyKindPass: number;
  /** Next dependency ordinal inside the current family pass. */
  dependencyOrdinal: number;
  /** Parent span whose nested frame must complete before this frame can resume. */
  waitingParentSpanRef: SpanRef | null;
  /** Canonical parent edge connecting this frame to its nested parent frame. */
  waitingDependencyRef: TraceDependencyRef | null;
};

/** Build-local canonical parent destinations grouped by visible source span and edge family. */
type TraceVisibleCanonicalParentDestinations = {
  /** Visible destinations reached by canonical same-process parent dependencies. */
  readonly sameProcessSpanRefs: Set<SpanRef>;
  /** Visible destinations reached by canonical cross-process parent dependencies. */
  readonly crossProcessSpanRefs: Set<SpanRef>;
};

/** Build-local Arrow bindings and sparse numeric ancestry scratch discarded on completion. */
type TraceVisibleParentProjectionBuildContext = {
  /** Immutable canonical dataset that owns every borrowed Arrow column. */
  readonly dataset: Readonly<TraceDataset>;
  /** Numeric lookup of canonical retained chunks by their stable storage slots. */
  readonly chunkByIndex: ReadonlyMap<number, TraceChunk>;
  /** Numeric lookup of finalized visibility chunks by their stable storage slots. */
  readonly viewChunkByIndex: ReadonlyMap<number, TraceVisibleParentProjectionChunk>;
  /** Build-local same-process Arrow bindings indexed by canonical process owner. */
  readonly sameProcessColumnsByProcessIndex: Array<
    TraceVisibleParentDependencyColumns | null | undefined
  >;
  /** Lazily bound graph-global cross-process parent columns. */
  crossProcessColumns: TraceVisibleParentDependencyColumns | null;
  /** Lazily bound process-ref columns for rare chunks with several process owners. */
  readonly spanProcessColumnsByChunkIndex: Array<TraceVisibleParentArrowColumn | null | undefined>;
  /** Cycle-safe nearest visible ancestry results retained only while building this snapshot. */
  readonly visibleAncestorByHiddenSpanRef: Map<
    SpanRef,
    TraceVisibleParentAncestorResolution | null
  >;
  /** Lazily indexed visible canonical parent destinations for touched ancestors only. */
  readonly visibleCanonicalParentDestinationsBySourceSpanRef: Map<
    SpanRef,
    TraceVisibleCanonicalParentDestinations
  >;
  /** Numeric visible source/destination pairs already emitted by this build. */
  readonly projectedDestinationsBySourceSpanRef: Map<SpanRef, Set<SpanRef>>;
  /** Build-local packed numeric dependency data before canonical source ordering. */
  readonly dependencyData: number[];
  /** Visible source process indexes aligned with the build-local dependency data. */
  readonly startProcessIndexes: number[];
  /** Visible destination process indexes aligned with the build-local dependency data. */
  readonly endProcessIndexes: number[];
};

/** Append one hidden-to-visible canonical parent edge if it has a visible upstream ancestor. */
function appendTraceVisibleParentDependency(params: {
  /** Discarded build-local Arrow bindings and parent-chain memo. */
  readonly context: TraceVisibleParentProjectionBuildContext;
  /** Filtered source span owning the canonical outgoing dependency. */
  readonly hiddenSpanRef: SpanRef;
  /** Canonical outgoing dependency candidate from sparse row-aligned adjacency. */
  readonly dependencyRef: TraceDependencyRef;
}): void {
  const dependencyColumns = getTraceVisibleParentDependencyColumns(
    params.context,
    params.dependencyRef,
  );
  if (!dependencyColumns) {
    return;
  }
  const dependencyRowIndex = getTraceVisibleParentDependencyRowIndex(params.dependencyRef);
  if (
    !traceVisibleDependencyIsParent({
      dependencyRef: params.dependencyRef,
      dependencyColumns,
      dependencyRowIndex,
      adjacency: params.context.dataset.outgoingDependencyAdjacency,
    })
  ) {
    return;
  }
  const endSpanRef = normalizeTraceVisibleParentSpanRef(
    dependencyColumns.endSpanRef?.get(dependencyRowIndex),
  );
  if (
    endSpanRef == null ||
    endSpanRef === params.hiddenSpanRef ||
    !traceVisibleParentSpanIsVisible(params.context, endSpanRef)
  ) {
    return;
  }

  const ancestor = resolveTraceVisibleParentAncestor(params.context, params.hiddenSpanRef);
  if (!ancestor || ancestor.visibleSpanRef === endSpanRef) {
    return;
  }
  const sourceProcessIndex = getTraceVisibleParentSpanProcessIndex(
    params.context,
    ancestor.visibleSpanRef,
  );
  const endProcessIndex = getTraceVisibleParentSpanProcessIndex(params.context, endSpanRef);
  if (sourceProcessIndex == null || endProcessIndex == null) {
    return;
  }
  if (
    traceVisibleParentDependencyAlreadyExists({
      context: params.context,
      startSpanRef: ancestor.visibleSpanRef,
      endSpanRef,
      isCrossProcessDependency: sourceProcessIndex !== endProcessIndex,
    })
  ) {
    return;
  }

  let projectedDestinations = params.context.projectedDestinationsBySourceSpanRef.get(
    ancestor.visibleSpanRef,
  );
  if (projectedDestinations?.has(endSpanRef)) {
    return;
  }
  if (!projectedDestinations) {
    projectedDestinations = new Set<SpanRef>();
    params.context.projectedDestinationsBySourceSpanRef.set(
      ancestor.visibleSpanRef,
      projectedDestinations,
    );
  }
  projectedDestinations.add(endSpanRef);
  params.context.dependencyData.push(
    params.dependencyRef,
    ancestor.visibleSpanRef,
    endSpanRef,
    isCrossProcessDependencyRef(params.dependencyRef)
      ? params.dependencyRef
      : ancestor.crossAnchorDependencyRef,
  );
  params.context.startProcessIndexes.push(sourceProcessIndex);
  params.context.endProcessIndexes.push(endProcessIndex);
}

/** Check whether a visible canonical PARENT edge already connects the projected endpoints. */
function traceVisibleParentDependencyAlreadyExists(params: {
  /** Discarded build-local canonical dependency and span bindings. */
  readonly context: TraceVisibleParentProjectionBuildContext;
  /** Visible canonical source span selected as the filtered chain's ancestor. */
  readonly startSpanRef: SpanRef;
  /** Visible canonical destination span reached from the filtered chain. */
  readonly endSpanRef: SpanRef;
  /** Whether the visible endpoints belong to different canonical process owners. */
  readonly isCrossProcessDependency: boolean;
}): boolean {
  let canonicalParentDestinations =
    params.context.visibleCanonicalParentDestinationsBySourceSpanRef.get(params.startSpanRef);
  if (canonicalParentDestinations) {
    return (
      params.isCrossProcessDependency
        ? canonicalParentDestinations.crossProcessSpanRefs
        : canonicalParentDestinations.sameProcessSpanRefs
    ).has(params.endSpanRef);
  }

  canonicalParentDestinations = {
    sameProcessSpanRefs: new Set<SpanRef>(),
    crossProcessSpanRefs: new Set<SpanRef>(),
  };
  params.context.visibleCanonicalParentDestinationsBySourceSpanRef.set(
    params.startSpanRef,
    canonicalParentDestinations,
  );
  const adjacency = params.context.dataset.outgoingDependencyAdjacency;
  const outgoingDependencyRefs =
    adjacency?.[getSpanRefChunkIndex(params.startSpanRef)]?.outgoingDependencyRefsBySpanRow[
      getSpanRefRowIndex(params.startSpanRef)
    ];
  for (const dependencyRef of outgoingDependencyRefs ?? []) {
    const dependencyColumns = getTraceVisibleParentDependencyColumns(params.context, dependencyRef);
    if (!dependencyColumns) {
      continue;
    }
    const dependencyRowIndex = getTraceVisibleParentDependencyRowIndex(dependencyRef);
    const endSpanRef = normalizeTraceVisibleParentSpanRef(
      dependencyColumns.endSpanRef?.get(dependencyRowIndex),
    );
    if (
      endSpanRef != null &&
      traceVisibleParentSpanIsVisible(params.context, endSpanRef) &&
      traceVisibleDependencyIsParent({
        dependencyRef,
        dependencyColumns,
        dependencyRowIndex,
        adjacency,
      })
    ) {
      (isCrossProcessDependencyRef(dependencyRef)
        ? canonicalParentDestinations.crossProcessSpanRefs
        : canonicalParentDestinations.sameProcessSpanRefs
      ).add(endSpanRef);
    }
  }

  return (
    params.isCrossProcessDependency
      ? canonicalParentDestinations.crossProcessSpanRefs
      : canonicalParentDestinations.sameProcessSpanRefs
  ).has(params.endSpanRef);
}

/** Resolve hidden ancestry iteratively while preferring cross-process parent dependencies. */
function resolveTraceVisibleParentAncestor(
  context: TraceVisibleParentProjectionBuildContext,
  hiddenSpanRef: SpanRef,
): TraceVisibleParentAncestorResolution | null {
  if (context.visibleAncestorByHiddenSpanRef.has(hiddenSpanRef)) {
    return context.visibleAncestorByHiddenSpanRef.get(hiddenSpanRef) ?? null;
  }

  const activeSpanRefs = new Set<SpanRef>();
  const frames: TraceVisibleParentAncestorFrame[] = [];
  pushTraceVisibleParentAncestorFrame({ context, frames, activeSpanRefs, spanRef: hiddenSpanRef });

  while (frames.length > 0) {
    const frame = frames[frames.length - 1]!;
    if (frame.waitingParentSpanRef != null && frame.waitingDependencyRef != null) {
      const parentResolution = context.visibleAncestorByHiddenSpanRef.get(
        frame.waitingParentSpanRef,
      );
      const waitingDependencyRef = frame.waitingDependencyRef;
      frame.waitingParentSpanRef = null;
      frame.waitingDependencyRef = null;
      if (parentResolution) {
        completeTraceVisibleParentAncestorFrame({
          context,
          frames,
          activeSpanRefs,
          resolution: {
            visibleSpanRef: parentResolution.visibleSpanRef,
            crossAnchorDependencyRef: isCrossProcessDependencyRef(waitingDependencyRef)
              ? waitingDependencyRef
              : parentResolution.crossAnchorDependencyRef,
          },
        });
        continue;
      }
    }

    const dependencyRef = getNextTraceVisibleParentAncestorDependency(frame);
    if (dependencyRef == null) {
      completeTraceVisibleParentAncestorFrame({
        context,
        frames,
        activeSpanRefs,
        resolution: null,
      });
      continue;
    }
    const columns = getTraceVisibleParentDependencyColumns(context, dependencyRef);
    if (!columns) {
      continue;
    }
    const parentSpanRef = normalizeTraceVisibleParentSpanRef(
      columns.startSpanRef?.get(getTraceVisibleParentDependencyRowIndex(dependencyRef)),
    );
    if (parentSpanRef == null || parentSpanRef === frame.spanRef) {
      continue;
    }
    if (traceVisibleParentSpanIsVisible(context, parentSpanRef)) {
      completeTraceVisibleParentAncestorFrame({
        context,
        frames,
        activeSpanRefs,
        resolution: {
          visibleSpanRef: parentSpanRef,
          crossAnchorDependencyRef: isCrossProcessDependencyRef(dependencyRef)
            ? dependencyRef
            : Number.NaN,
        },
      });
      continue;
    }
    if (!traceVisibleParentSpanIsHidden(context, parentSpanRef)) {
      continue;
    }
    if (context.visibleAncestorByHiddenSpanRef.has(parentSpanRef)) {
      const parentResolution = context.visibleAncestorByHiddenSpanRef.get(parentSpanRef);
      if (parentResolution) {
        completeTraceVisibleParentAncestorFrame({
          context,
          frames,
          activeSpanRefs,
          resolution: {
            visibleSpanRef: parentResolution.visibleSpanRef,
            crossAnchorDependencyRef: isCrossProcessDependencyRef(dependencyRef)
              ? dependencyRef
              : parentResolution.crossAnchorDependencyRef,
          },
        });
      }
      continue;
    }
    if (activeSpanRefs.has(parentSpanRef)) {
      continue;
    }
    frame.waitingParentSpanRef = parentSpanRef;
    frame.waitingDependencyRef = dependencyRef;
    pushTraceVisibleParentAncestorFrame({
      context,
      frames,
      activeSpanRefs,
      spanRef: parentSpanRef,
    });
  }

  return context.visibleAncestorByHiddenSpanRef.get(hiddenSpanRef) ?? null;
}

/** Push one hidden parent-chain frame using its existing sparse incoming parent adjacency. */
function pushTraceVisibleParentAncestorFrame(params: {
  /** Discarded build-local canonical dependency and span bindings. */
  readonly context: TraceVisibleParentProjectionBuildContext;
  /** Iterative ancestry frames whose completion replaces recursive traversal. */
  readonly frames: TraceVisibleParentAncestorFrame[];
  /** Hidden spans currently present in the cycle-safe ancestry stack. */
  readonly activeSpanRefs: Set<SpanRef>;
  /** Hidden span whose nearest visible ancestor should be resolved. */
  readonly spanRef: SpanRef;
}): void {
  const adjacency = params.context.dataset.outgoingDependencyAdjacency;
  const chunkIndex = getSpanRefChunkIndex(params.spanRef);
  const rowIndex = getSpanRefRowIndex(params.spanRef);
  params.frames.push({
    spanRef: params.spanRef,
    incomingDependencyRefs:
      adjacency?.[chunkIndex]?.incomingParentDependencyRefsBySpanRow[rowIndex] ?? [],
    dependencyKindPass: 0,
    dependencyOrdinal: 0,
    waitingParentSpanRef: null,
    waitingDependencyRef: null,
  });
  params.activeSpanRefs.add(params.spanRef);
}

/** Return the next incoming parent edge, visiting cross-process parents before local parents. */
function getNextTraceVisibleParentAncestorDependency(
  frame: TraceVisibleParentAncestorFrame,
): TraceDependencyRef | null {
  while (frame.dependencyKindPass < 2) {
    while (frame.dependencyOrdinal < frame.incomingDependencyRefs.length) {
      const dependencyRef = frame.incomingDependencyRefs[frame.dependencyOrdinal++]!;
      if (isCrossProcessDependencyRef(dependencyRef) === (frame.dependencyKindPass === 0)) {
        return dependencyRef;
      }
    }
    frame.dependencyKindPass += 1;
    frame.dependencyOrdinal = 0;
  }
  return null;
}

/** Commit one completed ancestor frame to the build-local numeric memo and cycle guard. */
function completeTraceVisibleParentAncestorFrame(params: {
  /** Discarded build-local canonical dependency and span bindings. */
  readonly context: TraceVisibleParentProjectionBuildContext;
  /** Iterative ancestry frames whose last entry has finished resolving. */
  readonly frames: TraceVisibleParentAncestorFrame[];
  /** Hidden spans currently present in the cycle-safe ancestry stack. */
  readonly activeSpanRefs: Set<SpanRef>;
  /** Resolved nearest visible ancestor, or null when no visible parent is reachable. */
  readonly resolution: TraceVisibleParentAncestorResolution | null;
}): void {
  const frame = params.frames.pop();
  if (!frame) {
    return;
  }
  params.context.visibleAncestorByHiddenSpanRef.set(frame.spanRef, params.resolution);
  params.activeSpanRefs.delete(frame.spanRef);
}

/** Bind narrow canonical parent-dependency columns once per touched process or cross table. */
function getTraceVisibleParentDependencyColumns(
  context: TraceVisibleParentProjectionBuildContext,
  dependencyRef: TraceDependencyRef,
): TraceVisibleParentDependencyColumns | null {
  if (isCrossProcessDependencyRef(dependencyRef)) {
    if (!context.crossProcessColumns) {
      const table = context.dataset.crossProcessDependencyTable;
      context.crossProcessColumns = {
        startSpanRef: table.getChild('startSpanRef'),
        endSpanRef: table.getChild('endSpanRef'),
        keywordFlags: null,
        hasParentKeyword: table.getChild('hasParentKeyword'),
      };
    }
    return context.crossProcessColumns;
  }

  const processIndex = getSameProcessDependencyRefProcessIndex(dependencyRef);
  let columns = context.sameProcessColumnsByProcessIndex[processIndex];
  if (columns === undefined) {
    const processId = context.dataset.ownerRefSnapshot.processIdsByIndex[processIndex];
    const table = processId ? context.dataset.sameProcessDependencyTableMap[processId] : undefined;
    columns = table
      ? {
          startSpanRef: table.getChild('startSpanRef'),
          endSpanRef: table.getChild('endSpanRef'),
          keywordFlags: table.getChild('keywordFlags'),
          hasParentKeyword: null,
        }
      : null;
    context.sameProcessColumnsByProcessIndex[processIndex] = columns;
  }
  return columns;
}

/** Read the canonical graph-global or process-local Arrow row encoded by a dependency ref. */
function getTraceVisibleParentDependencyRowIndex(dependencyRef: TraceDependencyRef): number {
  return isCrossProcessDependencyRef(dependencyRef)
    ? getCrossProcessDependencyRefIndex(dependencyRef as CrossProcessDependencyRef)
    : getSameProcessDependencyRefRowIndex(dependencyRef as SameProcessDependencyRef);
}

/** Check canonical parent semantics directly from narrow Arrow dependency scalar columns. */
function traceVisibleDependencyIsParent(params: {
  /** Canonical dependency whose same-process or cross-process marker is inspected. */
  readonly dependencyRef: TraceDependencyRef;
  /** Borrowed narrow Arrow scalar columns for the canonical dependency family. */
  readonly dependencyColumns: TraceVisibleParentDependencyColumns;
  /** Canonical dependency-table row encoded by the dependency ref. */
  readonly dependencyRowIndex: number;
  /** Existing sparse adjacency whose incoming parent rows also include topology-only parents. */
  readonly adjacency: TraceDataset['outgoingDependencyAdjacency'];
}): boolean {
  if (!isCrossProcessDependencyRef(params.dependencyRef)) {
    return traceDependencyKeywordFlagsHasParent(
      params.dependencyColumns.keywordFlags?.get(params.dependencyRowIndex) as
        number | null | undefined,
    );
  }
  if (params.dependencyColumns.hasParentKeyword?.get(params.dependencyRowIndex) === true) {
    return true;
  }
  const endSpanRef = normalizeTraceVisibleParentSpanRef(
    params.dependencyColumns.endSpanRef?.get(params.dependencyRowIndex),
  );
  if (endSpanRef == null) {
    return false;
  }
  return (
    params.adjacency?.[getSpanRefChunkIndex(endSpanRef)]?.incomingParentDependencyRefsBySpanRow[
      getSpanRefRowIndex(endSpanRef)
    ]?.includes(params.dependencyRef) ?? false
  );
}

/** Return whether one loaded active span survives all finalized snapshot visibility masks. */
function traceVisibleParentSpanIsVisible(
  context: TraceVisibleParentProjectionBuildContext,
  spanRef: SpanRef,
): boolean {
  const chunk = context.viewChunkByIndex.get(getSpanRefChunkIndex(spanRef));
  const rowIndex = getSpanRefRowIndex(spanRef);
  return (
    chunk != null &&
    rowIndex >= 0 &&
    rowIndex < chunk.rowCount &&
    traceVisibleParentSpanIsActive(context.dataset, spanRef) &&
    (chunk.filterMaskByRow?.[rowIndex] ?? 0) === 0
  );
}

/** Return whether one loaded active span is hidden by a finalized snapshot filter mask. */
function traceVisibleParentSpanIsHidden(
  context: TraceVisibleParentProjectionBuildContext,
  spanRef: SpanRef,
): boolean {
  const chunk = context.viewChunkByIndex.get(getSpanRefChunkIndex(spanRef));
  const rowIndex = getSpanRefRowIndex(spanRef);
  return (
    chunk != null &&
    rowIndex >= 0 &&
    rowIndex < chunk.rowCount &&
    traceVisibleParentSpanIsActive(context.dataset, spanRef) &&
    (chunk.filterMaskByRow?.[rowIndex] ?? 0) !== 0
  );
}

/** Check an explicit active-row dataset selection without retaining another span-ref index. */
function traceVisibleParentSpanIsActive(
  dataset: Readonly<TraceDataset>,
  spanRef: SpanRef,
): boolean {
  const activeSpanRefs = dataset.spanRefs;
  if (!activeSpanRefs) {
    return true;
  }
  let lowerBound = 0;
  let upperBound = activeSpanRefs.length - 1;
  while (lowerBound <= upperBound) {
    const middleIndex = (lowerBound + upperBound) >> 1;
    const candidateSpanRef = activeSpanRefs[middleIndex]!;
    if (candidateSpanRef === spanRef) {
      return true;
    }
    if (candidateSpanRef < spanRef) {
      lowerBound = middleIndex + 1;
    } else {
      upperBound = middleIndex - 1;
    }
  }
  return false;
}

/** Resolve one span's numeric process owner without materializing process or span rows. */
function getTraceVisibleParentSpanProcessIndex(
  context: TraceVisibleParentProjectionBuildContext,
  spanRef: SpanRef,
): number | null {
  const chunkIndex = getSpanRefChunkIndex(spanRef);
  const chunk = context.chunkByIndex.get(chunkIndex);
  if (!chunk) {
    return null;
  }
  if (chunk.processRefs.length === 1) {
    return getProcessRefIndex(chunk.processRefs[0]!);
  }
  let processRefColumn = context.spanProcessColumnsByChunkIndex[chunkIndex];
  if (processRefColumn === undefined) {
    processRefColumn = chunk.spanTable.getChild('process_ref');
    context.spanProcessColumnsByChunkIndex[chunkIndex] = processRefColumn;
  }
  const processRef = processRefColumn?.get(getSpanRefRowIndex(spanRef));
  return typeof processRef === 'number' && isProcessRef(processRef)
    ? getProcessRefIndex(processRef)
    : null;
}

/** Validate one encoded canonical span ref read from a borrowed Arrow scalar column. */
function normalizeTraceVisibleParentSpanRef(value: unknown): SpanRef | null {
  return typeof value === 'number' && isSpanRef(value) ? value : null;
}

/** Freeze numeric build scratch into sorted, snapshot-owned typed dependency projections. */
function finalizeTraceViewParentDependencyProjection(
  context: Readonly<TraceVisibleParentProjectionBuildContext>,
): TraceViewParentDependencyProjection | null {
  const dependencyCount =
    context.dependencyData.length / TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
  if (dependencyCount === 0) {
    return null;
  }

  const canonicalOrdinals = Uint32Array.from({ length: dependencyCount }, (_value, index) => index);
  canonicalOrdinals.sort((leftOrdinal, rightOrdinal) => {
    const leftOffset = leftOrdinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
    const rightOffset = rightOrdinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
    return (
      context.dependencyData[leftOffset]! - context.dependencyData[rightOffset]! ||
      context.dependencyData[leftOffset + 1]! - context.dependencyData[rightOffset + 1]! ||
      context.dependencyData[leftOffset + 2]! - context.dependencyData[rightOffset + 2]!
    );
  });

  const dependencyData = new Float64Array(context.dependencyData.length);
  const crossProcessDependencyOrdinals: number[] = [];
  const sameProcessDependencyOrdinals: number[] = [];
  const processIndexesByOrdinal = new Uint32Array(dependencyCount);
  for (let ordinal = 0; ordinal < canonicalOrdinals.length; ordinal += 1) {
    const sourceOrdinal = canonicalOrdinals[ordinal]!;
    const sourceOffset = sourceOrdinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
    const destinationOffset = ordinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
    for (
      let columnIndex = 0;
      columnIndex < TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE;
      columnIndex += 1
    ) {
      dependencyData[destinationOffset + columnIndex] =
        context.dependencyData[sourceOffset + columnIndex]!;
    }
    const sourceProcessIndex = context.startProcessIndexes[sourceOrdinal]!;
    const destinationProcessIndex = context.endProcessIndexes[sourceOrdinal]!;
    processIndexesByOrdinal[ordinal] = destinationProcessIndex;
    if (sourceProcessIndex === destinationProcessIndex) {
      sameProcessDependencyOrdinals.push(ordinal);
    } else {
      crossProcessDependencyOrdinals.push(ordinal);
    }
  }

  const incomingDependencyOrdinals = Uint32Array.from(
    { length: dependencyCount },
    (_value, index) => index,
  );
  incomingDependencyOrdinals.sort((leftOrdinal, rightOrdinal) =>
    compareTraceVisibleParentDependencyOrdinals(dependencyData, leftOrdinal, rightOrdinal, 2),
  );
  const outgoingDependencyOrdinals = Uint32Array.from(
    { length: dependencyCount },
    (_value, index) => index,
  );
  outgoingDependencyOrdinals.sort((leftOrdinal, rightOrdinal) =>
    compareTraceVisibleParentDependencyOrdinals(dependencyData, leftOrdinal, rightOrdinal, 1),
  );

  sameProcessDependencyOrdinals.sort(
    (leftOrdinal, rightOrdinal) =>
      processIndexesByOrdinal[leftOrdinal]! - processIndexesByOrdinal[rightOrdinal]! ||
      leftOrdinal - rightOrdinal,
  );

  return {
    dependencyData,
    incomingDependencyOrdinals,
    outgoingDependencyOrdinals,
    crossProcessDependencyOrdinals: Uint32Array.from(crossProcessDependencyOrdinals),
    sameProcessDependencyOrdinals: Uint32Array.from(sameProcessDependencyOrdinals),
    sameProcessDependencyProcessIndexes: Uint32Array.from(
      sameProcessDependencyOrdinals,
      (ordinal) => processIndexesByOrdinal[ordinal]!,
    ),
  };
}

/**
 * Order projected dependency ordinals without allocating an object for every sort comparison.
 *
 * @param dependencyData Snapshot-owned packed parent projection columns.
 * @param leftOrdinal Left projected dependency ordinal.
 * @param rightOrdinal Right projected dependency ordinal.
 * @param spanColumnOffset Packed visible source or destination column offset.
 */
function compareTraceVisibleParentDependencyOrdinals(
  dependencyData: Float64Array,
  leftOrdinal: number,
  rightOrdinal: number,
  spanColumnOffset: 1 | 2,
): number {
  const leftOffset =
    leftOrdinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE + spanColumnOffset;
  const rightOffset =
    rightOrdinal * TRACE_VIEW_PARENT_DEPENDENCY_PROJECTION_STRIDE + spanColumnOffset;
  return dependencyData[leftOffset]! - dependencyData[rightOffset]! || leftOrdinal - rightOrdinal;
}
