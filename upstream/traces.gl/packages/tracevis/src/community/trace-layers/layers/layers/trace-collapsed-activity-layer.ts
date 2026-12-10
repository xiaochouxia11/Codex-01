import { BlockLayer, FillStyleExtension } from 'traces.gl/infovis-layers';

import { getHighlightFadeMultiplier } from '../../trace/trace-style/trace-colors';

import type {
  SpanRef,
  TraceLayoutRow,
  TraceProcessInfoObject,
  TraceVisSettings,
} from '../../trace';
import type { TraceDeckBinaryCollapsedActivityData } from '../../trace/trace-view-state/trace-collapsed-activity-data';
import type { GetPickingInfoParams, Layer, LayerProps, PickingInfo } from '@deck.gl/core';
import type { FillStyleExtensionProps, ProceduralPatternMapping } from 'traces.gl/infovis-layers';

/** Prepared geometry and presentation inputs for one shared collapsed-process activity layer. */
export type BuildTraceCollapsedActivityLayerParams = {
  /** Immutable activity attributes and canonical process ownership prepared by the scene. */
  readonly activity: TraceDeckBinaryCollapsedActivityData | null | undefined;
  /** Existing graph/view prefix used by picking and viewport filtering. */
  readonly layerIdPrefix?: string;
  /** Existing graph transform shared with the other trace layers. */
  readonly modelMatrix?: LayerProps['modelMatrix'];
  /** Selects the prepared geometry for upward or downward density bars. */
  readonly direction: 'up' | 'down';
  /** Active hatch and highlight-fade presentation settings. */
  readonly settings: TraceVisSettings;
  /** Highlighted span refs that dim ordinary foreground activity when nonempty. */
  readonly highlightedSpanRefs?: ReadonlySet<SpanRef>;
  /** Expands the exact canonical process represented by the clicked binary instance. */
  readonly onToggleProcess?: (processId: string, processRef: TraceLayoutRow['processRef']) => void;
};

/** Builds one shared activity layer, omitting empty scenes before extensions allocate resources. */
export function buildTraceCollapsedActivityLayer({
  activity,
  layerIdPrefix,
  modelMatrix,
  direction,
  settings,
  highlightedSpanRefs,
  onToggleProcess,
}: BuildTraceCollapsedActivityLayerParams): Layer | null {
  if (!activity) return null;
  const data = direction === 'up' ? activity.upData : activity.data;
  if (data.length === 0) return null;

  const hatched = settings.enableHatchedProcessOverviews === true;
  const suffix = hatched ? 'hatched-collapsed-activity' : 'collapsed-activity';
  const id = layerIdPrefix ? `${layerIdPrefix}-${suffix}` : suffix;
  const shouldFade = !id.startsWith('minimap-') && (highlightedSpanRefs?.size ?? 0) > 0;
  const fade = shouldFade ? getHighlightFadeMultiplier(settings) : 1;

  return new TraceCollapsedActivityLayer({
    id,
    data,
    activity,
    activityBounds: direction === 'up' ? activity.upBounds : activity.bounds,
    modelMatrix,
    onToggleProcess,
    positionFormat: 'XY',
    getPosition: getActivityPositionPlaceholder,
    getSize: getActivitySizePlaceholder,
    getFillColor: getActivityColorPlaceholder,
    // Layer.opacity is gamma-corrected; this constant preserves the old rounded alpha byte.
    getOpacity: Math.round(255 * fade) / 255,
    getLineWidth: 0,
    heightMinPixels: hatched ? 2 : 0,
    pickable: true,
    parameters: ACTIVITY_PARAMETERS,
    extensions: hatched ? ACTIVITY_PATTERN_EXTENSIONS : NO_ACTIVITY_PATTERN_EXTENSIONS,
    fillPatternSizeUnits: 'pixels',
    fillPatternMapping: ACTIVITY_PATTERNS,
    getFillPattern: getActivityFillPattern,
    getFillPatternScale: 1,
  });
}

