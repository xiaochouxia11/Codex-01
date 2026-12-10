import { CompositeLayer } from '@deck.gl/core';
import { LineLayer, TextLayer } from '@deck.gl/layers';

import { formatTimeMs, TRACE_COLOR } from '../../trace';

import type {
  Color,
  CompositeLayerProps,
  DefaultProps,
  Layer,
  LayerProps,
  UpdateParameters,
} from '@deck.gl/core';
import type { TextLayerProps } from '@deck.gl/layers';

/** Endpoint of a completed measurement that can be highlighted or adjusted. */
export type TimeMeasureBoundary = 'start' | 'end';

/** Renderer-owned, implementation-independent time range in milliseconds. */
export type TimeMeasureLayerRange = {
  /** Beginning of the measured interval, in milliseconds. */
  readonly startTimeMs: number;
  /** End of the measured interval, in milliseconds. */
  readonly endTimeMs: number;
};

/** Minimal structural interaction contract consumed by the measurement renderer. */
export type TimeMeasureLayerSelectionState = {
  /** Current lifecycle phase of the host-owned measurement interaction. */
  readonly phase: 'idle' | 'selecting-start' | 'selecting-end' | 'selected';
  /** Cursor position on the measurement time axis, in milliseconds. */
  readonly cursorTimeMs: number | null;
  /** Anchored endpoint of an interval that is currently being selected. */
  readonly draftStartTimeMs: number | null;
  /** Completed measurement boundary currently under the pointer, if any. */
  readonly hoveredBoundary?: TimeMeasureBoundary | null;
  /** Completed measurement boundary currently being dragged, if any. */
  readonly adjustingBoundary?: TimeMeasureBoundary | null;
};

/** Public deck.gl properties accepted by the reusable time-measurement layer. */
export type TimeMeasureLayerProps = LayerProps & CompositeLayerProps & _TimeMeasureLayerProps;

/** Measurement-specific properties that do not depend on a widget or host application. */
export type _TimeMeasureLayerProps = {
  /** Theme-owned color used for the hovered or actively adjusted boundary. */
  activeBoundaryColor?: Color;
  /** Theme-owned color used for committed boundaries and header ticks. */
  boundaryColor?: Color;
  /** Optional duration-label text color. Defaults to the boundary color. */
  labelColor?: Color;
  /** Optional duration-label fill. Defaults to a contrasting inverse of its text color. */
  labelBackgroundColor?: Color;
  /** CSS font family used by the duration label. */
  fontFamily?: TextLayerProps['fontFamily'];
  /** Duration-label size, in screen pixels. */
  fontSize?: number;
  /** Optional caller-owned prefix retained for compatibility with existing integrations. */
  layerIdPrefix?: string;
  /** Theme-owned color used for the moving selection cursor. */
  previewBoundaryColor?: Color;
  /** Current host-owned selection state, independently of the interaction implementation. */
  selectionState?: TimeMeasureLayerSelectionState;
  /** Committed time range, or null before an interval has been selected. */
  timeMeasureRange: TimeMeasureLayerRange | null;
  /** Lower vertical extent of measurement boundaries, in common coordinates. */
  yMin?: number;
  /** Upper vertical extent of measurement boundaries, in common coordinates. */
  yMax?: number;
};

/** Renders a host-owned time measurement using only public deck.gl primitives. */
export class TimeMeasureLayer extends CompositeLayer<TimeMeasureLayerProps> {
  static override layerName = 'TimeMeasureLayer';

  /** Theme-aware defaults preserve compatibility for existing direct layer consumers. */
  static override defaultProps: DefaultProps<_TimeMeasureLayerProps> = {
    activeBoundaryColor: TRACE_COLOR.RESIZE_FOCUS,
    boundaryColor: TRACE_COLOR.THREAD_TEXT,
    fontFamily: TextLayer.defaultProps.fontFamily,
    fontSize: 12,
    previewBoundaryColor: TRACE_COLOR.DEPENDENCY_LINE,
    yMin: 0,
    yMax: 100,
  };

  declare state: TimeMeasureLayerRenderState;

