import type { TraceTrackDescriptor } from './trace-track-model';

/** Reconciles stable track ids into a canonical parent-before-descendant hierarchy order. */
export function reconcileTraceTrackOrder(
  tracks: readonly TraceTrackDescriptor[],
  preferredTrackIds: readonly string[] = [],
): string[] {
  const hierarchy = buildTraceTrackHierarchy(tracks);
  const preferredIndexById = new Map<string, number>();
  for (const trackId of preferredTrackIds) {
    if (hierarchy.tracksById.has(trackId) && !preferredIndexById.has(trackId)) {
      preferredIndexById.set(trackId, preferredIndexById.size);
    }
  }

  const orderedTrackIds: string[] = [];
  appendOrderedTraceTrackChildren(
    orderedTrackIds,
    null,
    hierarchy.childrenByParentId,
    hierarchy.sourceIndexById,
    preferredIndexById,
  );
  return orderedTrackIds;
}

/** Returns whether two tracks are distinct siblings that can exchange visual positions. */
export function canMoveTraceTrackSubtree(
  tracks: readonly TraceTrackDescriptor[],
  sourceTrackId: string,
  targetTrackId: string,
): boolean {
  if (sourceTrackId === targetTrackId) {
    return false;
  }
  const hierarchy = buildTraceTrackHierarchy(tracks);
  const source = hierarchy.tracksById.get(sourceTrackId);
  const target = hierarchy.tracksById.get(targetTrackId);
  return Boolean(source && target && (source.parentId ?? null) === (target.parentId ?? null));
}

/** Moves one track and all of its descendants before or after a sibling subtree. */
export function moveTraceTrackSubtree(
  tracks: readonly TraceTrackDescriptor[],
  preferredTrackIds: readonly string[],
  sourceTrackId: string,
  targetTrackId: string,
): string[] {
  const hierarchy = buildTraceTrackHierarchy(tracks);
  const orderedTrackIds = reconcileTraceTrackOrder(tracks, preferredTrackIds);
  const source = hierarchy.tracksById.get(sourceTrackId);
  const target = hierarchy.tracksById.get(targetTrackId);
  if (
    !source ||
    !target ||
    sourceTrackId === targetTrackId ||
    (source.parentId ?? null) !== (target.parentId ?? null)
  ) {
    return orderedTrackIds;
  }

  const sourceIndex = orderedTrackIds.indexOf(sourceTrackId);
  const targetIndex = orderedTrackIds.indexOf(targetTrackId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
    return orderedTrackIds;
  }
  const sourceEndIndex = findTraceTrackSubtreeEnd(
    orderedTrackIds,
    sourceIndex,
    hierarchy.depthById,
  );
  const targetEndIndex = findTraceTrackSubtreeEnd(
    orderedTrackIds,
    targetIndex,
    hierarchy.depthById,
  );
  const movingTrackIds = orderedTrackIds.slice(sourceIndex, sourceEndIndex);
  const movingTrackIdSet = new Set(movingTrackIds);
  const remainingTrackIds = orderedTrackIds.filter((trackId) => !movingTrackIdSet.has(trackId));
  const insertionAnchor =
    sourceIndex < targetIndex ? orderedTrackIds[targetEndIndex - 1] : targetTrackId;
  const anchorIndex = remainingTrackIds.indexOf(insertionAnchor!);
  const insertionIndex = sourceIndex < targetIndex ? anchorIndex + 1 : anchorIndex;
  remainingTrackIds.splice(insertionIndex, 0, ...movingTrackIds);
  return remainingTrackIds;
}

/** Moves a flat list of stable track identities without changing the original list. */
export function moveTraceTrackIds(
  trackIds: readonly string[],
  sourceTrackId: string,
  targetTrackId: string,
): string[] {
  const sourceIndex = trackIds.indexOf(sourceTrackId);
  const targetIndex = trackIds.indexOf(targetTrackId);
  const orderedTrackIds = trackIds.slice();

  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
    return orderedTrackIds;
  }

  orderedTrackIds.splice(sourceIndex, 1);
  orderedTrackIds.splice(targetIndex, 0, sourceTrackId);
  return orderedTrackIds;
}

/** Validated hierarchy metadata shared by ordering and subtree movement. */
type TraceTrackHierarchy = {
  /** Stable descriptors keyed by canonical track id. */
  readonly tracksById: ReadonlyMap<string, TraceTrackDescriptor>;
  /** Direct children keyed by parent id, with null representing root tracks. */
  readonly childrenByParentId: ReadonlyMap<string | null, readonly TraceTrackDescriptor[]>;
  /** Canonical hierarchy depth keyed by stable track id. */
  readonly depthById: ReadonlyMap<string, number>;
  /** Caller-supplied source position used as the deterministic fallback order. */
  readonly sourceIndexById: ReadonlyMap<string, number>;
};

