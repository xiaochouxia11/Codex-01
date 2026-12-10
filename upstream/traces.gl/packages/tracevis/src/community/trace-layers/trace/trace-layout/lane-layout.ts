import { getSpanExtremalTiming, sortSpansByTime } from '../trace-graph-accessors';
import {
  getActiveLaneAffinityPlacement,
  refineLaneAffinityPlacements,
} from './lane-affinity-refinement';

import type { SpanTimeExtents, TimedEntity, TraceSpanLaneSource } from '../trace-graph-accessors';
import type { LaneOrderingPolicy, LaneParentDirection } from '../trace-graph/trace-settings';
import type { SpanRef } from '../trace-graph/trace-types';
import type {
  LaneAffinityKey,
  LaneAffinityPlacement,
  LaneAffinityTimedSpan,
} from './lane-affinity-refinement';

export type { SpanTimeExtents, TimedEntity };
export { getSpanExtremalTiming, sortSpansByTime };

/** Minimal timed span shape accepted by lane assignment helpers. */
type LaneSpanSource = TimedEntity & {
  /** Canonical runtime span ref used for parent and assignment lookups. */
  spanRef?: SpanRef;
};

/**
 * Optional configuration for generated lane assignment.
 *
 * Lane assignment first preserves interval legality: two finite normalized span windows never share
 * a lane while they overlap. The exact overlap width is the starting budget. Ordering policies rank
 * legal lanes without expanding it; explicit parents additionally prevent children from rendering
 * above their assigned parents only when parentDirection is non-upward.
 */
export type LaneLayoutOptions<SpanT extends LaneSpanSource = TraceSpanLaneSource> = {
  /** Provides a visible parent ref used when parentDirection is non-upward. */
  getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
  /**
   * Provides a soft raw affinity key used to keep related activity on nearby legal lanes. The
   * optional compact refinement can split one raw key into overlap-connected placements so idle
   * same-key activity releases its lane ownership before later disconnected work arrives. This
   * callback is ignored when laneOrderingPolicy is compact.
   */
  getLaneAffinityKey?: (span: SpanT) => string | number | bigint | null | undefined;
  /**
   * Whether active affinity ownership should split into expiring overlap-connected placements.
   * The raw key keeps a soft recurring in-budget preference in either mode. This option is ignored
   * when laneOrderingPolicy is compact.
   */
  compactLaneAffinity?: boolean;
  /**
   * Chooses how generated lanes are assigned and ordered.
   *
   * `legacy` preserves the pre-policy affinity-aware Kahn assignment and ignores
   * `parentDirection`. The other policies reorder overlap-safe source lanes inside local time
   * islands.
   *
   * @defaultValue 'duration-bands'
   */
  laneOrderingPolicy?: LaneOrderingPolicy;
  /**
   * Chooses whether visible parent hints constrain children to the same or a deeper lane.
   *
   * allow-upward ignores parent hints for placement and keeps the exact overlap-only height.
   * This option is ignored when laneOrderingPolicy is legacy.
   *
   * @defaultValue 'non-upward'
   */
  parentDirection?: LaneParentDirection;
  /** Optional finite end time used when resolving open-span timing extents. */
  maxTimeMs?: number;
};

/** Default generated-lane render cap and maximum observed affinity home-band width. */
export const MAX_LANES_PER_STREAM = 30;

/**
 * Result of assigning a lane to a trace span.
 */
export interface LaneAssignment<SpanT extends LaneSpanSource = TraceSpanLaneSource> {
  /** Source span that was assigned to a generated lane. */
  span: SpanT;
  /** Zero-based generated lane index, where lane `0` is the uppermost lane in the row. */
  lane: number;
}

type SpanWindow = {
  startTimeMs: number;
  endTimeMs: number;
};

type LaneWindowState = {
  /** Non-overlapping finite span windows assigned to this lane, sorted by start time. */
  spans: SpanWindow[];
  /** Last appended finite window for the common already-sorted assignment path. */
  lastAppendedSpan: SpanWindow | undefined;
};

/** Span paired with the timing envelope used for lane assignment. */
type TimedSpan<SpanT extends LaneSpanSource> = LaneAffinityTimedSpan<SpanT>;

type ActiveLane = {
  lane: number;
  endTimeMs: number;
};

/** Segment tree supporting logarithmic shallowest-available-lane lookup. */
type AvailableLaneTree = {
  /** Number of generated lanes represented by the tree. */
  laneCount: number;
  /** First leaf index in the complete binary tree array. */
  leafOffset: number;
  /** Smallest available lane stored under each tree node, or infinity when none is available. */
  minimumAvailableLaneByNode: number[];
};

/** Parent-derived lane bounds that keep explicit dependencies from pointing upward. */
type ParentLanePreference = {
  /** Lowest legal child lane; sharing this lane is allowed when parent and child do not overlap. */
  minimumLane: number;
};

/** Mutable placement summary kept while assigning spans for one affinity bucket. */
type LaneAffinityState = {
  /** Smallest lane used by this affinity group. */
  minLane: number;
  /** Largest lane used by this affinity group. */
  maxLane: number;
  /** Most recently assigned lane for this affinity group. */
  recentLane: number;
  /** First assigned lane used as the top of this affinity group's soft home band. */
  homeLane: number;
  /** Preferred contiguous lane count reserved for this affinity group's observed overlap. */
  preferredWidth: number;
};

/** Resolved defaults shared by one lane-assignment pass. */
type ResolvedLaneLayoutPolicies = {
  /** Vertical ordering strategy resolved from optional caller input. */
  laneOrderingPolicy: LaneOrderingPolicy;
  /** Parent direction strategy resolved from optional caller input. */
  parentDirection: LaneParentDirection;
};

/** One movable source-lane atom inside an overlap-connected time island. */
type IslandLaneAtom = {
  /** Source lane index before island-local remapping. */
  sourceLane: number;
  /** Normalized non-overlapping finite windows carried by this source lane. */
  windows: SpanWindow[];
  /** Longest normalized finite span duration observed on this source lane. */
  maxDurationMs: number;
  /** Total normalized finite occupied duration observed on this source lane. */
  totalDurationMs: number;
  /** Affinity keys observed on spans represented by this source lane. */
  affinityKeys: ReadonlySet<LaneAffinityKey>;
};

/** One non-transitive duration stratum used by duration-band ordering. */
type IslandDurationStratum = {
  /** Stable stratum index, where smaller indexes are rendered shallower. */
  index: number;
  /** Longest lane duration that established this stratum. */
  leaderDurationMs: number;
  /** Source lanes assigned to this stratum. */
  sourceLanes: number[];
};

/** One contiguous best-effort output block of source lanes. */
type IslandLaneBlock = {
  /** Source lanes emitted together when parent constraints allow it. */
  sourceLanes: number[];
  /** Whether this block owns a parent span referenced from a later time island. */
  hasCrossIslandParent: boolean;
  /** Optional duration stratum that owns this block. */
  durationStratumIndex: number;
  /** Longest normalized span duration observed anywhere in this block. */
  maxDurationMs: number;
  /** Total normalized occupied duration observed anywhere in this block. */
  totalDurationMs: number;
  /** Shallowest soft recurring home in this block, or infinity without affinity. */
  affinityHomeLane: number;
  /** Whether any source lane in this block carries a caller-provided affinity key. */
  hasAffinityKey: boolean;
  /** Stable shallowest source lane used as the final deterministic tie-break. */
  firstSourceLane: number;
};

/** Time-sorted span index reused by the budgeted lane layout pass. */
type TimeSortedSpanOrder<SpanT extends LaneSpanSource> = {
  /** Spans in deterministic start-time order. */
  spans: SpanT[];
  /** Timed span records in the same deterministic start-time order. */
  timedSpans: TimedSpan<SpanT>[];
};

/** One finite, transitively overlap-connected time island that can be remapped independently. */
type OverlapConnectedLaneIsland<SpanT extends LaneSpanSource> = {
  /** Finite timed spans belonging to this island in chronological order. */
  timedSpans: TimedSpan<SpanT>[];
  /** Latest normalized end time reached by any span in this island. */
  endTimeMs: number;
};

/** Normalizes zero-width spans so point-like events still occupy visible lane space. */
function normalizeSpanWindow(span: { startTimeMs: number; endTimeMs: number }): SpanWindow {
  if (span.endTimeMs <= span.startTimeMs) {
    return {
      startTimeMs: span.startTimeMs,
      endTimeMs: span.startTimeMs + 1,
    };
  }
  return span;
}

/** Returns the sorted insertion index for a span window in one lane. */
function findSpanWindowInsertionIndex(laneSpans: readonly SpanWindow[], span: SpanWindow): number {
  let low = 0;
  let high = laneSpans.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const midSpan = laneSpans[mid];
    if (midSpan && midSpan.startTimeMs < span.startTimeMs) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

/** Returns one normalized finite span window, or null when the timing cannot occupy a lane. */
function getNormalizedFiniteSpanWindow(candidateSpan: {
  startTimeMs: number;
  endTimeMs: number;
}): SpanWindow | null {
  if (!Number.isFinite(candidateSpan.startTimeMs) || !Number.isFinite(candidateSpan.endTimeMs)) {
    return null;
  }
  return normalizeSpanWindow(candidateSpan);
}

/** Checks whether a finite candidate span overlaps any span already assigned to a lane. */
function doesSpanFitInLane(
  laneState: LaneWindowState,
  candidateSpan: { startTimeMs: number; endTimeMs: number },
): boolean {
  const normalizedCandidateSpan = getNormalizedFiniteSpanWindow(candidateSpan);
  return (
    normalizedCandidateSpan != null && doesSpanWindowFitInLane(laneState, normalizedCandidateSpan)
  );
}

/** Checks whether a normalized candidate window overlaps any span already assigned to a lane. */
function doesSpanWindowFitInLane(
  laneState: LaneWindowState,
  normalizedCandidateSpan: SpanWindow,
): boolean {
  const lastAppendedSpan = laneState.lastAppendedSpan;
  if (lastAppendedSpan && lastAppendedSpan.startTimeMs <= normalizedCandidateSpan.startTimeMs) {
    return lastAppendedSpan.endTimeMs <= normalizedCandidateSpan.startTimeMs;
  }

  const insertionIndex = findSpanWindowInsertionIndex(laneState.spans, normalizedCandidateSpan);
  const previousSpan = insertionIndex > 0 ? laneState.spans[insertionIndex - 1] : undefined;
  const nextSpan = laneState.spans[insertionIndex];
  return (
    (previousSpan == null || previousSpan.endTimeMs <= normalizedCandidateSpan.startTimeMs) &&
    (nextSpan == null || normalizedCandidateSpan.endTimeMs <= nextSpan.startTimeMs)
  );
}

/** Inserts a finite span window into one lane after the caller has verified it fits. */
function insertSpanIntoLane(
  laneState: LaneWindowState,
  candidateSpan: { startTimeMs: number; endTimeMs: number },
): void {
  const normalizedCandidateSpan = getNormalizedFiniteSpanWindow(candidateSpan);
  if (!normalizedCandidateSpan) {
    return;
  }

  const lastAppendedSpan = laneState.lastAppendedSpan;
  if (!lastAppendedSpan || lastAppendedSpan.startTimeMs <= normalizedCandidateSpan.startTimeMs) {
    laneState.spans.push(normalizedCandidateSpan);
    laneState.lastAppendedSpan = normalizedCandidateSpan;
    return;
  }

  /*
   * Keep the lane windows ordered if a future caller ever inserts out of chronological order,
   * instead of scanning every previous tiny span in a hot lane.
   */
  const insertionIndex = findSpanWindowInsertionIndex(laneState.spans, normalizedCandidateSpan);
  laneState.spans.splice(insertionIndex, 0, normalizedCandidateSpan);
}

function pushNumberHeap(heap: number[], value: number): void {
  heap.push(value);
  let index = heap.length - 1;
  while (index > 0) {
    const parentIndex = Math.floor((index - 1) / 2);
    if (heap[parentIndex]! <= value) {
      break;
    }
    heap[index] = heap[parentIndex]!;
    index = parentIndex;
  }
  heap[index] = value;
}

function popNumberHeap(heap: number[]): number | undefined {
  if (heap.length === 0) {
    return undefined;
  }
  const first = heap[0]!;
  const last = heap.pop()!;
  if (heap.length === 0) {
    return first;
  }

  let index = 0;
  while (true) {
    const leftIndex = index * 2 + 1;
    const rightIndex = leftIndex + 1;
    if (leftIndex >= heap.length) {
      break;
    }
    const childIndex =
      rightIndex < heap.length && heap[rightIndex]! < heap[leftIndex]! ? rightIndex : leftIndex;
    if (heap[childIndex]! >= last) {
      break;
    }
    heap[index] = heap[childIndex]!;
    index = childIndex;
  }
  heap[index] = last;
  return first;
}

function isActiveLaneBefore(left: ActiveLane, right: ActiveLane): boolean {
  return (
    left.endTimeMs < right.endTimeMs ||
    (left.endTimeMs === right.endTimeMs && left.lane < right.lane)
  );
}

function pushActiveLaneHeap(heap: ActiveLane[], value: ActiveLane): void {
  heap.push(value);
  let index = heap.length - 1;
  while (index > 0) {
    const parentIndex = Math.floor((index - 1) / 2);
    const parent = heap[parentIndex]!;
    if (isActiveLaneBefore(parent, value)) {
      break;
    }
    heap[index] = parent;
    index = parentIndex;
  }
  heap[index] = value;
}

function popActiveLaneHeap(heap: ActiveLane[]): ActiveLane | undefined {
  if (heap.length === 0) {
    return undefined;
  }
  const first = heap[0]!;
  const last = heap.pop()!;
  if (heap.length === 0) {
    return first;
  }

  let index = 0;
  while (true) {
    const leftIndex = index * 2 + 1;
    const rightIndex = leftIndex + 1;
    if (leftIndex >= heap.length) {
      break;
    }
    const childIndex =
      rightIndex < heap.length && isActiveLaneBefore(heap[rightIndex]!, heap[leftIndex]!)
        ? rightIndex
        : leftIndex;
    if (!isActiveLaneBefore(heap[childIndex]!, last)) {
      break;
    }
    heap[index] = heap[childIndex]!;
    index = childIndex;
  }
  heap[index] = last;
  return first;
}

function peekActiveLaneHeap(heap: readonly ActiveLane[]): ActiveLane | undefined {
  return heap[0];
}

/** Returns spans sorted by start time with one resolved timing extent per span. */
function sortSpansByTimeWithExtents<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: { maxTimeMs?: number } = {},
): TimedSpan<SpanT>[] {
  return spans
    .map((span) => ({
      span,
      timing: getSpanExtremalTiming(span, options.maxTimeMs),
    }))
    .sort((a, b) => {
      if (a.timing.startTimeMs !== b.timing.startTimeMs) {
        return a.timing.startTimeMs - b.timing.startTimeMs;
      }
      return b.timing.endTimeMs - a.timing.endTimeMs;
    });
}

/** Builds one deterministic time-sorted span lookup bundle for Kahn assignment. */
function buildTimeSortedSpanOrder<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: { maxTimeMs?: number } = {},
): TimeSortedSpanOrder<SpanT> {
  const timedSpans = sortSpansByTimeWithExtents(spans, options);
  return {
    spans: timedSpans.map(({ span }) => span),
    timedSpans,
  };
}

/** Assigns overlap-safe lanes to one time-sorted span collection. */
function layoutSortedSpansByOverlap<SpanT extends LaneSpanSource>(
  sortedSpans: readonly TimedSpan<SpanT>[],
): LaneAssignment<SpanT>[] {
  const result: LaneAssignment<SpanT>[] = [];
  visitSortedSpanLaneAssignmentsByOverlap(sortedSpans, (span, lane) => {
    result.push({ span, lane });
  });
  return result;
}