  /** Prepares immutable geometry once per measurement-state change. */
  override updateState({ props }: UpdateParameters<this>): void {
    const previousState = this.state as Partial<TimeMeasureLayerRenderState>;
    const selection = props.selectionState;
    const yMin = props.yMin ?? 0;
    const yMax = props.yMax ?? 100;
    const phase = selection?.phase;
    const cursorTimeMs = selection?.cursorTimeMs ?? null;
    const draftStartTimeMs = selection?.draftStartTimeMs ?? null;
    const hoveredBoundary = selection?.hoveredBoundary ?? null;
    const adjustingBoundary = selection?.adjustingBoundary ?? null;
    const range = props.timeMeasureRange;
    const isSelectingEnd = phase === 'selecting-end';
    const previewStartTimeMs = phase === 'selecting-start' ? cursorTimeMs : null;
    const fixedPreviewTimeMs = isSelectingEnd ? draftStartTimeMs : null;
    const previewEndTimeMs = isSelectingEnd ? cursorTimeMs : null;
    const hasDraftRange = isSelectingEnd && draftStartTimeMs !== null && cursorTimeMs !== null;
    const activeStartTimeMs = hasDraftRange
      ? Math.min(draftStartTimeMs, cursorTimeMs)
      : (range?.startTimeMs ?? null);
    const activeEndTimeMs = hasDraftRange
      ? Math.max(draftStartTimeMs, cursorTimeMs)
      : (range?.endTimeMs ?? null);
    const activeBoundary = adjustingBoundary ?? hoveredBoundary;
    const activeBoundaryTimeMs = adjustingBoundary
      ? cursorTimeMs
      : activeBoundary && range
        ? range[activeBoundary === 'start' ? 'startTimeMs' : 'endTimeMs']
        : null;

    const nextState = {
      activeBoundaryData: prepareVerticalLine(
        previousState.activeBoundaryData,
        activeBoundaryTimeMs,
        yMin,
        yMax,
      ),
      committedBoundaryData: prepareCommittedBoundaries(
        previousState.committedBoundaryData,
        range,
        yMin,
        yMax,
      ),
      headerConnectorData: prepareHeaderConnector(
        previousState.headerConnectorData,
        activeStartTimeMs,
        activeEndTimeMs,
      ),
      headerLabelData: prepareHeaderLabel(
        previousState.headerLabelData,
        activeStartTimeMs,
        activeEndTimeMs,
      ),
      headerTickData: prepareHeaderTicks(
        previousState.headerTickData,
        activeStartTimeMs,
        activeEndTimeMs,
      ),
      labelBackgroundColor:
        props.labelBackgroundColor ??
        prepareLabelBackgroundColor(
          previousState.labelBackgroundColor,
          props.labelColor ?? props.boundaryColor ?? TRACE_COLOR.THREAD_TEXT,
        ),
      previewEndData: prepareVerticalLine(
        previousState.previewEndData,
        previewEndTimeMs,
        yMin,
        yMax,
      ),
      previewFixedStartData: prepareVerticalLine(
        previousState.previewFixedStartData,
        fixedPreviewTimeMs,
        yMin,
        yMax,
      ),
      previewStartData: prepareVerticalLine(
        previousState.previewStartData,
        previewStartTimeMs,
        yMin,
        yMax,
      ),
    } satisfies TimeMeasureLayerRenderState;

    if (
      nextState.activeBoundaryData !== previousState.activeBoundaryData ||
      nextState.committedBoundaryData !== previousState.committedBoundaryData ||
      nextState.headerConnectorData !== previousState.headerConnectorData ||
      nextState.headerLabelData !== previousState.headerLabelData ||
      nextState.headerTickData !== previousState.headerTickData ||
      nextState.labelBackgroundColor !== previousState.labelBackgroundColor ||
      nextState.previewEndData !== previousState.previewEndData ||
      nextState.previewFixedStartData !== previousState.previewFixedStartData ||
      nextState.previewStartData !== previousState.previewStartData
    ) {
      this.setState(nextState);
    }
  }

