import { reconcileTraceProcessOrder } from './trace-process-order';
import { reconcileTraceTrackOrder } from './trace-track-order';

import type { TraceGraph } from './trace-graph/trace-graph';
import type { ProcessRef, ThreadRef } from './trace-graph/trace-id-encoder';
import type { TraceProcessId } from './trace-graph/trace-types';

/** Application-independent identity and presentation metadata for one trace track. */
export type TraceTrackDescriptor = {
  /** Stable track identity used by arrangement and visibility state. */
  readonly id: string;
  /** Human-readable label presented by track-management surfaces. */
  readonly label: string;
  /** Whether the track represents an individual row or an explicit group. */
  readonly kind: 'leaf' | 'group';
  /** Host-defined semantic category, such as process, rank, thread, or network. */
  readonly type: string;
  /** Stable identity of the optional owning group track. */
  readonly parentId?: string;
  /** Canonical process owner ref when the track represents a loaded process. */
  readonly processRef?: ProcessRef;
  /** Canonical thread owner ref when the track represents a loaded thread. */
  readonly threadRef?: ThreadRef;
};

/** Immutable presentation state kept independent of canonical trace identities and Arrow data. */
export type TraceTrackArrangement = {
  /** Known stable track identities in their preferred vertical display order. */
  readonly trackOrder: readonly string[];
  /** Stable track identities directly hidden by the active arrangement. */
  readonly hiddenTrackIds: readonly string[];
  /** Stable track identities whose content or descendants are collapsed. */
  readonly collapsedTrackIds: readonly string[];
};

/** Lightweight track row fully prepared before a React or non-React host renders it. */
export type TracePreparedTrackRow = TraceTrackDescriptor & {
  /** Zero-based nesting depth within the explicit group hierarchy. */
  readonly depth: number;
  /** Stable identity of the top-level group or the row itself. */
  readonly rootTrackId: string;
  /** Stable identity of the previous sibling at the same hierarchy depth, if any. */
  readonly previousSiblingId?: string;
  /** Stable identity of the next sibling at the same hierarchy depth, if any. */
  readonly nextSiblingId?: string;
  /** Number of direct children owned by this track. */
  readonly childCount: number;
  /** Whether this exact track is directly hidden by the active arrangement. */
  readonly isHidden: boolean;
  /** Whether this exact track is collapsed by the active arrangement. */
  readonly isCollapsed: boolean;
  /** Whether a hidden or collapsed ancestor suppresses this track independently of its own visibility. */
  readonly isSuppressedByAncestor: boolean;
  /** Whether this track and every ancestor remain visible and uncollapsed. */
  readonly isVisible: boolean;
};

/** Immutable, render-ready track metadata and arrangement for one trace graph or host view. */
export type TracePreparedTrackState = {
  /** Caller-owned metadata-only track descriptors, preserved by reference. */
  readonly tracks: readonly TraceTrackDescriptor[];
  /** Reconciled stable-ID ordering, hidden tracks, and collapsed tracks. */
  readonly arrangement: TraceTrackArrangement;
  /** Metadata-only rows arranged for direct host presentation. */
  readonly rows: readonly TracePreparedTrackRow[];
  /** Stable identities currently visible after hide and collapse projection. */
  readonly visibleTrackIds: readonly string[];
};

/** Inputs used to prepare generic track rows and reconcile host-owned arrangement state. */
export type BuildTracePreparedTrackStateParams = {
  /** Metadata-only descriptors supplied by a trace engine or host adapter. */
  readonly tracks: readonly TraceTrackDescriptor[];
  /** Optional stable-ID arrangement to reconcile against the available tracks. */
  readonly arrangement?: Partial<TraceTrackArrangement>;
};

/** Inputs used to project metadata-only process tracks from one canonical trace graph. */
export type BuildTraceGraphTrackStateParams = {
  /** Canonical graph whose process owners and visibility snapshot supply track metadata. */
  readonly traceGraph: TraceGraph;
  /** Canonical process refs collapsed by the mounted trace layout. */
  readonly collapsedProcessRefs?: ReadonlySet<ProcessRef>;
};

