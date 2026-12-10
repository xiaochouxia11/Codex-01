import { createElement } from 'react';

import { TraceTopologySpanGroupTooltip } from './cards/trace-topology-span-group-tooltip';
import { TRACE_LANE_FOLD_OVERFLOW_TOOLTIP } from './deck-trace-graph-lane-folding';

import type { TraceTopologySpanGroupPickingObject } from '../../../layers/layers/trace-process-layer';
import type {
  ProcessRef,
  ThreadRef,
  TraceDependencyRenderSource,
  TraceObject,
  TracePreparedGraphScene,
  TracePreparedOwnerHoverStats,
  TraceRenderSpan,
} from '../../../trace';
import type { ReactNode } from 'react';

/**
 * Trace payloads that can render through the standard deck trace tooltip surface.
 */
export type DeckTraceGraphHoverObject = TraceDependencyRenderSource | TraceObject | TraceRenderSpan;

/**
 * Normalized hover payload consumed by the shared deck trace tooltip renderer.
 */
export type DeckTraceGraphHoverPayload = {
  /** Trace object to render through the standard trace tooltip surface. */
  object: DeckTraceGraphHoverObject | null;
  /** Custom React tooltip content for non-trace hover targets. */
  content: ReactNode | null;
};

/** Prepared scene and picking payload used to resolve process or thread hover statistics. */
export type ResolveDeckTraceGraphOwnerHoverStatsParams = {
  /** Foreground scene that owns the picked label and its ref-indexed prepared summaries. */
  readonly scene: Pick<TracePreparedGraphScene, 'ownerHoverStats'> | undefined;
  /** Original deck picking payload, including canonical process or thread owner refs. */
  readonly pickedObject: unknown;
  /** Normalized trace object rendered by the process or thread hover card. */
  readonly hoveredObject: unknown;
};

/** Resolves prepared owner hover statistics using only canonical, constant-time ref lookups. */
export function resolveDeckTraceGraphOwnerHoverStats(
  params: ResolveDeckTraceGraphOwnerHoverStatsParams,
): TracePreparedOwnerHoverStats | undefined {
  const ownerHoverStats = params.scene?.ownerHoverStats;
  if (
    !ownerHoverStats ||
    !isObjectLike(params.pickedObject) ||
    !isObjectLike(params.hoveredObject)
  ) {
    return undefined;
  }

  if (params.hoveredObject.type === 'trace-thread') {
    const threadRef = params.pickedObject.threadRef;
    return typeof threadRef === 'number'
      ? ownerHoverStats.byThreadRef.get(threadRef as ThreadRef)
      : undefined;
  }

  if (params.hoveredObject.type === 'trace-process-info') {
    const processRef = params.pickedObject.processRef ?? params.pickedObject.rankProcessRef;
    return typeof processRef === 'number'
      ? ownerHoverStats.byProcessRef.get(processRef as ProcessRef)
      : undefined;
  }

  return undefined;
}

/**
 * Returns true when a deck.gl picking payload is a render-facing span payload.
 */
export function isTraceRenderSpanObject(value: unknown): value is TraceRenderSpan {
  return (
    isObjectLike(value) &&
    'spanRef' in value &&
    typeof value.spanRef === 'number' &&
    'spanId' in value &&
    typeof value.spanId === 'string'
  );
}

/**
 * Normalize deck.gl hover objects into either a trace-object tooltip or custom content.
 */
export function resolveDeckTraceGraphHoverPayload(
  objectFromInfo: unknown,
): DeckTraceGraphHoverPayload {
  if (!isObjectLike(objectFromInfo)) {
    return { object: null, content: null };
  }
  if (isTraceTopologySpanGroupPickingObject(objectFromInfo)) {
    return {
      object: null,
      content: createElement(TraceTopologySpanGroupTooltip, {
        group: objectFromInfo,
        traceGraph: objectFromInfo.traceGraph,
        colorScheme: objectFromInfo.colorScheme,
        traceSettings: objectFromInfo.traceSettings,
      }),
    };
  }
  if (objectFromInfo.type === 'trace-lane-overflow') {
    return { object: null, content: TRACE_LANE_FOLD_OVERFLOW_TOOLTIP };
  }
  if (isTraceObject(objectFromInfo)) {
    return { object: objectFromInfo, content: null };
  }
  if (isTraceRenderSpanObject(objectFromInfo)) {
    return { object: objectFromInfo, content: null };
  }
  if ('stream' in objectFromInfo) {
    return {
      object: isTraceObject(objectFromInfo.stream) ? objectFromInfo.stream : null,
      content: null,
    };
  }
  if ('timeMs' in objectFromInfo) {
    return { object: null, content: (objectFromInfo.tooltip as ReactNode | undefined) ?? null };
  }
  if ('object' in objectFromInfo && isObjectLike(objectFromInfo.object)) {
    const nestedObject = objectFromInfo.object;
    if (nestedObject.type === 'trace-lane-overflow') {
      return { object: null, content: TRACE_LANE_FOLD_OVERFLOW_TOOLTIP };
    }
    if (
      'type' in nestedObject &&
      typeof nestedObject.type === 'string' &&
      nestedObject.type.startsWith('trace-')
    ) {
      return {
        object: nestedObject as unknown as TraceDependencyRenderSource | TraceObject,
        content: null,
      };
    }
    return { object: null, content: (nestedObject.tooltip as ReactNode | undefined) ?? null };
  }
  return { object: null, content: null };
}

/** Recognizes bounded topology-group previews enriched by the owning deck process layer. */
function isTraceTopologySpanGroupPickingObject(
  value: Record<PropertyKey, unknown>,
): value is TraceTopologySpanGroupPickingObject {
  return (
    value.type === 'topology-span-group' &&
    typeof value.representativeSpanRef === 'number' &&
    typeof value.representedSpanCount === 'number' &&
    'traceGraph' in value &&
    'colorScheme' in value &&
    'traceSettings' in value
  );
}

/** Returns true when a deck.gl picking payload is a normalized trace object. */
function isTraceObject(value: unknown): value is TraceDependencyRenderSource | TraceObject {
  return (
    isObjectLike(value) &&
    'type' in value &&
    typeof value.type === 'string' &&
    value.type.startsWith('trace-')
  );
}

/** Returns true when a deck.gl picking payload can safely be inspected with property guards. */
function isObjectLike(value: unknown): value is Record<PropertyKey, unknown> {
  return value !== null && typeof value === 'object';
}