  /** Presents prepared measurement geometry without rebuilding data or accessors. */
  override renderLayers(): Layer[] {
    const state = this.ensureRenderState();
    const {
      activeBoundaryColor = TRACE_COLOR.RESIZE_FOCUS,
      boundaryColor = TRACE_COLOR.THREAD_TEXT,
      labelColor = boundaryColor,
      fontFamily,
      fontSize = 12,
      previewBoundaryColor = TRACE_COLOR.DEPENDENCY_LINE,
      selectionState,
      timeMeasureRange,
    } = this.props;
    const headerVisible = state.headerTickData.length > 0;
    const committedBoundaryVisible =
      !selectionState?.adjustingBoundary &&
      timeMeasureRange !== null &&
      timeMeasureRange.startTimeMs !== timeMeasureRange.endTimeMs;

    return [
      new LineLayer<TimeMeasureLineDatum>(
        this.getSubLayerProps({
          id: 'time-measure-preview-start',
          visible: state.previewStartData.length > 0,
        }),
        {
          data: state.previewStartData,
          getSourcePosition: getLineSourcePosition,
          getTargetPosition: getLineTargetPosition,
          getColor: previewBoundaryColor,
          getWidth: MEASURE_BOUNDARY_WIDTH_PX,
          pickable: false,
          widthUnits: 'pixels',
        },
      ),
      new LineLayer<TimeMeasureLineDatum>(
        this.getSubLayerProps({
          id: 'time-measure-preview-start-fixed',
          visible: state.previewFixedStartData.length > 0,
        }),
        {
          data: state.previewFixedStartData,
          getSourcePosition: getLineSourcePosition,
          getTargetPosition: getLineTargetPosition,
          getColor: activeBoundaryColor,
          getWidth: MEASURE_BOUNDARY_WIDTH_PX,
          pickable: false,
          widthUnits: 'pixels',
        },
      ),
      new LineLayer<TimeMeasureLineDatum>(
        this.getSubLayerProps({
          id: 'time-measure-preview-end',
          visible: state.previewEndData.length > 0,
        }),
        {
          data: state.previewEndData,
          getSourcePosition: getLineSourcePosition,
          getTargetPosition: getLineTargetPosition,
          getColor: previewBoundaryColor,
          getWidth: MEASURE_BOUNDARY_WIDTH_PX,
          pickable: false,
          widthUnits: 'pixels',
        },
      ),
      new LineLayer<TimeMeasureLineDatum>(
        this.getSubLayerProps({
          id: 'time-delta-header-side-bars',
          visible: headerVisible,
        }),
        {
          data: state.headerTickData,
          getSourcePosition: getLineSourcePosition,
          getTargetPosition: getLineTargetPosition,
          getColor: boundaryColor,
          getWidth: MEASURE_BOUNDARY_WIDTH_PX,
          pickable: false,
          widthUnits: 'pixels',
        },
      ),
      new LineLayer<TimeMeasureLineDatum>(
        this.getSubLayerProps({
          id: 'time-delta-header-connector',
          visible: headerVisible,
        }),
        {
          data: state.headerConnectorData,
          getSourcePosition: getLineSourcePosition,
          getTargetPosition: getLineTargetPosition,
          getColor: boundaryColor,
          getWidth: HEADER_CONNECTOR_WIDTH_PX,
          pickable: false,
          widthUnits: 'pixels',
        },
      ),
      new TextLayer<TimeMeasureLabelDatum>(
        this.getSubLayerProps({
          id: 'time-delta-header-label',
          visible: headerVisible,
        }),
        {
          background: true,
          backgroundPadding: LABEL_BACKGROUND_PADDING,
          characterSet: DURATION_LABEL_CHARACTER_SET,
          data: state.headerLabelData,
          fontFamily,
          getAlignmentBaseline: 'center',
          getBackgroundColor: state.labelBackgroundColor,
          getColor: labelColor,
          getPosition: getLabelPosition,
          getSize: fontSize,
          getText: getLabelText,
          getTextAnchor: 'middle',
          pickable: false,
        },
      ),
      new LineLayer<TimeMeasureLineDatum>(
        this.getSubLayerProps({
          id: 'time-delta',
          visible: committedBoundaryVisible,
        }),
        {
          data: state.committedBoundaryData,
          getSourcePosition: getLineSourcePosition,
          getTargetPosition: getLineTargetPosition,
          getColor: boundaryColor,
          getWidth: MEASURE_BOUNDARY_WIDTH_PX,
          pickable: false,
          widthUnits: 'pixels',
        },
      ),
      new LineLayer<TimeMeasureLineDatum>(
        this.getSubLayerProps({
          id: 'time-measure-active-boundary',
          visible: state.activeBoundaryData.length > 0,
        }),
        {
          data: state.activeBoundaryData,
          getSourcePosition: getLineSourcePosition,
          getTargetPosition: getLineTargetPosition,
          getColor: activeBoundaryColor,
          getWidth: ACTIVE_BOUNDARY_WIDTH_PX,
          pickable: false,
          widthUnits: 'pixels',
        },
      ),
    ];
  }