/** Visits overlap-safe lane assignments for one time-sorted span collection. */
function visitSortedSpanLaneAssignmentsByOverlap<SpanT extends LaneSpanSource>(
  sortedSpans: readonly TimedSpan<SpanT>[],
  visitAssignment: (span: SpanT, lane: number) => void,
): number {
  const activeLanes: ActiveLane[] = [];
  const availableLaneIndexes: number[] = [];
  let maxLane = -1;
  let nextLane = 0;

  for (const { span, timing } of sortedSpans) {
    if (!Number.isFinite(timing.startTimeMs) || !Number.isFinite(timing.endTimeMs)) {
      const availableLane = popNumberHeap(availableLaneIndexes);
      const lane = availableLane ?? nextLane;
      if (availableLane == null) {
        nextLane += 1;
      }
      pushNumberHeap(availableLaneIndexes, lane);
      if (lane > maxLane) {
        maxLane = lane;
      }
      visitAssignment(span, lane);
      continue;
    }

    const normalizedTiming = normalizeSpanWindow(timing);
    while (true) {
      const activeLane = peekActiveLaneHeap(activeLanes);
      if (!activeLane || activeLane.endTimeMs > normalizedTiming.startTimeMs) {
        break;
      }
      pushNumberHeap(availableLaneIndexes, popActiveLaneHeap(activeLanes)!.lane);
    }

    const availableLane = popNumberHeap(availableLaneIndexes);
    const lane = availableLane ?? nextLane;
    if (availableLane == null) {
      nextLane += 1;
    }
    pushActiveLaneHeap(activeLanes, { lane, endTimeMs: normalizedTiming.endTimeMs });
    if (lane > maxLane) {
      maxLane = lane;
    }
    visitAssignment(span, lane);
  }

  return maxLane;
}

/**
 * Assigns generated lanes inside the exact overlap-derived lane budget.
 *
 * @remarks
 * Chronological interval packing computes the minimum lane count, then the selected parent and
 * ordering policies rank only legal lanes inside that count. Compact affinity expires active
 * placement ownership after idle gaps while retaining the raw key's recurring preference. Final
 * island-local renumbering applies compact, duration-band, or affinity-band ordering without
 * displacing unrelated later bursts.
 */
export function kahnLaneLayout<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: LaneLayoutOptions<SpanT> = {},
): LaneAssignment<SpanT>[] {
  const result: LaneAssignment<SpanT>[] = [];
  visitKahnLaneAssignments(spans, options, (span, lane) => {
    result.push({ span, lane });
  });
  return result;
}

/**
 * Visits overlap-budgeted generated lane assignments for one span collection.
 *
 * @remarks
 * The exact interval-overlap width is the starting lane budget. Duration and affinity policies rank
 * legal lanes inside that budget and never expand it. With non-upward parent direction, disjoint
 * parent/child spans may share a lane, but a child never lands above an already assigned parent;
 * only an otherwise impossible parent direction may add a lane. With allow-upward direction,
 * parent hints do not constrain placement and the exact overlap width remains the final height.
 *
 * @returns The largest assigned lane index, or -1 when no spans were assigned.
 */
export function visitKahnLaneAssignments<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: LaneLayoutOptions<SpanT> = {},
  visitAssignment: (span: SpanT, lane: number) => void,
): number {
  if (options.laneOrderingPolicy === 'legacy') {
    return visitLegacyKahnLaneAssignments(spans, options, visitAssignment);
  }
  return visitBudgetedKahnLaneAssignments(spans, options, visitAssignment);
}

/**
 * Visits generated lanes with the pre-policy Kahn assignment behavior.
 *
 * @remarks
 * This compatibility path preserves chronological parent-safe ordering, strict child depth
 * (`parentLane + 1`), and the historical online affinity home-band scorer. It exists so callers
 * can roll the explicit ordering policies out gradually; `parentDirection` is intentionally
 * ignored because the legacy algorithm always applies its original parent behavior.
 */
function visitLegacyKahnLaneAssignments<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: LaneLayoutOptions<SpanT>,
  visitAssignment: (span: SpanT, lane: number) => void,
): number {
  if (hasCompactLaneAffinity(options)) {
    return visitLegacyCompactKahnLaneAssignments(spans, options, visitAssignment);
  }

  const timeSortedOrder = buildTimeSortedSpanOrder(spans, options);
  const timedSpanBySpan = new Map(
    timeSortedOrder.timedSpans.map((timedSpan) => [timedSpan.span, timedSpan] as const),
  );
  if (!options.getParentSpanRef && !options.getLaneAffinityKey) {
    return visitSortedSpanLaneAssignmentsByOverlap(timeSortedOrder.timedSpans, visitAssignment);
  }

  const laneStatesByIndex: LaneWindowState[] = [];
  const laneAssignments = new Map<SpanT, number>();
  const spanByRef = new Map<SpanRef, SpanT>();
  const getParentSpanRef = options.getParentSpanRef;
  const getLaneAffinityKey = options.getLaneAffinityKey;
  const affinityPreferredWidthByKey = buildLaneAffinityPreferredWidthByKey(
    timeSortedOrder.timedSpans,
    getLaneAffinityKey,
  );
  const affinityStateByKey = new Map<LaneAffinityKey, LaneAffinityState>();
  const affinityOwnerByLane: Array<LaneAffinityKey | undefined> = [];
  const affinityReservationByLane: Array<LaneAffinityKey | undefined> = [];
  timeSortedOrder.spans.forEach((span) => {
    if (span.spanRef != null) {
      spanByRef.set(span.spanRef, span);
    }
  });

  const orderedSpans = buildKahnParentSafeSpanOrder({
    spans: timeSortedOrder.spans,
    spanByRef,
    getParentSpanRef,
  });

  /** Assigns one legacy Kahn span to its best bounded legal lane. */
  const assignSpanToLane = (span: SpanT): number => {
    const existingLane = laneAssignments.get(span);
    if (existingLane != null) {
      return existingLane;
    }

    let minimumLane = 0;
    const parentRef = getParentSpanRef?.(span);
    if (parentRef != null) {
      const parent = spanByRef.get(parentRef);
      if (parent && parent !== span) {
        const parentLane = laneAssignments.get(parent);
        if (parentLane != null) {
          minimumLane = parentLane + 1;
        }
      }
    }

    const timedSpan = timedSpanBySpan.get(span);
    const timing = timedSpan?.timing ?? getSpanExtremalTiming(span, options.maxTimeMs);
    const affinityKey = getLaneAffinityKey?.(span);
    const affinityState = affinityKey == null ? undefined : affinityStateByKey.get(affinityKey);
    const affinityPreferredWidth =
      affinityKey == null ? undefined : affinityPreferredWidthByKey.get(affinityKey);
    let assignedLane: number | undefined;
    let assignedLaneReservationPenalty = Number.POSITIVE_INFINITY;
    let assignedLaneOwnershipPenalty = Number.POSITIVE_INFINITY;
    let assignedLaneBandDistance = Number.POSITIVE_INFINITY;
    const candidateLanes = buildBoundedKahnLaneCandidateIndexes({
      affinityState,
      laneCount: laneStatesByIndex.length,
      minimumLane,
    });
    for (const lane of candidateLanes) {
      const laneState = laneStatesByIndex[lane];
      if (!laneState || !doesSpanFitInLane(laneState, timing)) {
        continue;
      }
      const laneReservationOwner = affinityReservationByLane[lane];
      const laneOwner = affinityOwnerByLane[lane];
      const laneReservationPenalty = getLaneAffinityReservationPenalty(
        affinityKey,
        laneReservationOwner,
      );
      const laneOwnershipPenalty = getLaneAffinityOwnershipPenalty(affinityKey, laneOwner);
      const laneBandDistance = getLaneAffinityBandDistance(lane, affinityState);
      if (
        assignedLane == null ||
        isLaneAffinityCandidatePreferred({
          lane,
          reservationPenalty: laneReservationPenalty,
          ownershipPenalty: laneOwnershipPenalty,
          bandDistance: laneBandDistance,
          assignedLane,
          assignedReservationPenalty: assignedLaneReservationPenalty,
          assignedOwnershipPenalty: assignedLaneOwnershipPenalty,
          assignedBandDistance: assignedLaneBandDistance,
        })
      ) {
        assignedLane = lane;
        assignedLaneReservationPenalty = laneReservationPenalty;
        assignedLaneOwnershipPenalty = laneOwnershipPenalty;
        assignedLaneBandDistance = laneBandDistance;
      }
    }

    if (assignedLane == null) {
      assignedLane = Math.max(minimumLane, laneStatesByIndex.length);
    }

    while (assignedLane >= laneStatesByIndex.length) {
      laneStatesByIndex.push({ spans: [], lastAppendedSpan: undefined });
      affinityOwnerByLane.push(undefined);
      affinityReservationByLane.push(undefined);
    }

    laneAssignments.set(span, assignedLane);
    const assignedLaneState = laneStatesByIndex[assignedLane];
    if (assignedLaneState) {
      insertSpanIntoLane(assignedLaneState, timing);
    }
    if (affinityKey != null) {
      const nextAffinityState = extendLaneAffinityState(
        affinityState,
        assignedLane,
        affinityPreferredWidth ?? 1,
      );
      affinityStateByKey.set(affinityKey, nextAffinityState);
      if (affinityOwnerByLane[assignedLane] == null) {
        affinityOwnerByLane[assignedLane] = affinityKey;
      }
      reserveLegacyLaneAffinityHomeBand({
        affinityKey,
        affinityReservationByLane,
        affinityState: nextAffinityState,
      });
    }
    return assignedLane;
  };

  for (const span of orderedSpans) {
    assignSpanToLane(span);
  }

  let maxLane = -1;
  for (const span of timeSortedOrder.spans) {
    const lane = laneAssignments.get(span) ?? 0;
    maxLane = Math.max(maxLane, lane);
    visitAssignment(span, lane);
  }
  return maxLane;
}

/**
 * Visits legacy Kahn lanes after compact affinity splits raw keys into expiring placements.
 *
 * @remarks
 * This is the exact pre-policy compact-affinity visitor retained for application-level gradual
 * rollout. Placement refinement is one time-ordered active-end heap pass, and candidate scoring
 * stays bounded to the same historical Kahn lane set.
 */
function visitLegacyCompactKahnLaneAssignments<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: CompactLaneAffinityOptions<SpanT>,
  visitAssignment: (span: SpanT, lane: number) => void,
): number {
  const timeSortedOrder = buildTimeSortedSpanOrder(spans, options);
  const timedSpanBySpan = new Map(
    timeSortedOrder.timedSpans.map((timedSpan) => [timedSpan.span, timedSpan] as const),
  );
  const laneStatesByIndex: LaneWindowState[] = [];
  const laneAssignments = new Map<SpanT, number>();
  const spanByRef = new Map<SpanRef, SpanT>();
  const getParentSpanRef = options.getParentSpanRef;
  const laneAffinityRefinement = refineLaneAffinityPlacements({
    sortedSpans: timeSortedOrder.timedSpans,
    getLaneAffinityKey: options.getLaneAffinityKey,
    maxPreferredWidth: MAX_LANES_PER_STREAM,
  });
  const affinityStateByPlacement = new Map<LaneAffinityPlacement, LaneAffinityState>();
  const affinityOwnerByLane: Array<LaneAffinityPlacement | undefined> = [];
  const affinityReservationByLane: Array<LaneAffinityPlacement | undefined> = [];
  timeSortedOrder.spans.forEach((span) => {
    if (span.spanRef != null) {
      spanByRef.set(span.spanRef, span);
    }
  });

  const orderedSpans = buildKahnParentSafeSpanOrder({
    spans: timeSortedOrder.spans,
    spanByRef,
    getParentSpanRef,
  });

  /** Assigns one legacy compact-affinity Kahn span to its best bounded legal lane. */
  const assignSpanToLane = (span: SpanT): number => {
    const existingLane = laneAssignments.get(span);
    if (existingLane != null) {
      return existingLane;
    }

    let minimumLane = 0;
    const parentRef = getParentSpanRef?.(span);
    if (parentRef != null) {
      const parent = spanByRef.get(parentRef);
      if (parent && parent !== span) {
        const parentLane = laneAssignments.get(parent);
        if (parentLane != null) {
          minimumLane = parentLane + 1;
        }
      }
    }

    const timedSpan = timedSpanBySpan.get(span);
    const timing = timedSpan?.timing ?? getSpanExtremalTiming(span, options.maxTimeMs);
    const affinityPlacement = timedSpan?.affinityPlacement;
    const affinityState =
      affinityPlacement == null ? undefined : affinityStateByPlacement.get(affinityPlacement);
    const affinityPreferredWidth =
      affinityPlacement == null
        ? undefined
        : laneAffinityRefinement.preferredWidthByPlacement.get(affinityPlacement);
    const normalizedTiming = getNormalizedFiniteSpanWindow(timing);
    let assignedLane: number | undefined;
    let assignedLaneReservationPenalty = Number.POSITIVE_INFINITY;
    let assignedLaneOwnershipPenalty = Number.POSITIVE_INFINITY;
    let assignedLaneBandDistance = Number.POSITIVE_INFINITY;
    const candidateLanes = buildBoundedKahnLaneCandidateIndexes({
      affinityState,
      laneCount: laneStatesByIndex.length,
      minimumLane,
    });
    for (const lane of candidateLanes) {
      const laneState = laneStatesByIndex[lane];
      if (
        !laneState ||
        !normalizedTiming ||
        !doesSpanWindowFitInLane(laneState, normalizedTiming)
      ) {
        continue;
      }
      const laneReservationOwner = getActiveLaneAffinityPlacement(
        affinityReservationByLane[lane],
        normalizedTiming,
      );
      const laneOwner = getActiveLaneAffinityPlacement(affinityOwnerByLane[lane], normalizedTiming);
      const laneReservationPenalty = getLaneAffinityReservationPenalty(
        affinityPlacement,
        laneReservationOwner,
      );
      const laneOwnershipPenalty = getLaneAffinityOwnershipPenalty(affinityPlacement, laneOwner);
      const laneBandDistance = getLaneAffinityBandDistance(lane, affinityState);
      if (
        assignedLane == null ||
        isLaneAffinityCandidatePreferred({
          lane,
          reservationPenalty: laneReservationPenalty,
          ownershipPenalty: laneOwnershipPenalty,
          bandDistance: laneBandDistance,
          assignedLane,
          assignedReservationPenalty: assignedLaneReservationPenalty,
          assignedOwnershipPenalty: assignedLaneOwnershipPenalty,
          assignedBandDistance: assignedLaneBandDistance,
        })
      ) {
        assignedLane = lane;
        assignedLaneReservationPenalty = laneReservationPenalty;
        assignedLaneOwnershipPenalty = laneOwnershipPenalty;
        assignedLaneBandDistance = laneBandDistance;
      }
    }

    if (assignedLane == null) {
      assignedLane = Math.max(minimumLane, laneStatesByIndex.length);
    }

    while (assignedLane >= laneStatesByIndex.length) {
      laneStatesByIndex.push({ spans: [], lastAppendedSpan: undefined });
      affinityOwnerByLane.push(undefined);
      affinityReservationByLane.push(undefined);
    }

    laneAssignments.set(span, assignedLane);
    const assignedLaneState = laneStatesByIndex[assignedLane];
    if (assignedLaneState) {
      insertSpanIntoLane(assignedLaneState, timing);
    }
    if (affinityPlacement != null && normalizedTiming) {
      const nextAffinityState = extendLaneAffinityState(
        affinityState,
        assignedLane,
        affinityPreferredWidth ?? 1,
      );
      affinityStateByPlacement.set(affinityPlacement, nextAffinityState);
      if (
        getActiveLaneAffinityPlacement(affinityOwnerByLane[assignedLane], normalizedTiming) == null
      ) {
        affinityOwnerByLane[assignedLane] = affinityPlacement;
      }
      reserveLegacyCompactLaneAffinityHomeBand({
        affinityPlacement,
        affinityReservationByLane,
        affinityState: nextAffinityState,
        candidateWindow: normalizedTiming,
      });
    }
    return assignedLane;
  };

  for (const span of orderedSpans) {
    assignSpanToLane(span);
  }

  let maxLane = -1;
  for (const span of timeSortedOrder.spans) {
    const lane = laneAssignments.get(span) ?? 0;
    maxLane = Math.max(maxLane, lane);
    visitAssignment(span, lane);
  }
  return maxLane;
}

/**
 * Visits one fixed-width lane assignment that treats hierarchy and affinity as soft preferences.
 *
 * @remarks
 * The width starts at the exact overlap-only interval partitioning pass. The common affinity path
 * still probes only its home band plus a small local window; when that probe misses, an available
 * lane tree supplies the shallowest legal lane without growing the row. Non-upward parent direction
 * can append a lane only when no in-budget lane can avoid an upward dependency. Finite traces
 * without effective parent or affinity hints reuse the overlap pass's exact source-lane assignment
 * before policy-local renumbering instead of repeating the same chronological placement work.
 */
