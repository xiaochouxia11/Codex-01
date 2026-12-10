import { CompositeLayer } from '@deck.gl/core';
import { IconLayer, TextLayer } from '@deck.gl/layers';

import {
  DEFAULT_TRACE_FONT_FAMILY,
  getLayoutDensityPreset,
  getTraceLayoutProcessLayoutByRef,
  TRACE_COLOR,
  TraceLayout,
} from '../../trace';
import {
  combineBounds,
  expandBounds,
  getProcessLayoutBounds,
  getStreamLayoutBounds,
  getTextLabelBounds,
} from './layer-bounds-utils';
import {
  SPAN_LABEL_FONT_SIZE_COMMON_UNIT_SCALE,
  TraceSpanLabelMultiIconLayer,
} from './trace-process-layer';

import type {
  ProcessRef,
  ThreadLayout,
  ThreadRef,
  TraceThread,
  TraceThreadId,
  TraceVisSettings,
} from '../../trace';
import type {
  GetPickingInfoParams,
  LayerProps,
  PickingInfo,
  UpdateParameters,
} from '@deck.gl/core';

// The 12px SVG chevrons match process controls, centered inside 24px clickable frames.
const THREAD_CHEVRON_ATLAS = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24" viewBox="0 0 48 24"><g fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><g transform="translate(6 6) scale(.5)"><path d="m6 9 6 6 6-6"/></g><g transform="translate(30 6) scale(.5)"><path d="m9 6 6 6-6 6"/></g></g></svg>')}`;
const THREAD_CHEVRON_MAPPING = {
  expanded: { x: 0, y: 0, width: 24, height: 24, mask: true },
  collapsed: { x: 24, y: 0, width: 24, height: 24, mask: true },
};

const MAX_NAME_LENGTH = 40;
const LEGEND_RANK_LABEL_SIZE = 14 / 8;
const LEGEND_RANK_LABEL_MAX_WIDTH = 48;
const LEGEND_RANK_LABEL_BACKGROUND_PADDING = [6, 4] as const;
const LEGEND_NODE_NAME_SIZE = 8;
const LEGEND_NODE_NAME_MAX_WIDTH = 24;
const LEGEND_NODE_NAME_BACKGROUND_PADDING = [4, 2] as const;
const LEGEND_STREAM_LABEL_LEFT_INSET_PX = 48;

/**
 * Returns the stream name and folding affordance, without the loader's appended numeric ID.
 * @param name - Normalized thread display name.
 * @param threadLayout - Optional layout supplying lane-folding state.
 * @param threadId - Exact thread identity used to recognize an appended ID rather than arbitrary parentheses.
 */
export function getTraceLegendThreadLabel(
  name: string,
  threadLayout?: ThreadLayout,
  threadId?: TraceThreadId,
): string {
  const id =
    String(threadId ?? '')
      .split(':')
      .at(-1) ?? '';
  const suffix = ` (${id})`;
  let streamName = /^\d+$/.test(id) && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
  if (/^\d+$/.test(id)) {
    // Chrome training fixtures often include a second ID suffix in the metadata name itself.
    // Keep the normalized source untouched so full names and identities remain in tooltips.
    const humanName = streamName
      .replace(new RegExp(`\\s+(?:[·—–|]\\s*)?(?:stream|thread)\\s+${id}$`, 'i'), '')
      .trimEnd();
    if (humanName) streamName = humanName;
  }
  const hasLanes = Boolean(threadLayout?.lanes && threadLayout.lanes.laneCount > 1);
  const laneIndicator = threadLayout?.lanes?.isCollapsed ? '▸' : '▾';
  return hasLanes ? `${laneIndicator} ${truncateName(streamName)}` : truncateName(streamName);
}

function truncateName(value: string, maxLength: number = MAX_NAME_LENGTH): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