  /** Initializes prepared state for callers that inspect a layer outside deck.gl's lifecycle. */
  private ensureRenderState(): TimeMeasureLayerRenderState {
    if (!this.state) {
      this.state = {} as TimeMeasureLayerRenderState;
      this.updateState({
        props: this.props,
        oldProps: {} as TimeMeasureLayerProps,
      } as UpdateParameters<this>);
    }
    return this.state;
  }
}

/** Immutable coordinates of one measurement line. */
type TimeMeasureLineDatum = {
  /** Start position in measurement coordinates. */
  readonly sourcePosition: readonly [number, number];
  /** End position in measurement coordinates. */
  readonly targetPosition: readonly [number, number];
};

/** Immutable position and formatted content of a measurement duration label. */
type TimeMeasureLabelDatum = {
  /** Header position centered between the measured interval endpoints. */
  readonly position: readonly [number, number];
  /** Human-readable elapsed duration. */
  readonly text: string;
};

/** Prepared data retained by deck.gl for the active measurement layer instance. */
type TimeMeasureLayerRenderState = {
  /** Highlight geometry for the hovered or actively adjusted boundary. */
  readonly activeBoundaryData: readonly TimeMeasureLineDatum[];
  /** Full-height geometry for the committed interval endpoints. */
  readonly committedBoundaryData: readonly TimeMeasureLineDatum[];
  /** Horizontal connector spanning the active interval in the header. */
  readonly headerConnectorData: readonly TimeMeasureLineDatum[];
  /** Formatted duration label centered over the active interval. */
  readonly headerLabelData: readonly TimeMeasureLabelDatum[];
  /** Vertical endpoint ticks shown in the measurement header. */
  readonly headerTickData: readonly TimeMeasureLineDatum[];
  /** Prepared label fill, independent of measurement line colors. */
  readonly labelBackgroundColor: Color;
  /** Cursor geometry while choosing the end of the measured interval. */
  readonly previewEndData: readonly TimeMeasureLineDatum[];
  /** Anchored endpoint geometry while choosing the end of the interval. */
  readonly previewFixedStartData: readonly TimeMeasureLineDatum[];
  /** Cursor geometry while choosing the start of the measured interval. */
  readonly previewStartData: readonly TimeMeasureLineDatum[];
};

const ACTIVE_BOUNDARY_WIDTH_PX = 3;
const DURATION_LABEL_CHARACTER_SET = '-0123456789.dhmsµ';
const EMPTY_LABEL_DATA: readonly TimeMeasureLabelDatum[] = Object.freeze([]);
const EMPTY_LINE_DATA: readonly TimeMeasureLineDatum[] = Object.freeze([]);
const HEADER_CONNECTOR_WIDTH_PX = 1;
const HEADER_TICK_HEIGHT = 7;
const LABEL_BACKGROUND_PADDING: readonly [number, number] = [4, 2];
const LABEL_VERTICAL_OFFSET = 10;
const MEASURE_BOUNDARY_WIDTH_PX = 2;

/** Returns a prepared line's start position without allocating an accessor per render. */
function getLineSourcePosition(datum: TimeMeasureLineDatum): readonly [number, number] {
  return datum.sourcePosition;
}

/** Returns a prepared line's end position without allocating an accessor per render. */
function getLineTargetPosition(datum: TimeMeasureLineDatum): readonly [number, number] {
  return datum.targetPosition;
}

/** Returns a prepared duration-label position without allocating an accessor per render. */
function getLabelPosition(datum: TimeMeasureLabelDatum): readonly [number, number] {
  return datum.position;
}

/** Returns a prepared duration-label string without allocating an accessor per render. */
function getLabelText(datum: TimeMeasureLabelDatum): string {
  return datum.text;
}

/** Reuses a full-height line while its projected time and vertical bounds remain unchanged. */
function prepareVerticalLine(
  previousData: readonly TimeMeasureLineDatum[] | undefined,
  timeMs: number | null,
  yMin: number,
  yMax: number,
): readonly TimeMeasureLineDatum[] {
  if (timeMs === null) {
    return EMPTY_LINE_DATA;
  }
  const previousLine = previousData?.[0];
  if (
    previousData?.length === 1 &&
    previousLine?.sourcePosition[0] === timeMs &&
    previousLine.sourcePosition[1] === yMin &&
    previousLine.targetPosition[1] === yMax
  ) {
    return previousData;
  }
  return [{ sourcePosition: [timeMs, yMin], targetPosition: [timeMs, yMax] }];
}