/** Validates descriptors and prepares bounded metadata for hierarchy-aware ordering. */
function buildTraceTrackHierarchy(tracks: readonly TraceTrackDescriptor[]): TraceTrackHierarchy {
  const tracksById = new Map<string, TraceTrackDescriptor>();
  const sourceIndexById = new Map<string, number>();
  for (const [sourceIndex, track] of tracks.entries()) {
    if (tracksById.has(track.id)) {
      throw new Error(`Duplicate trace track id "${track.id}".`);
    }
    tracksById.set(track.id, track);
    sourceIndexById.set(track.id, sourceIndex);
  }

  const childrenByParentId = new Map<string | null, TraceTrackDescriptor[]>();
  for (const track of tracks) {
    const parentId = track.parentId ?? null;
    if (parentId !== null) {
      const parent = tracksById.get(parentId);
      if (!parent) {
        throw new Error(`Trace track "${track.id}" references missing parent "${parentId}".`);
      }
      if (parent.kind !== 'group') {
        throw new Error(`Trace track "${track.id}" references non-group parent "${parentId}".`);
      }
    }
    const siblings = childrenByParentId.get(parentId);
    if (siblings) {
      siblings.push(track);
    } else {
      childrenByParentId.set(parentId, [track]);
    }
  }

  const depthById = new Map<string, number>();
  const resolvingTrackIds = new Set<string>();
  for (const track of tracks) {
    resolveTraceTrackDepth(track, tracksById, depthById, resolvingTrackIds);
  }
  return { tracksById, childrenByParentId, depthById, sourceIndexById };
}

/** Resolves one hierarchy depth while rejecting cycles during prepared-state construction. */
function resolveTraceTrackDepth(
  track: TraceTrackDescriptor,
  tracksById: ReadonlyMap<string, TraceTrackDescriptor>,
  depthById: Map<string, number>,
  resolvingTrackIds: Set<string>,
): number {
  const knownDepth = depthById.get(track.id);
  if (knownDepth !== undefined) {
    return knownDepth;
  }
  if (resolvingTrackIds.has(track.id)) {
    throw new Error(`Cycle detected in trace track hierarchy at "${track.id}".`);
  }
  resolvingTrackIds.add(track.id);
  const parent = track.parentId == null ? null : tracksById.get(track.parentId);
  const depth = parent
    ? resolveTraceTrackDepth(parent, tracksById, depthById, resolvingTrackIds) + 1
    : 0;
  resolvingTrackIds.delete(track.id);
  depthById.set(track.id, depth);
  return depth;
}

/** Appends one ordered sibling set and its recursively contiguous descendants. */
function appendOrderedTraceTrackChildren(
  orderedTrackIds: string[],
  parentId: string | null,
  childrenByParentId: ReadonlyMap<string | null, readonly TraceTrackDescriptor[]>,
  sourceIndexById: ReadonlyMap<string, number>,
  preferredIndexById: ReadonlyMap<string, number>,
): void {
  const children = [...(childrenByParentId.get(parentId) ?? [])];
  children.sort((left, right) => {
    const leftPreferredIndex = preferredIndexById.get(left.id);
    const rightPreferredIndex = preferredIndexById.get(right.id);
    if (leftPreferredIndex !== undefined || rightPreferredIndex !== undefined) {
      return (
        (leftPreferredIndex ?? Number.POSITIVE_INFINITY) -
        (rightPreferredIndex ?? Number.POSITIVE_INFINITY)
      );
    }
    return (sourceIndexById.get(left.id) ?? 0) - (sourceIndexById.get(right.id) ?? 0);
  });
  for (const child of children) {
    orderedTrackIds.push(child.id);
    appendOrderedTraceTrackChildren(
      orderedTrackIds,
      child.id,
      childrenByParentId,
      sourceIndexById,
      preferredIndexById,
    );
  }
}

/** Finds the exclusive end of one contiguous subtree in canonical preorder. */
function findTraceTrackSubtreeEnd(
  orderedTrackIds: readonly string[],
  startIndex: number,
  depthById: ReadonlyMap<string, number>,
): number {
  const sourceDepth = depthById.get(orderedTrackIds[startIndex]!) ?? 0;
  let endIndex = startIndex + 1;
  while (endIndex < orderedTrackIds.length) {
    const candidateDepth = depthById.get(orderedTrackIds[endIndex]!) ?? 0;
    if (candidateDepth <= sourceDepth) {
      break;
    }
    endIndex += 1;
  }
  return endIndex;
}