export type TraceLegendLayerProps = LayerProps & {
  threads: readonly TraceThread[];
  traceLayout: Readonly<TraceLayout>;
  settings: TraceVisSettings;
  rankIndex: number;
  /** Exact graph-local process ref owning this legend row. */
  rankProcessRef: ProcessRef;
  rankLabel?: string;
  nodeNameLabel?: string;
  /** Exact graph-local thread refs aligned with `threads`. */
  threadRefs: readonly ThreadRef[];
  /** Callback fired when a stream label should toggle lane collapse. */
  onToggleStream?: (threadId: TraceThreadId, stream: TraceThread, threadRef: ThreadRef) => void;
  isCollapsed?: boolean;
  /** CSS font stack used by legend text labels. */
  fontFamily?: string;
  /** RGBA color used by thread labels in the legend. */
  threadTextColor?: readonly [number, number, number, number];
};

type StreamLabelDatum = {
  /** Trace thread represented by this label. */
  stream: TraceThread;
  /** Exact graph-local thread ref represented by this label. */
  threadRef: ThreadRef;
  /** Display label rendered for the trace thread. */
  label: string;
  /** Trace-space X coordinate for the label. */
  x: number;
  /** Trace-space Z coordinate for the label. */
  z: number;
  /** Trace-space Y coordinate for the label. */
  yOffset: number;
  /** Whether this stream has multiple lanes and can be toggled. */
  hasLanes: boolean;
  /** Whether the stream is currently visible. */
  visible: boolean;
};

type TraceLegendLayerState = {
  streamLabelData: readonly StreamLabelDatum[];
  hoveredLabelData: readonly StreamLabelDatum[];
};
const EMPTY_LEGEND_LABELS: readonly StreamLabelDatum[] = Object.freeze([]);

export class TraceLegendLayer extends CompositeLayer<TraceLegendLayerProps> {
  static layerName = 'TraceLegendLayer';
  static defaultProps: Required<Omit<TraceLegendLayerProps, keyof LayerProps>> = {
    threads: [],
    traceLayout: undefined!,
    settings: undefined!,
    rankIndex: undefined!,
    rankProcessRef: undefined!,
    rankLabel: undefined!,
    nodeNameLabel: undefined!,
    threadRefs: [],
    isCollapsed: false,
    onToggleStream: undefined!,
    fontFamily: DEFAULT_TRACE_FONT_FAMILY,
    threadTextColor: TRACE_COLOR.THREAD_TEXT,
  };

  /** Prepares label rows only when trace layout changes, not on hover or camera movement. */
  override updateState({ props, oldProps }: UpdateParameters<this>): void {
    const state = this.state as Partial<TraceLegendLayerState> | undefined;
    if (
      !state?.streamLabelData ||
      props.threads !== oldProps.threads ||
      props.threadRefs !== oldProps.threadRefs ||
      props.traceLayout !== oldProps.traceLayout ||
      props.rankProcessRef !== oldProps.rankProcessRef ||
      props.isCollapsed !== oldProps.isCollapsed
    ) {
      this.setState({
        streamLabelData: props.isCollapsed
          ? EMPTY_LEGEND_LABELS
          : this.getStreamLabelData(props.threads),
        hoveredLabelData: EMPTY_LEGEND_LABELS,
      });
    }
  }