/** Prepares committed boundary geometry independently of hover and drag-cursor updates. */
function prepareCommittedBoundaries(
  previousData: readonly TimeMeasureLineDatum[] | undefined,
  range: TimeMeasureLayerRange | null,
  yMin: number,
  yMax: number,
): readonly TimeMeasureLineDatum[] {
  if (!range) {
    return EMPTY_LINE_DATA;
  }
  const previousStart = previousData?.[0];
  const previousEnd = previousData?.[1];
  if (
    previousData?.length === 2 &&
    previousStart?.sourcePosition[0] === range.startTimeMs &&
    previousEnd?.sourcePosition[0] === range.endTimeMs &&
    previousStart.sourcePosition[1] === yMin &&
    previousStart.targetPosition[1] === yMax
  ) {
    return previousData;
  }
  return [
    {
      sourcePosition: [range.startTimeMs, yMin],
      targetPosition: [range.startTimeMs, yMax],
    },
    {
      sourcePosition: [range.endTimeMs, yMin],
      targetPosition: [range.endTimeMs, yMax],
    },
  ];
}

/** Prepares the pair of header endpoint ticks for a non-empty measurement. */
function prepareHeaderTicks(
  previousData: readonly TimeMeasureLineDatum[] | undefined,
  startTimeMs: number | null,
  endTimeMs: number | null,
): readonly TimeMeasureLineDatum[] {
  if (startTimeMs === null || endTimeMs === null || startTimeMs === endTimeMs) {
    return EMPTY_LINE_DATA;
  }
  if (
    previousData?.length === 2 &&
    previousData[0]?.sourcePosition[0] === startTimeMs &&
    previousData[1]?.sourcePosition[0] === endTimeMs
  ) {
    return previousData;
  }
  return [
    { sourcePosition: [startTimeMs, 0], targetPosition: [startTimeMs, -HEADER_TICK_HEIGHT] },
    { sourcePosition: [endTimeMs, 0], targetPosition: [endTimeMs, -HEADER_TICK_HEIGHT] },
  ];
}

/** Prepares the horizontal connector for a non-empty measurement header. */
function prepareHeaderConnector(
  previousData: readonly TimeMeasureLineDatum[] | undefined,
  startTimeMs: number | null,
  endTimeMs: number | null,
): readonly TimeMeasureLineDatum[] {
  if (startTimeMs === null || endTimeMs === null || startTimeMs === endTimeMs) {
    return EMPTY_LINE_DATA;
  }
  const previousLine = previousData?.[0];
  if (
    previousData?.length === 1 &&
    previousLine?.sourcePosition[0] === startTimeMs &&
    previousLine.targetPosition[0] === endTimeMs
  ) {
    return previousData;
  }
  return [
    {
      sourcePosition: [startTimeMs, -HEADER_TICK_HEIGHT],
      targetPosition: [endTimeMs, -HEADER_TICK_HEIGHT],
    },
  ];
}

/** Prepares the formatted duration label only when the active interval changes. */
function prepareHeaderLabel(
  previousData: readonly TimeMeasureLabelDatum[] | undefined,
  startTimeMs: number | null,
  endTimeMs: number | null,
): readonly TimeMeasureLabelDatum[] {
  if (startTimeMs === null || endTimeMs === null || startTimeMs === endTimeMs) {
    return EMPTY_LABEL_DATA;
  }
  const midpoint = (startTimeMs + endTimeMs) / 2;
  const durationLabel = formatTimeMs(Math.abs(endTimeMs - startTimeMs), { space: false });
  const previousLabel = previousData?.[0];
  if (
    previousData?.length === 1 &&
    previousLabel?.position[0] === midpoint &&
    previousLabel.text === durationLabel
  ) {
    return previousData;
  }
  return [{ position: [midpoint, -LABEL_VERTICAL_OFFSET], text: durationLabel }];
}

/** Derives the default duration-label background from its text color. */
function prepareLabelBackgroundColor(
  previousColor: Color | undefined,
  boundaryColor: Color,
): Color {
  const red = 255 - (boundaryColor[0] ?? 0);
  const green = 255 - (boundaryColor[1] ?? 0);
  const blue = 255 - (boundaryColor[2] ?? 0);
  if (
    previousColor?.[0] === red &&
    previousColor[1] === green &&
    previousColor[2] === blue &&
    previousColor[3] === 255
  ) {
    return previousColor;
  }
  return [red, green, blue, 255];
}