function visitBudgetedKahnLaneAssignments<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: LaneLayoutOptions<SpanT>,
  visitAssignment: (span: SpanT, lane: number) => void,
): number {
  const policies = resolveLaneLayoutPolicies(options);
  const getParentSpanRef =
    policies.parentDirection === 'non-upward' ? options.getParentSpanRef : undefined;
  const getLaneAffinityKey =
    policies.laneOrderingPolicy === 'compact' ? undefined : options.getLaneAffinityKey;
  const timeSortedOrder = buildTimeSortedSpanOrder(spans, options);
  const canReuseOverlapLaneAssignments =
    getParentSpanRef == null &&
    getLaneAffinityKey == null &&
    timeSortedOrder.timedSpans.every(
      ({ timing }) => Number.isFinite(timing.startTimeMs) && Number.isFinite(timing.endTimeMs),
    );
  const overlapLaneAssignments = canReuseOverlapLaneAssignments
    ? new Map<SpanT, number>()
    : undefined;
  const overlapLaneBudget =
    visitSortedSpanLaneAssignmentsByOverlap(timeSortedOrder.timedSpans, (span, lane) => {
      overlapLaneAssignments?.set(span, lane);
    }) + 1;
  if (overlapLaneBudget <= 0) {
    return -1;
  }

  if (overlapLaneAssignments) {
    const finalLaneBySpan =
      policies.laneOrderingPolicy === 'compact' && policies.parentDirection === 'allow-upward'
        ? overlapLaneAssignments
        : buildPolicyLaneAssignmentsByIsland({
            laneAssignments: overlapLaneAssignments,
            laneCount: overlapLaneBudget,
            spanByRef: new Map<SpanRef, SpanT>(),
            timedSpans: timeSortedOrder.timedSpans,
            getParentSpanRef,
            getLaneAffinityKey,
            policies,
          });
    let maxLane = -1;
    for (const span of timeSortedOrder.spans) {
      const lane = finalLaneBySpan.get(span) ?? overlapLaneAssignments.get(span) ?? 0;
      maxLane = Math.max(maxLane, lane);
      visitAssignment(span, lane);
    }
    return maxLane;
  }

  const laneStatesByIndex: LaneWindowState[] = Array.from({ length: overlapLaneBudget }, () => ({
    spans: [],
    lastAppendedSpan: undefined,
  }));
  const laneAssignments = new Map<SpanT, number>();
  const spanByRef = new Map<SpanRef, SpanT>();
  for (const span of timeSortedOrder.spans) {
    if (span.spanRef != null) {
      spanByRef.set(span.spanRef, span);
    }
  }

  const compactLaneAffinity =
    policies.laneOrderingPolicy !== 'compact' && hasCompactLaneAffinity(options);
  const laneAffinityRefinement = compactLaneAffinity
    ? refineLaneAffinityPlacements({
        sortedSpans: timeSortedOrder.timedSpans,
        getLaneAffinityKey,
        maxPreferredWidth: Math.min(MAX_LANES_PER_STREAM, overlapLaneBudget),
      })
    : undefined;
  const preferredWidthByAffinityKey = compactLaneAffinity
    ? new Map<LaneAffinityKey, number>()
    : buildLaneAffinityPreferredWidthByKey(timeSortedOrder.timedSpans, getLaneAffinityKey);
  const affinityStateByKey = new Map<LaneAffinityKey, LaneAffinityState>();
  const compactOwnerByLane: Array<LaneAffinityPlacement | undefined> = Array(overlapLaneBudget);
  const compactReservationByLane: Array<LaneAffinityPlacement | undefined> =
    Array(overlapLaneBudget);
  const rawOwnerByLane: Array<LaneAffinityKey | undefined> = Array(overlapLaneBudget);
  const rawReservationByLane: Array<LaneAffinityKey | undefined> = Array(overlapLaneBudget);

  const activeLanes: ActiveLane[] = [];
  const availableLaneTree = createAvailableLaneTree(overlapLaneBudget);
  const isLaneAvailable = Array.from({ length: overlapLaneBudget }, () => true);

  /** Appends one otherwise-impossible parent-safe lane and returns its index. */
  const appendParentSafeLane = (): number => {
    const lane = laneStatesByIndex.length;
    laneStatesByIndex.push({ spans: [], lastAppendedSpan: undefined });
    compactOwnerByLane.push(undefined);
    compactReservationByLane.push(undefined);
    rawOwnerByLane.push(undefined);
    rawReservationByLane.push(undefined);
    isLaneAvailable.push(true);
    appendAvailableLaneTreeLane(availableLaneTree);
    return lane;
  };

  for (const timedSpan of timeSortedOrder.timedSpans) {
    const { span, timing } = timedSpan;
    const normalizedTiming = getNormalizedFiniteSpanWindow(timing);
    if (normalizedTiming) {
      releaseEndedBudgetedLanes({
        activeLanes,
        availableLaneTree,
        isLaneAvailable,
        startTimeMs: normalizedTiming.startTimeMs,
      });
    }

    const affinityKey = getLaneAffinityKey?.(span) ?? undefined;
    const affinityPlacement = compactLaneAffinity ? timedSpan.affinityPlacement : undefined;
    const affinityIdentity = compactLaneAffinity ? affinityPlacement : affinityKey;
    const affinityState = affinityKey == null ? undefined : affinityStateByKey.get(affinityKey);
    const affinityPreferredWidth = compactLaneAffinity
      ? affinityPlacement == null
        ? undefined
        : laneAffinityRefinement?.preferredWidthByPlacement.get(affinityPlacement)
      : affinityKey == null
        ? undefined
        : preferredWidthByAffinityKey.get(affinityKey);
    const parentLanePreference = getParentLanePreference({
      span,
      laneAssignments,
      spanByRef,
      getParentSpanRef,
    });
    let assignedLane: number | undefined;
    let assignedLaneReservationPenalty = Number.POSITIVE_INFINITY;
    let assignedLaneOwnershipPenalty = Number.POSITIVE_INFINITY;
    let assignedLaneBandDistance = Number.POSITIVE_INFINITY;

    /** Considers one available in-budget lane for the current timed span. */
    const considerLane = (lane: number): void => {
      const laneState = laneStatesByIndex[lane];
      if (
        !normalizedTiming ||
        !laneState ||
        !isLaneAvailable[lane] ||
        !doesSpanWindowFitInLane(laneState, normalizedTiming)
      ) {
        return;
      }

      const laneReservationOwner = compactLaneAffinity
        ? getActiveLaneAffinityPlacement(compactReservationByLane[lane], normalizedTiming)
        : rawReservationByLane[lane];
      const laneOwner = compactLaneAffinity
        ? getActiveLaneAffinityPlacement(compactOwnerByLane[lane], normalizedTiming)
        : rawOwnerByLane[lane];
      const laneReservationPenalty = getLaneAffinityReservationPenalty(
        affinityIdentity,
        laneReservationOwner,
      );
      const laneOwnershipPenalty = getLaneAffinityOwnershipPenalty(affinityIdentity, laneOwner);
      const laneBandDistance = getLaneAffinityBandDistance(lane, affinityState);
      if (
        assignedLane == null ||
        isLaneAffinityCandidatePreferred({
          lane,
          reservationPenalty: laneReservationPenalty,
          ownershipPenalty: laneOwnershipPenalty,
          bandDistance: laneBandDistance,
          assignedLane,
          assignedReservationPenalty: assignedLaneReservationPenalty,
          assignedOwnershipPenalty: assignedLaneOwnershipPenalty,
          assignedBandDistance: assignedLaneBandDistance,
        })
      ) {
        assignedLane = lane;
        assignedLaneReservationPenalty = laneReservationPenalty;
        assignedLaneOwnershipPenalty = laneOwnershipPenalty;
        assignedLaneBandDistance = laneBandDistance;
      }
    };

    if (normalizedTiming && affinityIdentity != null) {
      const candidateLanes = buildBoundedKahnLaneCandidateIndexes({
        affinityState,
        laneCount: laneStatesByIndex.length,
        minimumLane: parentLanePreference.minimumLane,
      });
      for (const lane of candidateLanes) {
        considerLane(lane);
      }
    }

    if (assignedLane == null) {
      if (!normalizedTiming) {
        assignedLane = Math.min(
          Math.max(0, parentLanePreference.minimumLane),
          laneStatesByIndex.length - 1,
        );
      } else {
        assignedLane = findShallowestAvailableLaneAtOrAfter(
          availableLaneTree,
          parentLanePreference.minimumLane,
        );
        if (assignedLane == null && policies.parentDirection === 'non-upward') {
          assignedLane = appendParentSafeLane();
        }
      }
    }

    if (assignedLane == null) {
      throw new Error('Overlap lane budget unexpectedly had no legal lane.');
    }

    laneAssignments.set(span, assignedLane);
    if (normalizedTiming) {
      isLaneAvailable[assignedLane] = false;
      setAvailableLaneTreeLane(availableLaneTree, assignedLane, false);
      insertSpanIntoLane(laneStatesByIndex[assignedLane]!, normalizedTiming);
      pushActiveLaneHeap(activeLanes, {
        lane: assignedLane,
        endTimeMs: normalizedTiming.endTimeMs,
      });
    }

    if (affinityKey != null) {
      const nextAffinityState = extendLaneAffinityState(
        affinityState,
        assignedLane,
        Math.min(affinityPreferredWidth ?? 1, laneStatesByIndex.length),
      );
      affinityStateByKey.set(affinityKey, nextAffinityState);
      if (compactLaneAffinity) {
        if (affinityPlacement != null && normalizedTiming) {
          if (
            getActiveLaneAffinityPlacement(compactOwnerByLane[assignedLane], normalizedTiming) ==
            null
          ) {
            compactOwnerByLane[assignedLane] = affinityPlacement;
          }
          reserveCompactLaneAffinityHomeBand({
            affinityPlacement,
            affinityReservationByLane: compactReservationByLane,
            affinityState: nextAffinityState,
            candidateWindow: normalizedTiming,
          });
        }
      } else {
        if (rawOwnerByLane[assignedLane] == null) {
          rawOwnerByLane[assignedLane] = affinityKey;
        }
        reserveLaneAffinityHomeBand({
          affinityKey,
          affinityReservationByLane: rawReservationByLane,
          affinityState: nextAffinityState,
        });
      }
    }
  }

  const finalLaneBySpan =
    policies.laneOrderingPolicy === 'compact' && policies.parentDirection === 'allow-upward'
      ? laneAssignments
      : buildPolicyLaneAssignmentsByIsland({
          laneAssignments,
          laneCount: laneStatesByIndex.length,
          spanByRef,
          timedSpans: timeSortedOrder.timedSpans,
          getParentSpanRef,
          getLaneAffinityKey,
          policies,
        });
  let maxLane = -1;
  for (const span of timeSortedOrder.spans) {
    const lane = finalLaneBySpan.get(span) ?? laneAssignments.get(span) ?? 0;
    maxLane = Math.max(maxLane, lane);
    visitAssignment(span, lane);
  }
  return maxLane;
}

/**
 * Assigns lanes strictly by interval overlap, ignoring parent and affinity hints.
 *
 * @remarks
 * Spans are sorted by start time, zero-width windows are normalized to occupy visible time, ended
 * lanes return to a min-heap of reusable lane indexes, and the smallest reusable lane wins. This is
 * the compact interval-partitioning baseline used when vertical structure hints are unnecessary.
 */
export function layoutLanesByOverlap<SpanT extends LaneSpanSource>(
  spans: readonly SpanT[],
  options: Pick<LaneLayoutOptions<SpanT>, 'maxTimeMs'> = {},
): LaneAssignment<SpanT>[] {
  return layoutSortedSpansByOverlap(sortSpansByTimeWithExtents(spans, options));
}

/** Lane options narrowed to one explicit compact-affinity assignment pass. */
type CompactLaneAffinityOptions<SpanT extends LaneSpanSource> = LaneLayoutOptions<SpanT> & {
  /** Enables optional placement refinement for this assignment pass. */
  compactLaneAffinity: true;
  /** Resolves raw affinity keys refined into expiring placements. */
  getLaneAffinityKey: NonNullable<LaneLayoutOptions<SpanT>['getLaneAffinityKey']>;
};

/** Returns whether one lane-assignment pass opted into compact affinity refinement. */
function hasCompactLaneAffinity<SpanT extends LaneSpanSource>(
  options: LaneLayoutOptions<SpanT>,
): options is CompactLaneAffinityOptions<SpanT> {
  return options.compactLaneAffinity === true && options.getLaneAffinityKey != null;
}

/** Resolves optional public lane policies to stable algorithm defaults. */
function resolveLaneLayoutPolicies<SpanT extends LaneSpanSource>(
  options: LaneLayoutOptions<SpanT>,
): ResolvedLaneLayoutPolicies {
  return {
    laneOrderingPolicy:
      options.laneOrderingPolicy == null || options.laneOrderingPolicy === 'legacy'
        ? 'duration-bands'
        : options.laneOrderingPolicy,
    parentDirection: options.parentDirection ?? 'non-upward',
  };
}

/** Maximum local Kahn lane probes kept independent of existing lane count. */
const MAX_KAHN_LOCAL_LANE_PROBES = MAX_LANES_PER_STREAM * 2;

/**
 * Builds the bounded legal-lane probe set used by Kahn assignment.
 *
 * The affinity scorer is deliberately local: it checks the affinity band's own lanes plus a
 * compact window near the parent-imposed minimum lane. When those candidates are unavailable,
 * the fixed-budget available-lane tree supplies a legal fallback without rescanning every lane.
 */
function buildBoundedKahnLaneCandidateIndexes(params: {
  readonly affinityState: LaneAffinityState | undefined;
  readonly laneCount: number;
  readonly minimumLane: number;
}): number[] {
  if (params.laneCount <= params.minimumLane) {
    return [];
  }

  const candidateLanes = new Set<number>();
  const addLane = (lane: number): void => {
    if (lane >= params.minimumLane && lane < params.laneCount) {
      candidateLanes.add(lane);
    }
  };

  const affinityState = params.affinityState;
  if (affinityState) {
    addLane(affinityState.recentLane);
    const homeBandEndLane = affinityState.homeLane + Math.max(1, affinityState.preferredWidth) - 1;
    for (let lane = affinityState.homeLane; lane <= homeBandEndLane; lane += 1) {
      addLane(lane);
    }
  }

  const localLaneEnd = Math.min(params.laneCount, params.minimumLane + MAX_KAHN_LOCAL_LANE_PROBES);
  for (let lane = params.minimumLane; lane < localLaneEnd; lane += 1) {
    addLane(lane);
  }
  return [...candidateLanes];
}

/** Releases finite lanes whose active windows ended before the next chronological span. */
function releaseEndedBudgetedLanes(params: {
  /** Active finite lanes ordered by end time. */
  readonly activeLanes: ActiveLane[];
  /** Search tree containing currently available lane indexes. */
  readonly availableLaneTree: AvailableLaneTree;
  /** Per-lane availability toggled by active finite windows. */
  readonly isLaneAvailable: boolean[];
  /** Start time of the next chronological finite span. */
  readonly startTimeMs: number;
}): void {
  while (true) {
    const activeLane = peekActiveLaneHeap(params.activeLanes);
    if (!activeLane || activeLane.endTimeMs > params.startTimeMs) {
      return;
    }

    const releasedLane = popActiveLaneHeap(params.activeLanes)!.lane;
    params.isLaneAvailable[releasedLane] = true;
    setAvailableLaneTreeLane(params.availableLaneTree, releasedLane, true);
  }
}

/** Builds a tree with every generated lane initially available. */
function createAvailableLaneTree(laneCount: number): AvailableLaneTree {
  let leafOffset = 1;
  while (leafOffset < laneCount) {
    leafOffset *= 2;
  }

  const minimumAvailableLaneByNode = Array<number>(leafOffset * 2).fill(Number.POSITIVE_INFINITY);
  for (let lane = 0; lane < laneCount; lane += 1) {
    minimumAvailableLaneByNode[leafOffset + lane] = lane;
  }
  for (let node = leafOffset - 1; node > 0; node -= 1) {
    minimumAvailableLaneByNode[node] = Math.min(
      minimumAvailableLaneByNode[node * 2] ?? Number.POSITIVE_INFINITY,
      minimumAvailableLaneByNode[node * 2 + 1] ?? Number.POSITIVE_INFINITY,
    );
  }

  return { laneCount, leafOffset, minimumAvailableLaneByNode };
}