  override getBounds() {
    const { traceLayout, threads, rankProcessRef, rankLabel, nodeNameLabel } = this.props;
    const rankLayout = getTraceLayoutProcessLayoutByRef(traceLayout, rankProcessRef);
    const threadLayouts = threads
      .map((_, streamIndex) => this.getStreamLayoutForStream(streamIndex))
      .filter((layout): layout is ThreadLayout => Boolean(layout));
    const nodeNameBounds =
      nodeNameLabel && rankLayout
        ? getTextLabelBounds({
            x: 0,
            y: rankLayout.labelY ?? 0,
            text: nodeNameLabel,
            textAnchor: 'end',
            size: LEGEND_NODE_NAME_SIZE,
            maxWidth: LEGEND_NODE_NAME_MAX_WIDTH,
            pixelOffset: [-LEGEND_NODE_NAME_BACKGROUND_PADDING[0], 2],
            backgroundPadding: LEGEND_NODE_NAME_BACKGROUND_PADDING,
          })
        : null;
    const rankLabelBounds =
      rankLabel && rankLayout
        ? getTextLabelBounds({
            x: 0,
            y: rankLayout.labelY ?? 0,
            text: rankLabel,
            textAnchor: 'start',
            size: LEGEND_RANK_LABEL_SIZE,
            maxWidth: LEGEND_RANK_LABEL_MAX_WIDTH,
            pixelOffset: [LEGEND_RANK_LABEL_BACKGROUND_PADDING[0], 3],
            backgroundPadding: LEGEND_RANK_LABEL_BACKGROUND_PADDING,
          })
        : null;

    return expandBounds(
      combineBounds([
        getStreamLayoutBounds(threadLayouts, traceLayout.currentBounds[1][0]),
        getProcessLayoutBounds(rankLayout),
        nodeNameBounds,
        rankLabelBounds,
      ]),
    );
  }

  // Make sure the layer's click fires
  getPickingInfo({ info, sourceLayer }: GetPickingInfoParams): PickingInfo {
    info.layer = sourceLayer;
    return info;
  }

  private getStreamLayoutForStream(streamIndex: number): ThreadLayout | null {
    const { traceLayout, rankProcessRef } = this.props;
    const threadRef = this.props.threadRefs[streamIndex];
    if (threadRef == null) {
      return null;
    }
    return (
      traceLayout.threadLayoutMapByRef.get(threadRef) ??
      getTraceLayoutProcessLayoutByRef(traceLayout, rankProcessRef)?.threadLayouts?.[streamIndex] ??
      null
    );
  }

  private getStreamLabelData(threads: readonly TraceThread[]): StreamLabelDatum[] {
    return threads
      .map((stream, streamIndex) => {
        const layout = this.getStreamLayoutForStream(streamIndex);
        if (!layout) {
          return null;
        }
        const hasLanes = Boolean(layout.lanes && layout.lanes.laneCount > 1);
        const label = getTraceLegendThreadLabel(stream.name, layout, stream.threadId);
        const laneYPositions = layout.lanes?.laneYPositions;
        const yOffset =
          laneYPositions && laneYPositions.length > 0
            ? getMinimumLaneYPosition(laneYPositions)
            : Number.isFinite(layout.yPosition)
              ? layout.yPosition
              : 0;
        const threadRef = layout.threadRef ?? this.props.threadRefs[streamIndex];
        if (threadRef == null) {
          return null;
        }
        return {
          stream,
          threadRef,
          label,
          x: 0,
          z: 0,
          yOffset,
          hasLanes,
          visible: layout.visible,
        } satisfies StreamLabelDatum;
      })
      .filter((datum): datum is StreamLabelDatum => Boolean(datum));
  }