/** Prepared ownership and bounds retained by the thin interactive block layer. */
type TraceCollapsedActivityLayerProps = FillStyleExtensionProps<TraceProcessInfoObject> & {
  /** Immutable binary instance ownership; neither rendering nor picking scans process rows. */
  readonly activity: TraceDeckBinaryCollapsedActivityData;
  /** Precomputed full-rectangle bounds for the selected direction. */
  readonly activityBounds: TraceDeckBinaryCollapsedActivityData['bounds'];
  /** Process-toggle callback forwarded unchanged from the owning trace view. */
  readonly onToggleProcess?: BuildTraceCollapsedActivityLayerParams['onToggleProcess'];
};

const ACTIVITY_PARAMETERS = {
  blend: true,
  depthWriteEnabled: true,
  depthCompare: 'less-equal',
} as const;
// Preserve the existing public hatch's nominal diagonal direction and density.
const ACTIVITY_PATTERNS = {
  collapsedActivity: {
    type: 'hatch',
    angle: 45,
    strokeWidth: 3 / Math.SQRT2,
    gap: 3 / Math.SQRT2,
  },
} satisfies ProceduralPatternMapping;
const ACTIVITY_PATTERN_EXTENSIONS = [new FillStyleExtension({ proceduralPattern: true })];
const NO_ACTIVITY_PATTERN_EXTENSIONS: FillStyleExtension[] = [];
const ZERO_POSITION: [number, number, number] = [0, 0, 0];
const ZERO_SIZE: [number, number] = [0, 0];
const PLACEHOLDER_COLOR: [number, number, number, number] = [54, 54, 54, 255];

/** Adds canonical binary picking and prepared bounds without changing the public block shader. */
class TraceCollapsedActivityLayer extends BlockLayer<
  TraceProcessInfoObject,
  TraceCollapsedActivityLayerProps
> {
  static override layerName = 'TraceCollapsedActivityLayer';

  /** Includes complete signed rectangles, rather than only their attribute start positions. */
  override getBounds(): TraceDeckBinaryCollapsedActivityData['bounds'] {
    return this.props.activityBounds;
  }

  /** Resolves only the picked instance to the existing process-tooltip payload. */
  override getPickingInfo(params: GetPickingInfoParams): PickingInfo<TraceProcessInfoObject> {
    const info = super.getPickingInfo(params) as PickingInfo<TraceProcessInfoObject>;
    const row = getActivityProcessRow(this.props.activity, info.index);
    if (!row) {
      info.object = undefined;
      return info;
    }
    const processName = row.name || row.processId;
    info.object = {
      type: 'trace-process-info',
      processId: row.processId,
      rankNum: row.rankNum,
      processName,
      copyText: JSON.stringify(
        { processId: row.processId, rankNum: row.rankNum, processName },
        null,
        2,
      ),
    };
    return info;
  }

  /** Dispatches the canonical owner without consuming the existing bubbling click event. */
  override onClick(info: PickingInfo): boolean {
    const row = getActivityProcessRow(this.props.activity, info.index);
    if (row) this.props.onToggleProcess?.(row.processId, row.processRef);
    return false;
  }
}

/** Resolves one valid binary index through its prepared canonical process-row mapping. */
function getActivityProcessRow(
  activity: TraceDeckBinaryCollapsedActivityData,
  index: number,
): TraceLayoutRow | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= activity.data.length) return undefined;
  const rowIndex = activity.processRowIndices[index];
  return rowIndex == null ? undefined : activity.processRows[rowIndex];
}

/** Returns the stable named procedural pattern for every shared activity instance. */
function getActivityFillPattern(): string {
  return 'collapsedActivity';
}

/** Supplies the inert accessor overridden by the prepared binary position attribute. */
function getActivityPositionPlaceholder(): [number, number, number] {
  return ZERO_POSITION;
}

/** Supplies the inert accessor overridden by the prepared binary size attribute. */
function getActivitySizePlaceholder(): [number, number] {
  return ZERO_SIZE;
}

/** Supplies the inert accessor overridden by the prepared binary color attribute. */
function getActivityColorPlaceholder(): [number, number, number, number] {
  return PLACEHOLDER_COLOR;
}