/** Appends one available lane to a mutable shallowest-lane search tree. */
function appendAvailableLaneTreeLane(tree: AvailableLaneTree): void {
  const appendedLane = tree.laneCount;
  if (appendedLane < tree.leafOffset) {
    tree.laneCount += 1;
    setAvailableLaneTreeLane(tree, appendedLane, true);
    return;
  }

  const priorAvailability = Array.from({ length: tree.laneCount }, (_, lane) =>
    Number.isFinite(tree.minimumAvailableLaneByNode[tree.leafOffset + lane]),
  );
  const expandedTree = createAvailableLaneTree(tree.laneCount + 1);
  for (let lane = 0; lane < priorAvailability.length; lane += 1) {
    if (!priorAvailability[lane]) {
      setAvailableLaneTreeLane(expandedTree, lane, false);
    }
  }
  tree.laneCount = expandedTree.laneCount;
  tree.leafOffset = expandedTree.leafOffset;
  tree.minimumAvailableLaneByNode = expandedTree.minimumAvailableLaneByNode;
}

/** Marks one generated lane available or occupied in the shallowest-lane search tree. */
function setAvailableLaneTreeLane(tree: AvailableLaneTree, lane: number, available: boolean): void {
  if (lane < 0 || lane >= tree.laneCount) {
    return;
  }

  let node = tree.leafOffset + lane;
  tree.minimumAvailableLaneByNode[node] = available ? lane : Number.POSITIVE_INFINITY;
  while (node > 1) {
    node = Math.floor(node / 2);
    tree.minimumAvailableLaneByNode[node] = Math.min(
      tree.minimumAvailableLaneByNode[node * 2] ?? Number.POSITIVE_INFINITY,
      tree.minimumAvailableLaneByNode[node * 2 + 1] ?? Number.POSITIVE_INFINITY,
    );
  }
}

/** Returns the shallowest available lane at or deeper than one soft parent-depth floor. */
function findShallowestAvailableLaneAtOrAfter(
  tree: AvailableLaneTree,
  minimumLane: number,
): number | undefined {
  const normalizedMinimumLane = Math.max(0, minimumLane);
  if (normalizedMinimumLane >= tree.laneCount) {
    return undefined;
  }

  let leftNode = tree.leafOffset + normalizedMinimumLane;
  let rightNode = tree.leafOffset + tree.laneCount;
  let shallowestAvailableLane = Number.POSITIVE_INFINITY;
  while (leftNode < rightNode) {
    if (leftNode % 2 === 1) {
      shallowestAvailableLane = Math.min(
        shallowestAvailableLane,
        tree.minimumAvailableLaneByNode[leftNode] ?? Number.POSITIVE_INFINITY,
      );
      leftNode += 1;
    }
    if (rightNode % 2 === 1) {
      rightNode -= 1;
      shallowestAvailableLane = Math.min(
        shallowestAvailableLane,
        tree.minimumAvailableLaneByNode[rightNode] ?? Number.POSITIVE_INFINITY,
      );
    }
    leftNode = Math.floor(leftNode / 2);
    rightNode = Math.floor(rightNode / 2);
  }

  return Number.isFinite(shallowestAvailableLane) ? shallowestAvailableLane : undefined;
}

/** Returns hard and preferred lane floors implied by one already-assigned explicit parent. */
function getParentLanePreference<SpanT extends LaneSpanSource>(params: {
  /** Child span being assigned. */
  readonly span: SpanT;
  /** Assignments produced so far in chronological order. */
  readonly laneAssignments: ReadonlyMap<SpanT, number>;
  /** Visible span lookup keyed by canonical runtime span ref. */
  readonly spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Optional callback resolving one explicit parent ref. */
  readonly getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
}): ParentLanePreference {
  const parentRef = params.getParentSpanRef?.(params.span);
  if (parentRef == null) {
    return { minimumLane: 0 };
  }
  const parent = params.spanByRef.get(parentRef);
  if (!parent || parent === params.span) {
    return { minimumLane: 0 };
  }
  const parentLane = params.laneAssignments.get(parent);
  return parentLane == null ? { minimumLane: 0 } : { minimumLane: parentLane };
}

/**
 * Builds policy-ordered generated lanes independently inside each overlap-connected time island.
 *
 * @remarks
 * A global lane permutation lets one long span displace unrelated later bursts. Finite islands are
 * time-disjoint, so each can reuse shallow target rows independently while keeping each source lane
 * as an unsplit remapping atom. The selected ordering policy chooses duration or affinity blocks,
 * while explicit parent edges remain the only hint that may grow height.
 */
function buildPolicyLaneAssignmentsByIsland<SpanT extends LaneSpanSource>(params: {
  /** Assigned source lane index for each span before island-local vertical renumbering. */
  readonly laneAssignments: ReadonlyMap<SpanT, number>;
  /** Generated lane count after any parent-direction-only expansion. */
  readonly laneCount: number;
  /** Visible span lookup keyed by canonical runtime span ref. */
  readonly spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Time-sorted spans with resolved timing extents. */
  readonly timedSpans: readonly TimedSpan<SpanT>[];
  /** Optional callback resolving one explicit parent ref. */
  readonly getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
  /** Optional callback resolving one recurring lane-affinity key. */
  readonly getLaneAffinityKey?: (span: SpanT) => LaneAffinityKey | null | undefined;
  /** Resolved ordering and parent-direction policies for this assignment pass. */
  readonly policies: ResolvedLaneLayoutPolicies;
}): Map<SpanT, number> {
  const finalLaneBySpan = new Map<SpanT, number>();
  for (const { span, timing } of params.timedSpans) {
    if (!getNormalizedFiniteSpanWindow(timing)) {
      finalLaneBySpan.set(span, params.laneAssignments.get(span) ?? 0);
    }
  }

  const islands = buildOverlapConnectedLaneIslands(params.timedSpans);
  const islandBySpan = new Map<SpanT, OverlapConnectedLaneIsland<SpanT>>();
  for (const island of islands) {
    for (const { span } of island.timedSpans) {
      islandBySpan.set(span, island);
    }
  }
  const orderedIslands = orderLaneIslandsByParentHints({
    islands,
    islandBySpan,
    spanByRef: params.spanByRef,
    getParentSpanRef: params.getParentSpanRef,
  });
  const crossIslandParentSourceLanesByIsland = buildCrossIslandParentSourceLanesByIsland({
    timedSpans: params.timedSpans,
    islandBySpan,
    laneAssignments: params.laneAssignments,
    spanByRef: params.spanByRef,
    getParentSpanRef: params.getParentSpanRef,
  });

  const affinityHomeLaneByKey = new Map<LaneAffinityKey, number>();
  let availableTargetLaneCount = params.laneCount;
  for (const island of orderedIslands) {
    extendInitialAffinityHomeLaneByKey({
      timedSpans: island.timedSpans,
      laneAssignments: params.laneAssignments,
      getLaneAffinityKey: params.getLaneAffinityKey,
      affinityHomeLaneByKey,
    });
    availableTargetLaneCount = Math.max(
      availableTargetLaneCount,
      buildPolicyIslandLaneAssignments({
        island,
        islandBySpan,
        laneAssignments: params.laneAssignments,
        laneCount: availableTargetLaneCount,
        spanByRef: params.spanByRef,
        finalLaneBySpan,
        getParentSpanRef: params.getParentSpanRef,
        getLaneAffinityKey: params.getLaneAffinityKey,
        affinityHomeLaneByKey,
        crossIslandParentSourceLanes:
          crossIslandParentSourceLanesByIsland.get(island) ?? new Set<number>(),
        policies: params.policies,
      }),
    );
  }
  return finalLaneBySpan;
}

/** Finds source lanes whose parent spans constrain a later disconnected time island. */
function buildCrossIslandParentSourceLanesByIsland<SpanT extends LaneSpanSource>(params: {
  /** Time-sorted finite and non-finite spans that may carry parent hints. */
  readonly timedSpans: readonly TimedSpan<SpanT>[];
  /** Finite island lookup for every span participating in island-local remapping. */
  readonly islandBySpan: ReadonlyMap<SpanT, OverlapConnectedLaneIsland<SpanT>>;
  /** Budgeted chronological lane assignment for each source span. */
  readonly laneAssignments: ReadonlyMap<SpanT, number>;
  /** Visible span lookup keyed by canonical runtime span ref. */
  readonly spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Optional callback resolving one explicit parent ref. */
  readonly getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
}): Map<OverlapConnectedLaneIsland<SpanT>, Set<number>> {
  const parentSourceLanesByIsland = new Map<OverlapConnectedLaneIsland<SpanT>, Set<number>>();
  if (!params.getParentSpanRef) {
    return parentSourceLanesByIsland;
  }
  for (const { span } of params.timedSpans) {
    const childIsland = params.islandBySpan.get(span);
    const parentRef = params.getParentSpanRef(span);
    const parent = parentRef == null ? undefined : params.spanByRef.get(parentRef);
    const parentIsland = parent == null ? undefined : params.islandBySpan.get(parent);
    if (!childIsland || !parentIsland || parentIsland === childIsland || parent == null) {
      continue;
    }
    const parentSourceLane = params.laneAssignments.get(parent);
    if (parentSourceLane == null) {
      continue;
    }
    const parentSourceLanes = parentSourceLanesByIsland.get(parentIsland) ?? new Set<number>();
    parentSourceLanes.add(parentSourceLane);
    parentSourceLanesByIsland.set(parentIsland, parentSourceLanes);
  }
  return parentSourceLanesByIsland;
}

/**
 * Extends soft recurring homes for one island from the budgeted assignment.
 *
 * @remarks
 * The chronological pass has already grouped active recurring work inside the exact overlap
 * budget. Seeding only the island currently being remapped keeps repeated short bands together
 * without letting later appended islands retroactively move earlier rows. Band-level duration
 * priority can still move a much longer root above that band.
 */
function extendInitialAffinityHomeLaneByKey<SpanT extends LaneSpanSource>(params: {
  /** Time-sorted spans whose optional affinity keys establish soft homes. */
  readonly timedSpans: readonly TimedSpan<SpanT>[];
  /** Budgeted chronological lane assignment used as the initial home source. */
  readonly laneAssignments: ReadonlyMap<SpanT, number>;
  /** Optional callback resolving one recurring lane-affinity key. */
  readonly getLaneAffinityKey?: (span: SpanT) => LaneAffinityKey | null | undefined;
  /** Mutable recurring homes established by previously remapped islands. */
  readonly affinityHomeLaneByKey: Map<LaneAffinityKey, number>;
}): void {
  if (!params.getLaneAffinityKey) {
    return;
  }
  for (const { span } of params.timedSpans) {
    const affinityKey = params.getLaneAffinityKey(span);
    const sourceLane = params.laneAssignments.get(span);
    if (affinityKey == null || sourceLane == null) {
      continue;
    }
    params.affinityHomeLaneByKey.set(
      affinityKey,
      Math.min(params.affinityHomeLaneByKey.get(affinityKey) ?? sourceLane, sourceLane),
    );
  }
}

/** Fixed leader-relative duration ratio used to avoid transitive duration-band chaining. */
const DURATION_BAND_RATIO = 2;

/** Builds one source-lane atom for every lane used by a finite overlap island. */
function buildIslandLaneAtoms<SpanT extends LaneSpanSource>(params: {
  /** Finite overlap-connected island whose lanes become movable atoms. */
  readonly island: OverlapConnectedLaneIsland<SpanT>;
  /** Budgeted chronological lane assignment for each source span. */
  readonly laneAssignments: ReadonlyMap<SpanT, number>;
  /** Optional callback resolving one recurring lane-affinity key. */
  readonly getLaneAffinityKey?: (span: SpanT) => LaneAffinityKey | null | undefined;
}): IslandLaneAtom[] {
  const mutableAtomBySourceLane = new Map<
    number,
    {
      windows: SpanWindow[];
      maxDurationMs: number;
      totalDurationMs: number;
      affinityKeys: Set<LaneAffinityKey>;
    }
  >();
  for (const { span, timing } of params.island.timedSpans) {
    const sourceLane = params.laneAssignments.get(span) ?? 0;
    const atom = mutableAtomBySourceLane.get(sourceLane) ?? {
      windows: [],
      maxDurationMs: 0,
      totalDurationMs: 0,
      affinityKeys: new Set<LaneAffinityKey>(),
    };
    const normalizedTiming = getNormalizedFiniteSpanWindow(timing);
    if (normalizedTiming) {
      const durationMs = normalizedTiming.endTimeMs - normalizedTiming.startTimeMs;
      atom.windows.push(normalizedTiming);
      atom.maxDurationMs = Math.max(atom.maxDurationMs, durationMs);
      atom.totalDurationMs += durationMs;
    }
    const affinityKey = params.getLaneAffinityKey?.(span);
    if (affinityKey != null) {
      atom.affinityKeys.add(affinityKey);
    }
    mutableAtomBySourceLane.set(sourceLane, atom);
  }
  return [...mutableAtomBySourceLane].map(([sourceLane, atom]) => ({
    sourceLane,
    windows: atom.windows,
    maxDurationMs: atom.maxDurationMs,
    totalDurationMs: atom.totalDurationMs,
    affinityKeys: atom.affinityKeys,
  }));
}

/** Builds longest-first, leader-relative duration strata without adjacent-band chaining. */
function buildIslandDurationStrata(laneAtoms: readonly IslandLaneAtom[]): IslandDurationStratum[] {
  const remainingAtoms = [...laneAtoms].sort(compareIslandLaneAtomsByDuration);
  const strata: IslandDurationStratum[] = [];
  while (remainingAtoms.length > 0) {
    const leaderDurationMs = remainingAtoms[0]?.maxDurationMs ?? 0;
    const minimumDurationMs = leaderDurationMs / DURATION_BAND_RATIO;
    const sourceLanes: number[] = [];
    const nextRemainingAtoms: IslandLaneAtom[] = [];
    for (const laneAtom of remainingAtoms) {
      if (laneAtom.maxDurationMs >= minimumDurationMs) {
        sourceLanes.push(laneAtom.sourceLane);
      } else {
        nextRemainingAtoms.push(laneAtom);
      }
    }
    sourceLanes.sort((left, right) => left - right);
    strata.push({
      index: strata.length,
      leaderDurationMs,
      sourceLanes,
    });
    remainingAtoms.splice(0, remainingAtoms.length, ...nextRemainingAtoms);
  }
  return strata;
}