  renderLayers() {
    const { threads, rankIndex, isCollapsed, fontFamily, threadTextColor } = this.props;

    const state = this.state as Partial<TraceLegendLayerState> | undefined;
    const labelData = state?.streamLabelData ?? this.getStreamLabelData(threads);
    const hoveredLabelData = state?.hoveredLabelData ?? EMPTY_LEGEND_LABELS;
    const layoutDensity = getLayoutDensityPreset(this.props.settings.layoutDensity);

    // Text labels for threads
    const streamLabelSize = layoutDensity.streamLabelFontSize;
    const streamLabelLayer = new TextLayer<StreamLabelDatum, { rankIndex: number }>(
      this.getSubLayerProps({
        id: `legend-stream-names`,
        visible: !isCollapsed,
      }),
      {
        data: labelData,
        getPosition: (item: StreamLabelDatum) => [item.x, item.yOffset, item.z],
        getPixelOffset: [LEGEND_STREAM_LABEL_LEFT_INSET_PX, 0],
        getText: (item: StreamLabelDatum) =>
          item.visible ? (item.hasLanes ? item.label.slice(2) : item.label) : '',
        getTextAnchor: 'start',
        getAlignmentBaseline: 'center',
        getColor: threadTextColor,
        getSize: streamLabelSize * SPAN_LABEL_FONT_SIZE_COMMON_UNIT_SCALE,
        sizeUnits: 'common',
        sizeMaxPixels: Number.MAX_SAFE_INTEGER,
        _subLayerProps: {
          characters: {
            type: TraceSpanLabelMultiIconLayer,
          },
        },
        wordBreak: 'break-word',
        maxWidth: 300,
        fontFamily,
        fontWeight: 500,
        // Build glyphs from prepared thread labels, including disclosure markers and Unicode names.
        characterSet: 'auto',
        // Labels remain hoverable even when lane folding is not enabled.
        pickable: true,
        onHover: (info: PickingInfo<StreamLabelDatum>) => {
          const hovered = info.object?.visible ? info.object : undefined;
          if (hovered !== (this.state as TraceLegendLayerState).hoveredLabelData[0]) {
            this.setState({ hoveredLabelData: hovered ? [hovered] : EMPTY_LEGEND_LABELS });
          }
        },
        parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
        rankIndex,
        onClick: (info: PickingInfo<StreamLabelDatum>) => {
          const selected = info.object;
          if (!selected || !this.props.onToggleStream || !selected.hasLanes) {
            return;
          }
          this.props.onToggleStream(selected.stream.threadId, selected.stream, selected.threadRef);
        },
      },
    );

    // A single non-pickable overlay paints the hovered pill without updating every label's
    // color attribute. Its tint follows the theme's label color in both light and dark modes.
    const hoverLayer = streamLabelLayer.clone({
      id: `${streamLabelLayer.id}-hover`,
      data: hoveredLabelData,
      pickable: false,
      background: true,
      backgroundBorderRadius: 4,
      backgroundPadding: [4, 2],
      getBackgroundColor: [threadTextColor![0], threadTextColor![1], threadTextColor![2], 36],
    });
    // Share prepared data and interaction handlers; reserve a fixed marker column so leaf
    // names align with expandable threads without embedding control glyphs in their text.
    const disclosureLayer = new IconLayer<StreamLabelDatum>(
      this.getSubLayerProps({ id: 'thread-disclosure', visible: !isCollapsed }),
      {
        data: labelData,
        iconAtlas: THREAD_CHEVRON_ATLAS,
        iconMapping: THREAD_CHEVRON_MAPPING,
        getIcon: (item) => (item.label.startsWith('▸') ? 'collapsed' : 'expanded'),
        getPosition: (item) => [item.x, item.yOffset, item.z],
        getPixelOffset: [LEGEND_STREAM_LABEL_LEFT_INSET_PX - 10, 0],
        getSize: (item) => (item.visible && item.hasLanes ? 24 : 0),
        // Keep the transparent interior clickable, not just the thin SVG strokes.
        alphaCutoff: 0,
        sizeUnits: 'pixels',
        getColor: threadTextColor,
        pickable: true,
        onClick: streamLabelLayer.props.onClick,
        onHover: streamLabelLayer.props.onHover,
        parameters: { blend: true, depthWriteEnabled: false, depthCompare: 'always' },
      },
    );
    return [streamLabelLayer, disclosureLayer, hoverLayer];
  }
}

function getMinimumLaneYPosition(laneYPositions: readonly number[]): number {
  let minimumYPosition = laneYPositions[0] ?? 0;
  for (let index = 1; index < laneYPositions.length; index++) {
    const laneYPosition = laneYPositions[index]!;
    if (laneYPosition < minimumYPosition) {
      minimumYPosition = laneYPosition;
    }
  }
  return minimumYPosition;
}