/** Prepares immutable, lightweight track rows without changing caller-owned identities or arrays. */
export function buildTracePreparedTrackState(
  params: BuildTracePreparedTrackStateParams,
): TracePreparedTrackState {
  const tracksById = new Map<string, TraceTrackDescriptor>();
  for (const track of params.tracks) {
    if (tracksById.has(track.id)) {
      throw new Error(`Duplicate trace track id "${track.id}".`);
    }
    tracksById.set(track.id, track);
  }

  const orderedTrackIds = reconcileTraceTrackOrder(params.tracks, params.arrangement?.trackOrder);

  const hiddenTrackIds = normalizeKnownTraceTrackIds(
    params.arrangement?.hiddenTrackIds ?? [],
    tracksById,
  );
  const collapsedTrackIds = normalizeKnownTraceTrackIds(
    params.arrangement?.collapsedTrackIds ?? [],
    tracksById,
  );
  const hiddenTrackIdSet = new Set(hiddenTrackIds);
  const collapsedTrackIdSet = new Set(collapsedTrackIds);
  const childIdsByParentId = new Map<string | null, string[]>();
  const siblingIndexById = new Map<string, number>();
  for (const trackId of orderedTrackIds) {
    const track = tracksById.get(trackId)!;
    const parentId = track.parentId ?? null;
    const childIds = childIdsByParentId.get(parentId);
    if (childIds) {
      siblingIndexById.set(trackId, childIds.length);
      childIds.push(trackId);
    } else {
      siblingIndexById.set(trackId, 0);
      childIdsByParentId.set(parentId, [trackId]);
    }
  }
  const rows: TracePreparedTrackRow[] = [];
  const visibleTrackIds: string[] = [];

  for (const trackId of orderedTrackIds) {
    const track = tracksById.get(trackId)!;
    const isHidden = hiddenTrackIdSet.has(trackId);
    const isCollapsed = collapsedTrackIdSet.has(trackId);
    const siblingIds = childIdsByParentId.get(track.parentId ?? null) ?? [];
    const siblingIndex = siblingIndexById.get(trackId)!;
    let depth = 0;
    let rootTrackId = trackId;
    let isSuppressedByAncestor = false;
    if (track.parentId != null) {
      const ancestry = resolveTraceTrackAncestry(track, tracksById);
      depth = ancestry.depth;
      rootTrackId = ancestry.rootTrackId;
      isSuppressedByAncestor = ancestry.ancestorIds.some(
        (ancestorId) => hiddenTrackIdSet.has(ancestorId) || collapsedTrackIdSet.has(ancestorId),
      );
    }
    const isVisible = !isHidden && !isSuppressedByAncestor;
    const row: TracePreparedTrackRow = {
      ...track,
      depth,
      rootTrackId,
      previousSiblingId: siblingIds[siblingIndex - 1],
      nextSiblingId: siblingIds[siblingIndex + 1],
      childCount: childIdsByParentId.get(trackId)?.length ?? 0,
      isHidden,
      isCollapsed,
      isSuppressedByAncestor,
      isVisible,
    };
    rows.push(row);
    if (isVisible) {
      visibleTrackIds.push(trackId);
    }
  }

  return {
    tracks: params.tracks,
    arrangement: {
      trackOrder: orderedTrackIds,
      hiddenTrackIds,
      collapsedTrackIds,
    },
    rows,
    visibleTrackIds,
  };
}

/** Projects process track rows from canonical metadata, stable refs, and graph visibility state. */
export function buildTraceGraphTrackState(
  params: BuildTraceGraphTrackStateParams,
): TracePreparedTrackState {
  const { traceGraph } = params;
  const processOrder = reconcileTraceProcessOrder(traceGraph.processes);
  const processRefById = traceGraph.traceDataset.ownerRefSnapshot.processRefById;
  const tracks: TraceTrackDescriptor[] = traceGraph.processes.map((process) => {
    const processRef = processRefById.get(process.processId as TraceProcessId);
    return {
      id: process.processId,
      label: process.name,
      kind: 'leaf',
      type: 'process',
      ...(processRef == null ? {} : { processRef }),
    };
  });
  const collapsedTrackIds: string[] = [];
  if (params.collapsedProcessRefs != null && params.collapsedProcessRefs.size > 0) {
    for (const track of tracks) {
      if (track.processRef != null && params.collapsedProcessRefs.has(track.processRef)) {
        collapsedTrackIds.push(track.id);
      }
    }
  }

  return buildTracePreparedTrackState({
    tracks,
    arrangement: {
      trackOrder: processOrder,
      hiddenTrackIds: traceGraph.traceViewSnapshot.hiddenProcessIds,
      collapsedTrackIds,
    },
  });
}

/** Keeps known stable track identities in their first requested order. */
function normalizeKnownTraceTrackIds(
  trackIds: readonly string[],
  tracksById: ReadonlyMap<string, TraceTrackDescriptor>,
): string[] {
  const normalizedTrackIds: string[] = [];
  const seenTrackIds = new Set<string>();
  for (const trackId of trackIds) {
    if (tracksById.has(trackId) && !seenTrackIds.has(trackId)) {
      normalizedTrackIds.push(trackId);
      seenTrackIds.add(trackId);
    }
  }
  return normalizedTrackIds;
}

/** Resolves hierarchy depth and inherited presentation owners without retaining lookup caches. */
function resolveTraceTrackAncestry(
  track: TraceTrackDescriptor,
  tracksById: ReadonlyMap<string, TraceTrackDescriptor>,
): {
  /** Stable group identities between the track and its top-level owner. */
  readonly ancestorIds: readonly string[];
  /** Number of explicit owning groups above the track. */
  readonly depth: number;
  /** Stable identity of the top-level group or the track itself. */
  readonly rootTrackId: string;
} {
  const ancestorIds: string[] = [];
  const visitedTrackIds = new Set([track.id]);
  let parentId = track.parentId;

  while (parentId != null) {
    if (visitedTrackIds.has(parentId)) {
      throw new Error(`Cycle detected in trace track hierarchy at "${parentId}".`);
    }
    const parent = tracksById.get(parentId);
    if (!parent) {
      throw new Error(`Trace track "${track.id}" references missing parent "${parentId}".`);
    }
    if (parent.kind !== 'group') {
      throw new Error(`Trace track "${track.id}" references non-group parent "${parentId}".`);
    }
    ancestorIds.push(parentId);
    visitedTrackIds.add(parentId);
    parentId = parent.parentId;
  }

  return {
    ancestorIds,
    depth: ancestorIds.length,
    rootTrackId: ancestorIds.at(-1) ?? track.id,
  };
}