/** Builds policy-specific contiguous lane blocks for one overlap-connected island. */
function buildIslandLaneBlocks(params: {
  /** Movable source-lane atoms for this island. */
  readonly laneAtoms: readonly IslandLaneAtom[];
  /** Soft recurring target homes established by earlier islands. */
  readonly affinityHomeLaneByKey: ReadonlyMap<LaneAffinityKey, number>;
  /** Source lanes whose parent spans constrain a later disconnected time island. */
  readonly crossIslandParentSourceLanes: ReadonlySet<number>;
  /** Ordering policy deciding whether duration or affinity is primary. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
}): IslandLaneBlock[] {
  const laneAtomBySourceLane = new Map(
    params.laneAtoms.map((laneAtom) => [laneAtom.sourceLane, laneAtom] as const),
  );
  if (params.laneOrderingPolicy === 'compact') {
    return [...params.laneAtoms]
      .sort((left, right) => left.sourceLane - right.sourceLane)
      .map((laneAtom) =>
        buildIslandLaneBlock({
          sourceLanes: [laneAtom.sourceLane],
          durationStratumIndex: 0,
          laneAtomBySourceLane,
          affinityHomeLaneByKey: params.affinityHomeLaneByKey,
          crossIslandParentSourceLanes: params.crossIslandParentSourceLanes,
        }),
      );
  }

  const durationStrata = buildIslandDurationStrata(params.laneAtoms);
  if (params.laneOrderingPolicy === 'duration-bands') {
    return durationStrata
      .flatMap((durationStratum) =>
        buildAffinityConnectedSourceLaneGroups({
          sourceLanes: durationStratum.sourceLanes,
          laneAtomBySourceLane,
        }).map((sourceLanes) =>
          buildIslandLaneBlock({
            sourceLanes,
            durationStratumIndex: durationStratum.index,
            laneAtomBySourceLane,
            affinityHomeLaneByKey: params.affinityHomeLaneByKey,
            crossIslandParentSourceLanes: params.crossIslandParentSourceLanes,
          }),
        ),
      )
      .sort((left, right) => compareIslandLaneBlocks(left, right, params.laneOrderingPolicy));
  }

  const sourceLanes = params.laneAtoms.map((laneAtom) => laneAtom.sourceLane);
  return buildAffinityConnectedSourceLaneGroups({
    sourceLanes,
    laneAtomBySourceLane,
  })
    .map((groupSourceLanes) =>
      buildIslandLaneBlock({
        sourceLanes: groupSourceLanes,
        durationStratumIndex: 0,
        laneAtomBySourceLane,
        affinityHomeLaneByKey: params.affinityHomeLaneByKey,
        crossIslandParentSourceLanes: params.crossIslandParentSourceLanes,
      }),
    )
    .sort((left, right) => compareIslandLaneBlocks(left, right, params.laneOrderingPolicy));
}

/** Groups source lanes that share any affinity key, leaving unkeyed lanes as singletons. */
function buildAffinityConnectedSourceLaneGroups(params: {
  /** Candidate source lanes that may be joined into one band. */
  readonly sourceLanes: readonly number[];
  /** Source-lane atoms carrying optional affinity keys. */
  readonly laneAtomBySourceLane: ReadonlyMap<number, IslandLaneAtom>;
}): number[][] {
  const rootBySourceLane = new Map<number, number>();
  const firstSourceLaneByAffinityKey = new Map<LaneAffinityKey, number>();
  for (const sourceLane of params.sourceLanes) {
    rootBySourceLane.set(sourceLane, sourceLane);
    const laneAtom = params.laneAtomBySourceLane.get(sourceLane);
    for (const affinityKey of laneAtom?.affinityKeys ?? []) {
      const firstSourceLane = firstSourceLaneByAffinityKey.get(affinityKey);
      if (firstSourceLane == null) {
        firstSourceLaneByAffinityKey.set(affinityKey, sourceLane);
      } else {
        unionSourceLaneGroups(rootBySourceLane, firstSourceLane, sourceLane);
      }
    }
  }

  const sourceLanesByRoot = new Map<number, number[]>();
  for (const sourceLane of params.sourceLanes) {
    const rootLane = findSourceLaneGroupRoot(rootBySourceLane, sourceLane);
    const groupSourceLanes = sourceLanesByRoot.get(rootLane) ?? [];
    groupSourceLanes.push(sourceLane);
    sourceLanesByRoot.set(rootLane, groupSourceLanes);
  }
  return [...sourceLanesByRoot.values()].map((sourceLanes) =>
    sourceLanes.sort((left, right) => left - right),
  );
}

/** Builds one block summary from a contiguous candidate source-lane group. */
function buildIslandLaneBlock(params: {
  /** Source lanes owned by this block. */
  readonly sourceLanes: readonly number[];
  /** Duration stratum that owns this block. */
  readonly durationStratumIndex: number;
  /** Source-lane atoms used to summarize duration and affinity. */
  readonly laneAtomBySourceLane: ReadonlyMap<number, IslandLaneAtom>;
  /** Soft recurring target homes established by earlier islands. */
  readonly affinityHomeLaneByKey: ReadonlyMap<LaneAffinityKey, number>;
  /** Source lanes whose parent spans constrain a later disconnected time island. */
  readonly crossIslandParentSourceLanes: ReadonlySet<number>;
}): IslandLaneBlock {
  let maxDurationMs = 0;
  let totalDurationMs = 0;
  let affinityHomeLane = Number.POSITIVE_INFINITY;
  let hasAffinityKey = false;
  let hasCrossIslandParent = false;
  let firstSourceLane = Number.POSITIVE_INFINITY;
  for (const sourceLane of params.sourceLanes) {
    const laneAtom = params.laneAtomBySourceLane.get(sourceLane);
    if (!laneAtom) {
      continue;
    }
    hasCrossIslandParent ||= params.crossIslandParentSourceLanes.has(sourceLane);
    firstSourceLane = Math.min(firstSourceLane, sourceLane);
    maxDurationMs = Math.max(maxDurationMs, laneAtom.maxDurationMs);
    totalDurationMs += laneAtom.totalDurationMs;
    for (const affinityKey of laneAtom.affinityKeys) {
      hasAffinityKey = true;
      affinityHomeLane = Math.min(
        affinityHomeLane,
        params.affinityHomeLaneByKey.get(affinityKey) ?? Number.POSITIVE_INFINITY,
      );
    }
  }
  return {
    sourceLanes: [...params.sourceLanes],
    hasCrossIslandParent,
    durationStratumIndex: params.durationStratumIndex,
    maxDurationMs,
    totalDurationMs,
    affinityHomeLane,
    hasAffinityKey,
    firstSourceLane: Number.isFinite(firstSourceLane) ? firstSourceLane : 0,
  };
}

/** Returns the deterministic union-find root for one source lane group. */
function findSourceLaneGroupRoot(
  rootBySourceLane: Map<number, number>,
  sourceLane: number,
): number {
  let rootLane = rootBySourceLane.get(sourceLane) ?? sourceLane;
  const visitedLanes: number[] = [];
  while ((rootBySourceLane.get(rootLane) ?? rootLane) !== rootLane) {
    visitedLanes.push(rootLane);
    rootLane = rootBySourceLane.get(rootLane) ?? rootLane;
  }
  for (const visitedLane of visitedLanes) {
    rootBySourceLane.set(visitedLane, rootLane);
  }
  return rootLane;
}

/** Unions two source lanes into one deterministic affinity group. */
function unionSourceLaneGroups(
  rootBySourceLane: Map<number, number>,
  leftLane: number,
  rightLane: number,
): void {
  const leftRootLane = findSourceLaneGroupRoot(rootBySourceLane, leftLane);
  const rightRootLane = findSourceLaneGroupRoot(rootBySourceLane, rightLane);
  if (leftRootLane === rightRootLane) {
    return;
  }
  const rootLane = Math.min(leftRootLane, rightRootLane);
  rootBySourceLane.set(Math.max(leftRootLane, rightRootLane), rootLane);
}

/** Splits sorted finite spans into transitively overlap-connected time islands. */
function buildOverlapConnectedLaneIslands<SpanT extends LaneSpanSource>(
  timedSpans: readonly TimedSpan<SpanT>[],
): OverlapConnectedLaneIsland<SpanT>[] {
  const islands: OverlapConnectedLaneIsland<SpanT>[] = [];
  let currentIsland: OverlapConnectedLaneIsland<SpanT> | undefined;
  for (const timedSpan of timedSpans) {
    const normalizedTiming = getNormalizedFiniteSpanWindow(timedSpan.timing);
    if (!normalizedTiming) {
      continue;
    }
    if (!currentIsland || normalizedTiming.startTimeMs >= currentIsland.endTimeMs) {
      currentIsland = {
        timedSpans: [timedSpan],
        endTimeMs: normalizedTiming.endTimeMs,
      };
      islands.push(currentIsland);
      continue;
    }
    currentIsland.timedSpans.push(timedSpan);
    currentIsland.endTimeMs = Math.max(currentIsland.endTimeMs, normalizedTiming.endTimeMs);
  }
  return islands;
}

/** Orders disconnected islands so cross-island parent floors are available before children. */
function orderLaneIslandsByParentHints<SpanT extends LaneSpanSource>(params: {
  /** Finite overlap-connected islands in chronological order. */
  readonly islands: readonly OverlapConnectedLaneIsland<SpanT>[];
  /** Island lookup for every finite span. */
  readonly islandBySpan: ReadonlyMap<SpanT, OverlapConnectedLaneIsland<SpanT>>;
  /** Visible span lookup keyed by canonical runtime span ref. */
  readonly spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Optional callback resolving one explicit parent ref. */
  readonly getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
}): OverlapConnectedLaneIsland<SpanT>[] {
  if (!params.getParentSpanRef || params.islands.length <= 1) {
    return [...params.islands];
  }

  const islandIndexByIsland = new Map<OverlapConnectedLaneIsland<SpanT>, number>();
  params.islands.forEach((island, islandIndex) => {
    islandIndexByIsland.set(island, islandIndex);
  });
  const childIslandIndexesByParentIslandIndex = Array.from(
    { length: params.islands.length },
    () => new Set<number>(),
  );
  const indegreeByIslandIndex = Array.from({ length: params.islands.length }, () => 0);
  for (const island of params.islands) {
    for (const { span } of island.timedSpans) {
      const parentRef: SpanRef | null | undefined = params.getParentSpanRef(span);
      const parent: SpanT | undefined =
        parentRef == null ? undefined : params.spanByRef.get(parentRef);
      const parentIsland = parent == null ? undefined : params.islandBySpan.get(parent);
      if (!parentIsland || parentIsland === island) {
        continue;
      }
      const parentIslandIndex = islandIndexByIsland.get(parentIsland);
      const childIslandIndex = islandIndexByIsland.get(island);
      if (parentIslandIndex == null || childIslandIndex == null) {
        continue;
      }
      const childIslandIndexes =
        childIslandIndexesByParentIslandIndex[parentIslandIndex] ?? new Set<number>();
      if (!childIslandIndexes.has(childIslandIndex)) {
        childIslandIndexes.add(childIslandIndex);
        childIslandIndexesByParentIslandIndex[parentIslandIndex] = childIslandIndexes;
        indegreeByIslandIndex[childIslandIndex] =
          (indegreeByIslandIndex[childIslandIndex] ?? 0) + 1;
      }
    }
  }

  const readyIslandIndexes: number[] = [];
  for (let islandIndex = 0; islandIndex < params.islands.length; islandIndex += 1) {
    if ((indegreeByIslandIndex[islandIndex] ?? 0) === 0) {
      pushNumberHeap(readyIslandIndexes, islandIndex);
    }
  }
  const orderedIslands: OverlapConnectedLaneIsland<SpanT>[] = [];
  while (readyIslandIndexes.length > 0) {
    const islandIndex = popNumberHeap(readyIslandIndexes);
    if (islandIndex == null) {
      break;
    }
    const island = params.islands[islandIndex];
    if (!island) {
      continue;
    }
    orderedIslands.push(island);
    for (const childIslandIndex of childIslandIndexesByParentIslandIndex[islandIndex] ?? []) {
      indegreeByIslandIndex[childIslandIndex] = (indegreeByIslandIndex[childIslandIndex] ?? 0) - 1;
      if (indegreeByIslandIndex[childIslandIndex] === 0) {
        pushNumberHeap(readyIslandIndexes, childIslandIndex);
      }
    }
  }
  return orderedIslands.length === params.islands.length ? orderedIslands : [...params.islands];
}

/**
 * Assigns one overlap-connected island to shallow target lanes under the selected policies.
 *
 * @returns One past the largest target lane used by this island.
 */
function buildPolicyIslandLaneAssignments<SpanT extends LaneSpanSource>(params: {
  /** Finite overlap-connected island being remapped. */
  readonly island: OverlapConnectedLaneIsland<SpanT>;
  /** Island lookup for deciding whether one parent edge is local or disjoint. */
  readonly islandBySpan: ReadonlyMap<SpanT, OverlapConnectedLaneIsland<SpanT>>;
  /** Assigned source lane index for each span before island-local renumbering. */
  readonly laneAssignments: ReadonlyMap<SpanT, number>;
  /** Number of currently available rendered target lanes. */
  readonly laneCount: number;
  /** Visible span lookup keyed by canonical runtime span ref. */
  readonly spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Final rendered lanes already chosen for earlier islands. */
  readonly finalLaneBySpan: Map<SpanT, number>;
  /** Optional callback resolving one explicit parent ref. */
  readonly getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
  /** Optional callback resolving one recurring lane-affinity key. */
  readonly getLaneAffinityKey?: (span: SpanT) => LaneAffinityKey | null | undefined;
  /**
   * Shallowest target lane previously won by each recurring affinity key.
   *
   * This is intentionally a soft ordering hint and never creates extra row height.
   */
  readonly affinityHomeLaneByKey: Map<LaneAffinityKey, number>;
  /** Source lanes whose parent spans constrain a later disconnected time island. */
  readonly crossIslandParentSourceLanes: ReadonlySet<number>;
  /** Resolved ordering and parent-direction policies for this assignment pass. */
  readonly policies: ResolvedLaneLayoutPolicies;
}): number {
  const laneAtoms = buildIslandLaneAtoms({
    island: params.island,
    laneAssignments: params.laneAssignments,
    getLaneAffinityKey: params.getLaneAffinityKey,
  });
  const sourceLanes = laneAtoms
    .map((laneAtom) => laneAtom.sourceLane)
    .sort((left, right) => left - right);
  const laneBlocks = buildIslandLaneBlocks({
    laneAtoms,
    affinityHomeLaneByKey: params.affinityHomeLaneByKey,
    crossIslandParentSourceLanes: params.crossIslandParentSourceLanes,
    laneOrderingPolicy: params.policies.laneOrderingPolicy,
  });
  const childLanesByParentLane = new Map<number, Set<number>>();
  const parentLanesByChildLane = new Map<number, Set<number>>();
  const minimumTargetLaneBySourceLane = new Map<number, number>();
  if (params.getParentSpanRef) {
    for (const { span } of params.island.timedSpans) {
      const parentRef: SpanRef | null | undefined = params.getParentSpanRef(span);
      const parent: SpanT | undefined =
        parentRef == null ? undefined : params.spanByRef.get(parentRef);
      if (!parent || parent === span) {
        continue;
      }
      const childSourceLane = params.laneAssignments.get(span);
      const parentSourceLane = params.laneAssignments.get(parent);
      if (childSourceLane == null || parentSourceLane == null) {
        continue;
      }
      if (params.islandBySpan.get(parent) === params.island) {
        if (parentSourceLane === childSourceLane) {
          continue;
        }
        const childLanes = childLanesByParentLane.get(parentSourceLane) ?? new Set<number>();
        if (!childLanes.has(childSourceLane)) {
          childLanes.add(childSourceLane);
          childLanesByParentLane.set(parentSourceLane, childLanes);
          const parentLanes = parentLanesByChildLane.get(childSourceLane) ?? new Set<number>();
          parentLanes.add(parentSourceLane);
          parentLanesByChildLane.set(childSourceLane, parentLanes);
        }
        continue;
      }
      const parentTargetLane = params.finalLaneBySpan.get(parent);
      if (parentTargetLane != null) {
        minimumTargetLaneBySourceLane.set(
          childSourceLane,
          Math.max(minimumTargetLaneBySourceLane.get(childSourceLane) ?? 0, parentTargetLane),
        );
      }
    }
  }

  const orderedSourceLanes = buildPolicyIslandLaneOrder({
    sourceLanes,
    laneBlocks,
    childLanesByParentLane,
    laneOrderingPolicy: params.policies.laneOrderingPolicy,
    enforceParentDirection: params.policies.parentDirection === 'non-upward',
  });
  if (!orderedSourceLanes) {
    return buildParentSafePolicyIslandSpanAssignments({
      island: params.island,
      laneAssignments: params.laneAssignments,
      laneCount: params.laneCount,
      spanByRef: params.spanByRef,
      finalLaneBySpan: params.finalLaneBySpan,
      getParentSpanRef: params.getParentSpanRef,
      getLaneAffinityKey: params.getLaneAffinityKey,
      affinityHomeLaneByKey: params.affinityHomeLaneByKey,
      laneBlocks,
      laneOrderingPolicy: params.policies.laneOrderingPolicy,
    });
  }

  const laneAtomBySourceLane = new Map(
    laneAtoms.map((laneAtom) => [laneAtom.sourceLane, laneAtom] as const),
  );
  const nextOccupiedTargetLane = new Map<number, number>();
  let islandTargetLaneCount = params.laneCount;
  const targetLaneBySourceLane = new Map<number, number>();
  for (const sourceLane of orderedSourceLanes) {
    let minimumTargetLane = minimumTargetLaneBySourceLane.get(sourceLane) ?? 0;
    for (const parentSourceLane of parentLanesByChildLane.get(sourceLane) ?? []) {
      const parentTargetLane = targetLaneBySourceLane.get(parentSourceLane);
      if (parentTargetLane != null) {
        /*
         * This first pass keeps every source atom on a unique target lane. The follow-up
         * compaction pass can safely reuse the parent's lane when the actual windows do not
         * overlap, so reserving one deeper lane here keeps the dense common path linear.
         */
        minimumTargetLane = Math.max(minimumTargetLane, parentTargetLane + 1);
      }
    }

    const targetLane = findNextAvailableTargetLane(nextOccupiedTargetLane, minimumTargetLane);
    occupyTargetLane(nextOccupiedTargetLane, targetLane);
    islandTargetLaneCount = Math.max(islandTargetLaneCount, targetLane + 1);
    targetLaneBySourceLane.set(sourceLane, targetLane);
  }

  const targetLaneStatesByIndex = createEmptyLaneWindowStates(islandTargetLaneCount);
  for (const laneAtom of laneAtoms) {
    const targetLane = targetLaneBySourceLane.get(laneAtom.sourceLane);
    if (targetLane != null) {
      insertSpanWindowsIntoLane(targetLaneStatesByIndex[targetLane]!, laneAtom.windows);
    }
  }

  /*
   * The one-to-one pass above keeps dense overlapping batches linear. Only lanes beyond the
   * island's true overlap width can contribute avoidable height, so probe those sparse extras for
   * time-compatible shallower rows. This is where disjoint children can reuse a parent-remapped
   * lane without rescanning every dense in-budget atom.
   */
  const islandOverlapLaneBudget =
    visitSortedSpanLaneAssignmentsByOverlap(params.island.timedSpans, () => {}) + 1;
  for (const sourceLane of orderedSourceLanes) {
    const currentTargetLane = targetLaneBySourceLane.get(sourceLane);
    const laneAtom = laneAtomBySourceLane.get(sourceLane);
    if (currentTargetLane == null || !laneAtom || currentTargetLane < islandOverlapLaneBudget) {
      continue;
    }

    let minimumTargetLane = minimumTargetLaneBySourceLane.get(sourceLane) ?? 0;
    for (const parentSourceLane of parentLanesByChildLane.get(sourceLane) ?? []) {
      const parentTargetLane = targetLaneBySourceLane.get(parentSourceLane);
      if (parentTargetLane != null) {
        minimumTargetLane = Math.max(minimumTargetLane, parentTargetLane);
      }
    }

    removeSpanWindowsFromLane(targetLaneStatesByIndex[currentTargetLane]!, laneAtom.windows);
    const compactedTargetLane = findCompatibleTargetLane({
      laneStatesByIndex: targetLaneStatesByIndex,
      windows: laneAtom.windows,
      minimumLane: minimumTargetLane,
      maximumLaneExclusive: currentTargetLane,
    });
    const nextTargetLane = compactedTargetLane ?? currentTargetLane;
    insertSpanWindowsIntoLane(targetLaneStatesByIndex[nextTargetLane]!, laneAtom.windows);
    targetLaneBySourceLane.set(sourceLane, nextTargetLane);
  }
  islandTargetLaneCount = params.laneCount;
  for (const targetLane of targetLaneBySourceLane.values()) {
    islandTargetLaneCount = Math.max(islandTargetLaneCount, targetLane + 1);
  }

  for (const { span } of params.island.timedSpans) {
    const sourceLane = params.laneAssignments.get(span) ?? 0;
    params.finalLaneBySpan.set(span, targetLaneBySourceLane.get(sourceLane) ?? sourceLane);
  }
  for (const laneAtom of laneAtoms) {
    const targetLane = targetLaneBySourceLane.get(laneAtom.sourceLane);
    if (targetLane == null) {
      continue;
    }
    for (const affinityKey of laneAtom.affinityKeys) {
      params.affinityHomeLaneByKey.set(
        affinityKey,
        Math.min(params.affinityHomeLaneByKey.get(affinityKey) ?? targetLane, targetLane),
      );
    }
  }

  return islandTargetLaneCount;
}

/**
 * Returns one policy-ranked source-lane order, preserving blocks when parent edges allow it.
 *
 * @returns Null when source-lane reuse collapses an otherwise valid span hierarchy into a cycle.
 */
function buildPolicyIslandLaneOrder(params: {
  /** Source lanes used by one overlap-connected island. */
  readonly sourceLanes: readonly number[];
  /** Candidate contiguous blocks ordered by the selected policy. */
  readonly laneBlocks: readonly IslandLaneBlock[];
  /** Local child source lanes keyed by parent source lane. */
  readonly childLanesByParentLane: ReadonlyMap<number, ReadonlySet<number>>;
  /** Ordering policy used for block and lane tie-breaking. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
  /** Whether parent edges must constrain the final lane order. */
  readonly enforceParentDirection: boolean;
}): number[] | null {
  const sortedBlocks = [...params.laneBlocks].sort((left, right) =>
    compareIslandLaneBlocks(left, right, params.laneOrderingPolicy),
  );
  if (!params.enforceParentDirection || params.childLanesByParentLane.size === 0) {
    return sortedBlocks.flatMap((laneBlock) => laneBlock.sourceLanes);
  }
  const blockBySourceLane = buildIslandLaneBlockLookup(sortedBlocks);

  const orderedBlocks = buildParentSafeLaneBlockOrder({
    laneBlocks: sortedBlocks,
    blockBySourceLane,
    childLanesByParentLane: params.childLanesByParentLane,
    laneOrderingPolicy: params.laneOrderingPolicy,
  });
  if (orderedBlocks) {
    const orderedSourceLanes: number[] = [];
    for (const laneBlock of orderedBlocks) {
      if (laneBlock.sourceLanes.length <= 1) {
        orderedSourceLanes.push(...laneBlock.sourceLanes);
        continue;
      }
      const orderedBlockSourceLanes = buildParentSafeSourceLaneOrder({
        sourceLanes: laneBlock.sourceLanes,
        childLanesByParentLane: params.childLanesByParentLane,
        blockBySourceLane,
        laneOrderingPolicy: params.laneOrderingPolicy,
      });
      if (!orderedBlockSourceLanes) {
        return null;
      }
      orderedSourceLanes.push(...orderedBlockSourceLanes);
    }
    return orderedSourceLanes;
  }

  return buildParentSafeSourceLaneOrder({
    sourceLanes: params.sourceLanes,
    childLanesByParentLane: params.childLanesByParentLane,
    blockBySourceLane,
    laneOrderingPolicy: params.laneOrderingPolicy,
  });
}

/** Builds one source-lane to policy-block lookup for an island ordering pass. */
function buildIslandLaneBlockLookup(
  laneBlocks: readonly IslandLaneBlock[],
): Map<number, IslandLaneBlock> {
  const blockBySourceLane = new Map<number, IslandLaneBlock>();
  for (const laneBlock of laneBlocks) {
    for (const sourceLane of laneBlock.sourceLanes) {
      blockBySourceLane.set(sourceLane, laneBlock);
    }
  }
  return blockBySourceLane;
}

/** Returns one parent-safe block order, or null when block-level parent edges cycle. */
function buildParentSafeLaneBlockOrder(params: {
  /** Candidate contiguous blocks for one island. */
  readonly laneBlocks: readonly IslandLaneBlock[];
  /** Policy block lookup for every source lane in the island. */
  readonly blockBySourceLane: ReadonlyMap<number, IslandLaneBlock>;
  /** Local child source lanes keyed by parent source lane. */
  readonly childLanesByParentLane: ReadonlyMap<number, ReadonlySet<number>>;
  /** Ordering policy used for ready-block priority. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
}): IslandLaneBlock[] | null {
  const childBlocksByParentBlock = new Map<IslandLaneBlock, Set<IslandLaneBlock>>();
  const indegreeByBlock = new Map<IslandLaneBlock, number>();
  for (const laneBlock of params.laneBlocks) {
    indegreeByBlock.set(laneBlock, 0);
  }
  for (const [parentSourceLane, childSourceLanes] of params.childLanesByParentLane) {
    const parentBlock = params.blockBySourceLane.get(parentSourceLane);
    if (!parentBlock) {
      continue;
    }
    for (const childSourceLane of childSourceLanes) {
      const childBlock = params.blockBySourceLane.get(childSourceLane);
      if (!childBlock || childBlock === parentBlock) {
        continue;
      }
      const childBlocks = childBlocksByParentBlock.get(parentBlock) ?? new Set<IslandLaneBlock>();
      if (childBlocks.has(childBlock)) {
        continue;
      }
      childBlocks.add(childBlock);
      childBlocksByParentBlock.set(parentBlock, childBlocks);
      indegreeByBlock.set(childBlock, (indegreeByBlock.get(childBlock) ?? 0) + 1);
    }
  }

  const readyBlocks: IslandLaneBlock[] = [];
  for (const laneBlock of params.laneBlocks) {
    if ((indegreeByBlock.get(laneBlock) ?? 0) === 0) {
      pushIslandLaneBlockHeap(readyBlocks, laneBlock, params.laneOrderingPolicy);
    }
  }
  const orderedBlocks: IslandLaneBlock[] = [];
  while (readyBlocks.length > 0) {
    const laneBlock = popIslandLaneBlockHeap(readyBlocks, params.laneOrderingPolicy);
    if (!laneBlock) {
      break;
    }
    orderedBlocks.push(laneBlock);
    for (const childBlock of childBlocksByParentBlock.get(laneBlock) ?? []) {
      const nextIndegree = (indegreeByBlock.get(childBlock) ?? 0) - 1;
      indegreeByBlock.set(childBlock, nextIndegree);
      if (nextIndegree === 0) {
        pushIslandLaneBlockHeap(readyBlocks, childBlock, params.laneOrderingPolicy);
      }
    }
  }
  return orderedBlocks.length === params.laneBlocks.length ? orderedBlocks : null;
}

/** Returns one parent-safe source-lane order, or null when lane-level parent edges cycle. */
function buildParentSafeSourceLaneOrder(params: {
  /** Source lanes participating in this local ordering pass. */
  readonly sourceLanes: readonly number[];
  /** Local child source lanes keyed by parent source lane. */
  readonly childLanesByParentLane: ReadonlyMap<number, ReadonlySet<number>>;
  /** Policy block lookup for every compared source lane. */
  readonly blockBySourceLane: ReadonlyMap<number, IslandLaneBlock>;
  /** Ordering policy used for ready-lane priority. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
}): number[] | null {
  const sourceLaneSet = new Set(params.sourceLanes);
  const indegreeByLane = new Map<number, number>();
  for (const sourceLane of params.sourceLanes) {
    indegreeByLane.set(sourceLane, 0);
  }
  for (const parentLane of params.sourceLanes) {
    for (const childLane of params.childLanesByParentLane.get(parentLane) ?? []) {
      if (!sourceLaneSet.has(childLane)) {
        continue;
      }
      indegreeByLane.set(childLane, (indegreeByLane.get(childLane) ?? 0) + 1);
    }
  }

  const readyLaneIndexes: number[] = [];
  for (const sourceLane of params.sourceLanes) {
    if ((indegreeByLane.get(sourceLane) ?? 0) === 0) {
      pushIslandSourceLaneHeap({
        heap: readyLaneIndexes,
        lane: sourceLane,
        blockBySourceLane: params.blockBySourceLane,
        laneOrderingPolicy: params.laneOrderingPolicy,
      });
    }
  }

  const orderedLaneIndexes: number[] = [];
  while (readyLaneIndexes.length > 0) {
    const lane = popIslandSourceLaneHeap({
      heap: readyLaneIndexes,
      blockBySourceLane: params.blockBySourceLane,
      laneOrderingPolicy: params.laneOrderingPolicy,
    });
    if (lane == null) {
      break;
    }
    orderedLaneIndexes.push(lane);
    for (const childLane of params.childLanesByParentLane.get(lane) ?? []) {
      if (!sourceLaneSet.has(childLane)) {
        continue;
      }
      const nextIndegree = (indegreeByLane.get(childLane) ?? 0) - 1;
      indegreeByLane.set(childLane, nextIndegree);
      if (nextIndegree === 0) {
        pushIslandSourceLaneHeap({
          heap: readyLaneIndexes,
          lane: childLane,
          blockBySourceLane: params.blockBySourceLane,
          laneOrderingPolicy: params.laneOrderingPolicy,
        });
      }
    }
  }

  return orderedLaneIndexes.length === params.sourceLanes.length ? orderedLaneIndexes : null;
}

/**
 * Assigns individual spans when source-lane reuse collapses parent edges into a lane cycle.
 *
 * @remarks
 * One source lane can legally contain a parent and a later grandchild while another overlapping
 * source lane contains their child. No one-to-one source-lane permutation can keep that hierarchy
 * non-upward, so this rare path uses span-level placement. It first searches the existing overlap
 * budget, then adds height only when no bounded parent-safe assignment is found.
 *
 * @returns One past the largest target lane used by this island.
 */
function buildParentSafePolicyIslandSpanAssignments<SpanT extends LaneSpanSource>(params: {
  /** Finite overlap-connected island whose cyclic source lanes need span-level placement. */
  readonly island: OverlapConnectedLaneIsland<SpanT>;
  /** Assigned source lane index for each span before island-local renumbering. */
  readonly laneAssignments: ReadonlyMap<SpanT, number>;
  /** Number of currently available rendered target lanes. */
  readonly laneCount: number;
  /** Visible span lookup keyed by canonical runtime span ref. */
  readonly spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Final rendered lanes already chosen for earlier islands and this fallback pass. */
  readonly finalLaneBySpan: Map<SpanT, number>;
  /** Optional callback resolving one explicit parent ref. */
  readonly getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
  /** Optional callback resolving one recurring lane-affinity key. */
  readonly getLaneAffinityKey?: (span: SpanT) => LaneAffinityKey | null | undefined;
  /** Mutable recurring homes established by previously remapped islands. */
  readonly affinityHomeLaneByKey: Map<LaneAffinityKey, number>;
  /** Candidate contiguous blocks ordered by the selected policy. */
  readonly laneBlocks: readonly IslandLaneBlock[];
  /** Ordering policy used for block and lane tie-breaking. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
}): number {
  const sourceLanePriorityByLane = new Map<number, number>();
  const sortedBlocks = [...params.laneBlocks].sort((left, right) =>
    compareIslandLaneBlocks(left, right, params.laneOrderingPolicy),
  );
  let nextSourceLanePriority = 0;
  for (const laneBlock of sortedBlocks) {
    for (const sourceLane of laneBlock.sourceLanes) {
      sourceLanePriorityByLane.set(sourceLane, nextSourceLanePriority);
      nextSourceLanePriority += 1;
    }
  }

  const originalIndexBySpan = new Map<SpanT, number>();
  params.island.timedSpans.forEach(({ span }, index) => {
    originalIndexBySpan.set(span, index);
  });
  const policyRankedTimedSpans = [...params.island.timedSpans].sort((left, right) => {
    const leftSourceLane = params.laneAssignments.get(left.span) ?? 0;
    const rightSourceLane = params.laneAssignments.get(right.span) ?? 0;
    const priorityDelta =
      (sourceLanePriorityByLane.get(leftSourceLane) ?? leftSourceLane) -
      (sourceLanePriorityByLane.get(rightSourceLane) ?? rightSourceLane);
    if (priorityDelta !== 0) {
      return priorityDelta;
    }
    return (originalIndexBySpan.get(left.span) ?? 0) - (originalIndexBySpan.get(right.span) ?? 0);
  });

  /*
   * Cross-island parents have already been assigned and should constrain only the lane floor.
   * Excluding them from the local Kahn graph avoids waiting for a parent that is not emitted by
   * this island-local fallback.
   */
  const localSpanByRef = new Map<SpanRef, SpanT>();
  for (const { span } of params.island.timedSpans) {
    if (span.spanRef != null) {
      localSpanByRef.set(span.spanRef, span);
    }
  }
  const parentSafeSpans = buildKahnParentSafeSpanOrder({
    spans: policyRankedTimedSpans.map(({ span }) => span),
    spanByRef: localSpanByRef,
    getParentSpanRef: params.getParentSpanRef,
  });

  const inBudgetAssignments = findParentSafeIslandSpanAssignmentsWithinLaneBudget({
    island: params.island,
    laneCount: params.laneCount,
    spanByRef: params.spanByRef,
    finalLaneBySpan: params.finalLaneBySpan,
    getParentSpanRef: params.getParentSpanRef,
  });
  if (inBudgetAssignments) {
    for (const { span } of params.island.timedSpans) {
      const inBudgetLane = inBudgetAssignments.get(span);
      if (inBudgetLane == null) {
        continue;
      }
      params.finalLaneBySpan.set(span, inBudgetLane);
      const affinityKey = params.getLaneAffinityKey?.(span);
      if (affinityKey != null) {
        params.affinityHomeLaneByKey.set(
          affinityKey,
          Math.min(params.affinityHomeLaneByKey.get(affinityKey) ?? inBudgetLane, inBudgetLane),
        );
      }
    }
    return params.laneCount;
  }

  const windowBySpan = new Map(
    params.island.timedSpans
      .map(({ span, timing }) => {
        const window = getNormalizedFiniteSpanWindow(timing);
        return window ? ([span, window] as const) : null;
      })
      .filter((entry): entry is readonly [SpanT, SpanWindow] => entry != null),
  );
  const targetLaneStatesByIndex = createEmptyLaneWindowStates(params.laneCount);
  let islandTargetLaneCount = params.laneCount;
  for (const span of parentSafeSpans) {
    const window = windowBySpan.get(span);
    if (!window) {
      continue;
    }

    let minimumTargetLane = 0;
    const parentRef = params.getParentSpanRef?.(span);
    const parent = parentRef == null ? undefined : params.spanByRef.get(parentRef);
    if (parent && parent !== span) {
      const parentTargetLane = params.finalLaneBySpan.get(parent);
      if (parentTargetLane != null) {
        minimumTargetLane = Math.max(minimumTargetLane, parentTargetLane);
      }
    }

    const targetLane = findOrAppendCompatibleTargetLane({
      laneStatesByIndex: targetLaneStatesByIndex,
      windows: [window],
      minimumLane: minimumTargetLane,
      allowExpansion: true,
    });
    if (targetLane == null) {
      throw new Error('Parent-safe policy fallback unexpectedly had no legal lane.');
    }
    insertSpanIntoLane(targetLaneStatesByIndex[targetLane]!, window);
    params.finalLaneBySpan.set(span, targetLane);
    islandTargetLaneCount = Math.max(islandTargetLaneCount, targetLaneStatesByIndex.length);

    const affinityKey = params.getLaneAffinityKey?.(span);
    if (affinityKey != null) {
      params.affinityHomeLaneByKey.set(
        affinityKey,
        Math.min(params.affinityHomeLaneByKey.get(affinityKey) ?? targetLane, targetLane),
      );
    }
  }

  return islandTargetLaneCount;
}

/** Maximum small cyclic-island span count considered by the bounded exact fallback. */
const MAX_PARENT_SAFE_ISLAND_SEARCH_SPANS = 64;

/** Maximum candidate placements explored by the bounded exact cyclic-island fallback. */
const MAX_PARENT_SAFE_ISLAND_SEARCH_STEPS = 10_000;

/**
 * Finds a parent-safe assignment inside the existing lane budget for one small cyclic island.
 *
 * @remarks
 * Source-lane cycles are rare, but a greedy span repair can still make a poor sibling choice and
 * append a row even when a valid in-budget coloring exists. This bounded search runs only before
 * that append path and tries the island's overlap width before wider parent-expanded budgets.
 *
 * @returns Complete in-budget assignments, or null when none are found within the bounded search.
 */
function findParentSafeIslandSpanAssignmentsWithinLaneBudget<SpanT extends LaneSpanSource>(params: {
  /** Finite overlap-connected island whose source lanes formed a parent cycle. */
  readonly island: OverlapConnectedLaneIsland<SpanT>;
  /** Existing rendered lane budget that the fallback must not exceed. */
  readonly laneCount: number;
  /** Visible span lookup keyed by canonical runtime span ref. */
  readonly spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Already assigned lanes for parents outside this island. */
  readonly finalLaneBySpan: ReadonlyMap<SpanT, number>;
  /** Optional callback resolving one explicit parent ref. */
  readonly getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
}): Map<SpanT, number> | null {
  if (
    params.laneCount <= 0 ||
    params.island.timedSpans.length > MAX_PARENT_SAFE_ISLAND_SEARCH_SPANS
  ) {
    return null;
  }

  const localSpanByRef = new Map<SpanRef, SpanT>();
  const windowBySpan = new Map<SpanT, SpanWindow>();
  for (const { span, timing } of params.island.timedSpans) {
    if (span.spanRef != null) {
      localSpanByRef.set(span.spanRef, span);
    }
    const window = getNormalizedFiniteSpanWindow(timing);
    if (window) {
      windowBySpan.set(span, window);
    }
  }
  const orderedSpans = buildKahnParentSafeSpanOrder({
    spans: params.island.timedSpans.map(({ span }) => span),
    spanByRef: localSpanByRef,
    getParentSpanRef: params.getParentSpanRef,
  });
  const orderIndexBySpan = new Map(orderedSpans.map((span, index) => [span, index] as const));
  for (const span of orderedSpans) {
    const parentRef = params.getParentSpanRef?.(span);
    const parent = parentRef == null ? undefined : localSpanByRef.get(parentRef);
    if (
      parent &&
      (orderIndexBySpan.get(parent) ?? Number.POSITIVE_INFINITY) >=
        (orderIndexBySpan.get(span) ?? -1)
    ) {
      return null;
    }
  }

  let exploredPlacementCount = 0;
  const islandOverlapLaneBudget =
    visitSortedSpanLaneAssignmentsByOverlap(params.island.timedSpans, () => {}) + 1;
  for (
    let candidateLaneCount = islandOverlapLaneBudget;
    candidateLaneCount <= params.laneCount;
    candidateLaneCount += 1
  ) {
    const targetLaneStatesByIndex = createEmptyLaneWindowStates(candidateLaneCount);
    const laneBySpan = new Map<SpanT, number>();

    /** Tries one parent-safe lane assignment suffix within the current candidate budget. */
    const assignSpanAtIndex = (spanIndex: number): boolean => {
      if (spanIndex >= orderedSpans.length) {
        return true;
      }
      if (exploredPlacementCount >= MAX_PARENT_SAFE_ISLAND_SEARCH_STEPS) {
        return false;
      }

      const span = orderedSpans[spanIndex];
      const window = span == null ? undefined : windowBySpan.get(span);
      if (!span || !window) {
        return assignSpanAtIndex(spanIndex + 1);
      }

      let minimumTargetLane = 0;
      const parentRef = params.getParentSpanRef?.(span);
      const parent = parentRef == null ? undefined : params.spanByRef.get(parentRef);
      if (parent && parent !== span) {
        const hasLocalParent = parentRef != null && localSpanByRef.has(parentRef);
        const parentTargetLane = hasLocalParent
          ? laneBySpan.get(parent)
          : params.finalLaneBySpan.get(parent);
        if (parentTargetLane == null && hasLocalParent) {
          return false;
        }
        if (parentTargetLane != null) {
          minimumTargetLane = Math.max(minimumTargetLane, parentTargetLane);
        }
      }

      for (let lane = minimumTargetLane; lane < candidateLaneCount; lane += 1) {
        exploredPlacementCount += 1;
        const laneState = targetLaneStatesByIndex[lane];
        if (!laneState || !doesSpanWindowFitInLane(laneState, window)) {
          continue;
        }
        insertSpanIntoLane(laneState, window);
        laneBySpan.set(span, lane);
        if (assignSpanAtIndex(spanIndex + 1)) {
          return true;
        }
        laneBySpan.delete(span);
        removeSpanWindowsFromLane(laneState, [window]);
      }
      return false;
    };

    if (assignSpanAtIndex(0)) {
      return laneBySpan;
    }
    if (exploredPlacementCount >= MAX_PARENT_SAFE_ISLAND_SEARCH_STEPS) {
      return null;
    }
  }

  return null;
}

/** Creates one empty target lane state used by island-local remapping. */
function createEmptyLaneWindowState(): LaneWindowState {
  return {
    spans: [],
    lastAppendedSpan: undefined,
  };
}

/** Creates the fixed overlap-budget target lanes available to one island remap. */
function createEmptyLaneWindowStates(laneCount: number): LaneWindowState[] {
  return Array.from({ length: Math.max(0, laneCount) }, () => createEmptyLaneWindowState());
}

/** Returns whether every non-overlapping source-lane window fits in one target lane. */
function doSpanWindowsFitInLane(
  laneState: LaneWindowState,
  windows: readonly SpanWindow[],
): boolean {
  return windows.every((window) => doesSpanWindowFitInLane(laneState, window));
}

/** Inserts one source lane's normalized windows after the caller verified they all fit. */
function insertSpanWindowsIntoLane(
  laneState: LaneWindowState,
  windows: readonly SpanWindow[],
): void {
  for (const window of windows) {
    insertSpanIntoLane(laneState, window);
  }
}

/** Removes one source lane's normalized windows before probing a shallower target lane. */
function removeSpanWindowsFromLane(
  laneState: LaneWindowState,
  windows: readonly SpanWindow[],
): void {
  for (const window of windows) {
    const windowIndex = laneState.spans.indexOf(window);
    if (windowIndex >= 0) {
      laneState.spans.splice(windowIndex, 1);
    }
  }
  laneState.lastAppendedSpan = laneState.spans[laneState.spans.length - 1];
}

/** Returns the shallowest compatible existing target lane at or deeper than one parent floor. */
function findCompatibleTargetLane(params: {
  /** Existing target lane windows for one island remap. */
  readonly laneStatesByIndex: readonly LaneWindowState[];
  /** Non-overlapping source-lane windows that must move together. */
  readonly windows: readonly SpanWindow[];
  /** Shallowest legal target lane implied by parent direction. */
  readonly minimumLane: number;
  /** Optional exclusive upper lane bound used when compacting one extra row. */
  readonly maximumLaneExclusive?: number;
}): number | undefined {
  const maximumLaneExclusive = Math.min(
    params.maximumLaneExclusive ?? params.laneStatesByIndex.length,
    params.laneStatesByIndex.length,
  );
  for (let lane = Math.max(0, params.minimumLane); lane < maximumLaneExclusive; lane += 1) {
    const laneState = params.laneStatesByIndex[lane];
    if (laneState && doSpanWindowsFitInLane(laneState, params.windows)) {
      return lane;
    }
  }
  return undefined;
}

/**
 * Returns a compatible target lane, appending only when parent direction permits expansion.
 *
 * @remarks
 * With no parent floor, an unassigned source atom always has an empty lane inside the original
 * overlap budget. Reaching this append path therefore means a non-upward parent floor excluded
 * every compatible in-budget lane.
 */
function findOrAppendCompatibleTargetLane(params: {
  /** Mutable target lane windows for one island remap. */
  readonly laneStatesByIndex: LaneWindowState[];
  /** Non-overlapping source-lane windows that must move together. */
  readonly windows: readonly SpanWindow[];
  /** Shallowest legal target lane implied by parent direction. */
  readonly minimumLane: number;
  /** Whether a parent-constrained placement may add rendered row height. */
  readonly allowExpansion: boolean;
}): number | undefined {
  const compatibleLane = findCompatibleTargetLane(params);
  if (compatibleLane != null || !params.allowExpansion) {
    return compatibleLane;
  }

  const appendedLane = Math.max(Math.max(0, params.minimumLane), params.laneStatesByIndex.length);
  while (params.laneStatesByIndex.length <= appendedLane) {
    params.laneStatesByIndex.push(createEmptyLaneWindowState());
  }
  return appendedLane;
}

/** Returns the first unoccupied sparse target lane at or deeper than one requested lane. */
function findNextAvailableTargetLane(
  nextOccupiedTargetLane: Map<number, number>,
  minimumLane: number,
): number {
  let lane = Math.max(0, minimumLane);
  const visitedLanes: number[] = [];
  while (true) {
    const nextLane = nextOccupiedTargetLane.get(lane);
    if (nextLane == null) {
      break;
    }
    visitedLanes.push(lane);
    lane = nextLane;
  }
  for (const visitedLane of visitedLanes) {
    nextOccupiedTargetLane.set(visitedLane, lane);
  }
  return lane;
}

/** Marks one sparse target lane occupied for later next-available target lookups. */
function occupyTargetLane(nextOccupiedTargetLane: Map<number, number>, lane: number): void {
  nextOccupiedTargetLane.set(lane, findNextAvailableTargetLane(nextOccupiedTargetLane, lane + 1));
}

/** Compares source-lane atoms by longest duration, then occupied duration and source order. */
function compareIslandLaneAtomsByDuration(left: IslandLaneAtom, right: IslandLaneAtom): number {
  if (left.maxDurationMs !== right.maxDurationMs) {
    return right.maxDurationMs - left.maxDurationMs;
  }
  if (left.totalDurationMs !== right.totalDurationMs) {
    return right.totalDurationMs - left.totalDurationMs;
  }
  return left.sourceLane - right.sourceLane;
}

/** Compares policy blocks in their desired shallow-to-deep render order. */
function compareIslandLaneBlocks(
  left: IslandLaneBlock,
  right: IslandLaneBlock,
  laneOrderingPolicy: LaneOrderingPolicy,
): number {
  if (laneOrderingPolicy === 'compact') {
    if (left.hasCrossIslandParent !== right.hasCrossIslandParent) {
      return left.hasCrossIslandParent ? -1 : 1;
    }
    return left.firstSourceLane - right.firstSourceLane;
  }
  if (left.hasCrossIslandParent !== right.hasCrossIslandParent) {
    return left.hasCrossIslandParent ? -1 : 1;
  }
  if (
    laneOrderingPolicy === 'duration-bands' &&
    left.durationStratumIndex !== right.durationStratumIndex
  ) {
    return left.durationStratumIndex - right.durationStratumIndex;
  }
  if (laneOrderingPolicy === 'affinity-bands') {
    if (left.hasAffinityKey !== right.hasAffinityKey) {
      return left.hasAffinityKey ? -1 : 1;
    }
    if (left.hasAffinityKey && left.affinityHomeLane !== right.affinityHomeLane) {
      return left.affinityHomeLane - right.affinityHomeLane;
    }
  }
  if (left.totalDurationMs !== right.totalDurationMs) {
    return right.totalDurationMs - left.totalDurationMs;
  }
  if (left.maxDurationMs !== right.maxDurationMs) {
    return right.maxDurationMs - left.maxDurationMs;
  }
  if (left.hasAffinityKey !== right.hasAffinityKey) {
    return left.hasAffinityKey ? -1 : 1;
  }
  if (left.hasAffinityKey && left.affinityHomeLane !== right.affinityHomeLane) {
    return left.affinityHomeLane - right.affinityHomeLane;
  }
  if (left.affinityHomeLane !== right.affinityHomeLane) {
    return left.affinityHomeLane - right.affinityHomeLane;
  }
  return left.firstSourceLane - right.firstSourceLane;
}

/** Returns whether one policy block should be popped before another. */
function isIslandLaneBlockBefore(
  left: IslandLaneBlock,
  right: IslandLaneBlock,
  laneOrderingPolicy: LaneOrderingPolicy,
): boolean {
  return compareIslandLaneBlocks(left, right, laneOrderingPolicy) < 0;
}

/** Pushes one policy block into a max-priority heap. */
function pushIslandLaneBlockHeap(
  heap: IslandLaneBlock[],
  laneBlock: IslandLaneBlock,
  laneOrderingPolicy: LaneOrderingPolicy,
): void {
  heap.push(laneBlock);
  let index = heap.length - 1;
  while (index > 0) {
    const parentIndex = Math.floor((index - 1) / 2);
    const parentBlock = heap[parentIndex]!;
    if (isIslandLaneBlockBefore(parentBlock, laneBlock, laneOrderingPolicy)) {
      break;
    }
    heap[index] = parentBlock;
    index = parentIndex;
  }
  heap[index] = laneBlock;
}

/** Pops the strongest policy block from one max-priority heap. */
function popIslandLaneBlockHeap(
  heap: IslandLaneBlock[],
  laneOrderingPolicy: LaneOrderingPolicy,
): IslandLaneBlock | undefined {
  if (heap.length === 0) {
    return undefined;
  }
  const firstBlock = heap[0]!;
  const lastBlock = heap.pop()!;
  if (heap.length === 0) {
    return firstBlock;
  }
  let index = 0;
  while (true) {
    const leftIndex = index * 2 + 1;
    const rightIndex = leftIndex + 1;
    if (leftIndex >= heap.length) {
      break;
    }
    const childIndex =
      rightIndex < heap.length &&
      isIslandLaneBlockBefore(heap[rightIndex]!, heap[leftIndex]!, laneOrderingPolicy)
        ? rightIndex
        : leftIndex;
    if (!isIslandLaneBlockBefore(heap[childIndex]!, lastBlock, laneOrderingPolicy)) {
      break;
    }
    heap[index] = heap[childIndex]!;
    index = childIndex;
  }
  heap[index] = lastBlock;
  return firstBlock;
}

/** Returns whether one source lane should be popped before another. */
function isIslandSourceLaneBefore(params: {
  /** First source lane being compared. */
  readonly leftLane: number;
  /** Second source lane being compared. */
  readonly rightLane: number;
  /** Policy block lookup for every compared source lane. */
  readonly blockBySourceLane: ReadonlyMap<number, IslandLaneBlock>;
  /** Ordering policy used for block priority. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
}): boolean {
  const leftBlock = params.blockBySourceLane.get(params.leftLane);
  const rightBlock = params.blockBySourceLane.get(params.rightLane);
  if (leftBlock && rightBlock && leftBlock !== rightBlock) {
    return isIslandLaneBlockBefore(leftBlock, rightBlock, params.laneOrderingPolicy);
  }
  return params.leftLane < params.rightLane;
}

/** Pushes one source lane into a policy-priority heap. */
function pushIslandSourceLaneHeap(params: {
  /** Mutable heap of source lane indexes. */
  readonly heap: number[];
  /** Source lane index to add. */
  readonly lane: number;
  /** Policy block lookup for every compared source lane. */
  readonly blockBySourceLane: ReadonlyMap<number, IslandLaneBlock>;
  /** Ordering policy used for block priority. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
}): void {
  params.heap.push(params.lane);
  let index = params.heap.length - 1;
  while (index > 0) {
    const parentIndex = Math.floor((index - 1) / 2);
    const parentLane = params.heap[parentIndex]!;
    if (
      isIslandSourceLaneBefore({
        leftLane: parentLane,
        rightLane: params.lane,
        blockBySourceLane: params.blockBySourceLane,
        laneOrderingPolicy: params.laneOrderingPolicy,
      })
    ) {
      break;
    }
    params.heap[index] = parentLane;
    index = parentIndex;
  }
  params.heap[index] = params.lane;
}

/** Pops the strongest source lane from one policy-priority heap. */
function popIslandSourceLaneHeap(params: {
  /** Mutable heap of source lane indexes. */
  readonly heap: number[];
  /** Policy block lookup for every compared source lane. */
  readonly blockBySourceLane: ReadonlyMap<number, IslandLaneBlock>;
  /** Ordering policy used for block priority. */
  readonly laneOrderingPolicy: LaneOrderingPolicy;
}): number | undefined {
  if (params.heap.length === 0) {
    return undefined;
  }
  const firstLane = params.heap[0]!;
  const lastLane = params.heap.pop()!;
  if (params.heap.length === 0) {
    return firstLane;
  }
  let index = 0;
  while (true) {
    const leftIndex = index * 2 + 1;
    const rightIndex = leftIndex + 1;
    if (leftIndex >= params.heap.length) {
      break;
    }
    const childIndex =
      rightIndex < params.heap.length &&
      isIslandSourceLaneBefore({
        leftLane: params.heap[rightIndex]!,
        rightLane: params.heap[leftIndex]!,
        blockBySourceLane: params.blockBySourceLane,
        laneOrderingPolicy: params.laneOrderingPolicy,
      })
        ? rightIndex
        : leftIndex;
    if (
      !isIslandSourceLaneBefore({
        leftLane: params.heap[childIndex]!,
        rightLane: lastLane,
        blockBySourceLane: params.blockBySourceLane,
        laneOrderingPolicy: params.laneOrderingPolicy,
      })
    ) {
      break;
    }
    params.heap[index] = params.heap[childIndex]!;
    index = childIndex;
  }
  params.heap[index] = lastLane;
  return firstLane;
}

/**
 * Returns whether one affinity-scored lane candidate outranks the current best legal lane.
 *
 * @remarks
 * Affinity ownership and the active home band remain stronger than compaction, but equally affine
 * fitting lanes compact upward instead of preserving the most recently used lower lane.
 */
function isLaneAffinityCandidatePreferred(params: {
  readonly lane: number;
  readonly reservationPenalty: number;
  readonly ownershipPenalty: number;
  readonly bandDistance: number;
  readonly assignedLane: number;
  readonly assignedReservationPenalty: number;
  readonly assignedOwnershipPenalty: number;
  readonly assignedBandDistance: number;
}): boolean {
  if (params.reservationPenalty !== params.assignedReservationPenalty) {
    return params.reservationPenalty < params.assignedReservationPenalty;
  }
  if (params.ownershipPenalty !== params.assignedOwnershipPenalty) {
    return params.ownershipPenalty < params.assignedOwnershipPenalty;
  }
  if (params.bandDistance !== params.assignedBandDistance) {
    return params.bandDistance < params.assignedBandDistance;
  }
  return params.lane < params.assignedLane;
}

/** One raw or compact affinity identity compared by the shared lane scorer. */
type LaneAffinityIdentity = LaneAffinityKey | LaneAffinityPlacement;

/** Prefers lanes reserved for the same affinity key, then currently unreserved lanes. */
function getLaneAffinityReservationPenalty(
  affinityPlacement: LaneAffinityIdentity | null | undefined,
  laneReservationOwner: LaneAffinityIdentity | undefined,
): number {
  if (laneReservationOwner == null) {
    return affinityPlacement == null ? 0 : 1;
  }
  return laneReservationOwner === affinityPlacement ? 0 : 2;
}

/** Prefers lanes previously claimed by the same affinity key, then unclaimed lanes. */
function getLaneAffinityOwnershipPenalty(
  affinityPlacement: LaneAffinityIdentity | null | undefined,
  laneOwner: LaneAffinityIdentity | undefined,
): number {
  if (affinityPlacement == null) {
    return 0;
  }
  if (laneOwner == null) {
    return 1;
  }
  return laneOwner === affinityPlacement ? 0 : 2;
}

/** Returns how far one lane falls outside the affinity group's established lane band. */
function getLaneAffinityBandDistance(
  lane: number,
  affinityState: LaneAffinityState | undefined,
): number {
  if (!affinityState) {
    return 0;
  }
  if (lane < affinityState.minLane) {
    return affinityState.minLane - lane;
  }
  if (lane > affinityState.maxLane) {
    return lane - affinityState.maxLane;
  }
  return 0;
}

/** Returns the next placement summary after assigning one lane to an affinity bucket. */
function extendLaneAffinityState(
  affinityState: LaneAffinityState | undefined,
  lane: number,
  preferredWidth: number,
): LaneAffinityState {
  if (!affinityState) {
    return {
      minLane: lane,
      maxLane: lane,
      recentLane: lane,
      homeLane: lane,
      preferredWidth,
    };
  }
  return {
    minLane: Math.min(affinityState.minLane, lane),
    maxLane: Math.max(affinityState.maxLane, lane),
    recentLane: lane,
    homeLane: affinityState.homeLane,
    preferredWidth: Math.max(affinityState.preferredWidth, preferredWidth),
  };
}

/** Computes the historical raw-key home-band width from each affinity group's observed overlap. */
function buildLaneAffinityPreferredWidthByKey<SpanT extends LaneSpanSource>(
  sortedSpans: readonly TimedSpan<SpanT>[],
  getLaneAffinityKey: LaneLayoutOptions<SpanT>['getLaneAffinityKey'],
): Map<LaneAffinityKey, number> {
  if (!getLaneAffinityKey) {
    return new Map();
  }

  const activeEndTimesByKey = new Map<LaneAffinityKey, number[]>();
  const preferredWidthByKey = new Map<LaneAffinityKey, number>();
  for (const { span, timing } of sortedSpans) {
    const affinityKey = getLaneAffinityKey(span);
    if (affinityKey == null) {
      continue;
    }

    if (!Number.isFinite(timing.startTimeMs) || !Number.isFinite(timing.endTimeMs)) {
      preferredWidthByKey.set(affinityKey, Math.max(preferredWidthByKey.get(affinityKey) ?? 0, 1));
      continue;
    }

    const normalizedTiming = normalizeSpanWindow(timing);
    const activeEndTimes = activeEndTimesByKey.get(affinityKey) ?? [];
    while ((activeEndTimes[0] ?? Number.POSITIVE_INFINITY) <= normalizedTiming.startTimeMs) {
      popNumberHeap(activeEndTimes);
    }
    pushNumberHeap(activeEndTimes, normalizedTiming.endTimeMs);
    activeEndTimesByKey.set(affinityKey, activeEndTimes);
    preferredWidthByKey.set(
      affinityKey,
      Math.max(preferredWidthByKey.get(affinityKey) ?? 0, activeEndTimes.length),
    );
  }

  const affinityPreferredWidthByKey = new Map<LaneAffinityKey, number>();
  for (const [affinityKey, observedWidth] of preferredWidthByKey) {
    affinityPreferredWidthByKey.set(
      affinityKey,
      Math.max(1, Math.min(observedWidth, MAX_LANES_PER_STREAM)),
    );
  }
  return affinityPreferredWidthByKey;
}

/**
 * Soft-reserves the full historical raw-affinity home band for legacy assignment.
 *
 * @remarks
 * Legacy Kahn assignment reserved future lanes before they were allocated. Keeping that sparse
 * reservation behavior isolated here preserves the pre-policy scorer without making the bounded
 * modern policy path grow reservation arrays beyond its overlap-derived lane budget.
 */
function reserveLegacyLaneAffinityHomeBand(params: {
  readonly affinityKey: LaneAffinityKey;
  readonly affinityReservationByLane: Array<LaneAffinityKey | undefined>;
  readonly affinityState: LaneAffinityState;
}): void {
  const homeBandEndLane =
    params.affinityState.homeLane + Math.max(1, params.affinityState.preferredWidth) - 1;
  for (let lane = params.affinityState.homeLane; lane <= homeBandEndLane; lane += 1) {
    if (params.affinityReservationByLane[lane] == null) {
      params.affinityReservationByLane[lane] = params.affinityKey;
    }
  }
}

/**
 * Soft-reserves the full historical compact-affinity home band for legacy assignment.
 *
 * @remarks
 * Expired reservations still read as empty and can be replaced by the active placement, matching
 * the pre-policy compact-affinity visitor while retaining its future-lane reservations.
 */
function reserveLegacyCompactLaneAffinityHomeBand(params: {
  readonly affinityPlacement: LaneAffinityPlacement;
  readonly affinityReservationByLane: Array<LaneAffinityPlacement | undefined>;
  readonly affinityState: LaneAffinityState;
  readonly candidateWindow: SpanWindow;
}): void {
  const homeBandEndLane =
    params.affinityState.homeLane + Math.max(1, params.affinityState.preferredWidth) - 1;
  for (let lane = params.affinityState.homeLane; lane <= homeBandEndLane; lane += 1) {
    if (
      getActiveLaneAffinityPlacement(
        params.affinityReservationByLane[lane],
        params.candidateWindow,
      ) == null
    ) {
      params.affinityReservationByLane[lane] = params.affinityPlacement;
    }
  }
}

/** Soft-reserves the bounded raw affinity group's contiguous home band. */
function reserveLaneAffinityHomeBand(params: {
  readonly affinityKey: LaneAffinityKey;
  readonly affinityReservationByLane: Array<LaneAffinityKey | undefined>;
  readonly affinityState: LaneAffinityState;
}): void {
  const homeBandEndLane = Math.min(
    params.affinityReservationByLane.length - 1,
    params.affinityState.homeLane + Math.max(1, params.affinityState.preferredWidth) - 1,
  );
  for (let lane = params.affinityState.homeLane; lane <= homeBandEndLane; lane += 1) {
    if (params.affinityReservationByLane[lane] == null) {
      params.affinityReservationByLane[lane] = params.affinityKey;
    }
  }
}

/**
 * Soft-reserves the bounded compact affinity group's contiguous home band without displacing active
 * reservations.
 * Expired reservations read as empty and can be replaced by the current active placement.
 */
function reserveCompactLaneAffinityHomeBand(params: {
  readonly affinityPlacement: LaneAffinityPlacement;
  readonly affinityReservationByLane: Array<LaneAffinityPlacement | undefined>;
  readonly affinityState: LaneAffinityState;
  readonly candidateWindow: SpanWindow;
}): void {
  const homeBandEndLane = Math.min(
    params.affinityReservationByLane.length - 1,
    params.affinityState.homeLane + Math.max(1, params.affinityState.preferredWidth) - 1,
  );
  for (let lane = params.affinityState.homeLane; lane <= homeBandEndLane; lane += 1) {
    if (
      getActiveLaneAffinityPlacement(
        params.affinityReservationByLane[lane],
        params.candidateWindow,
      ) == null
    ) {
      params.affinityReservationByLane[lane] = params.affinityPlacement;
    }
  }
}

/** Produces a parent-safe topological order while preserving chronological order among ready spans. */
function buildKahnParentSafeSpanOrder<SpanT extends LaneSpanSource>(params: {
  /** Spans already sorted chronologically before parent-safe reordering. */
  spans: readonly SpanT[];
  /** Span lookup keyed by canonical runtime span ref. */
  spanByRef: ReadonlyMap<SpanRef, SpanT>;
  /** Optional callback resolving each span's parent ref. */
  getParentSpanRef?: (span: SpanT) => SpanRef | null | undefined;
}): SpanT[] {
  if (!params.getParentSpanRef) {
    return [...params.spans];
  }

  const indegreeBySpan = new Map<SpanT, number>();
  const childrenBySpan = new Map<SpanT, SpanT[]>();
  const timeOrderIndexBySpan = new Map<SpanT, number>();
  params.spans.forEach((span, index) => {
    indegreeBySpan.set(span, 0);
    timeOrderIndexBySpan.set(span, index);
  });
  params.spans.forEach((span) => {
    const parentRef = params.getParentSpanRef?.(span);
    if (parentRef == null) {
      return;
    }
    const parent = params.spanByRef.get(parentRef);
    if (!parent || parent === span) {
      return;
    }
    indegreeBySpan.set(span, (indegreeBySpan.get(span) ?? 0) + 1);
    const children = childrenBySpan.get(parent);
    if (children) {
      children.push(span);
    } else {
      childrenBySpan.set(parent, [span]);
    }
  });

  /*
   * Keep ready roots chronological. Lane windows rely on mostly append-only insertion in dense
   * traces; promoting later-starting spans here can force repeated ordered array splices.
   */
  const readyTimeOrderIndexes: number[] = [];
  params.spans.forEach((span, index) => {
    if ((indegreeBySpan.get(span) ?? 0) === 0) {
      pushNumberHeap(readyTimeOrderIndexes, index);
    }
  });
  const orderedSpans: SpanT[] = [];
  while (readyTimeOrderIndexes.length > 0) {
    const readyIndex = popNumberHeap(readyTimeOrderIndexes)!;
    const span = params.spans[readyIndex]!;
    orderedSpans.push(span);
    for (const child of childrenBySpan.get(span) ?? []) {
      const nextIndegree = (indegreeBySpan.get(child) ?? 0) - 1;
      indegreeBySpan.set(child, nextIndegree);
      if (nextIndegree === 0) {
        const childIndex = timeOrderIndexBySpan.get(child);
        if (childIndex != null) {
          pushNumberHeap(readyTimeOrderIndexes, childIndex);
        }
      }
    }
  }

  if (orderedSpans.length === params.spans.length) {
    return orderedSpans;
  }

  const emittedSpans = new Set(orderedSpans);
  for (const span of params.spans) {
    if (!emittedSpans.has(span)) {
      orderedSpans.push(span);
    }
  }
  return orderedSpans;
}
