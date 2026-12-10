import { getLayoutDensityPreset } from '../trace-layout/trace-geometry-layout-computation';
import { getTraceLayoutProcessLayoutByRef } from '../trace-layout/trace-layout';

import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type {
  ProcessLayout,
  TraceLayout,
  TraceLayoutRow,
  TraceProcessActivityInterval,
} from '../trace-layout/trace-layout';
import type { TracePreparedProcessRow, TraceViewBounds } from './trace-prepared-scene';

/** Binary collapsed-overview attributes with full-precision trace-coordinate positions. */
export type TraceCollapsedActivityAttributeData = {
  /** Number of activity rectangles represented by the packed attributes. */
  readonly length: number;
  /** Attributes consumed directly by the collapsed-overview block layer. */
  readonly attributes: {
    /** XYZ origins, retaining the precision of the original position accessor. */
    readonly getPosition: {
      /** Packed trace-coordinate origins. */
      readonly value: Float64Array;
      /** Number of position components per rectangle. */
      readonly size: 3;
    };
    /** Signed rectangle widths and heights. */
    readonly getSize: {
      /** Packed rectangle dimensions. */
      readonly value: Float32Array;
      /** Number of size components per rectangle. */
      readonly size: 2;
    };
    /** Per-rectangle RGB colors with full opacity before layer-level fading. */
    readonly getFillColor: {
      /** Packed RGBA color bytes. */
      readonly value: Uint8Array;
      /** Number of color components per rectangle. */
      readonly size: 4;
    };
  };
};

/** Prepared foreground activity rectangles and their process-picking ownership. */
export type TraceDeckBinaryCollapsedActivityData = {
  /** Downward density geometry; explicit finite heights keep their authored sign. */
  readonly data: TraceCollapsedActivityAttributeData;
  /** Upward density geometry sharing the downward positions and colors. */
  readonly upData: TraceCollapsedActivityAttributeData;
  /** Whether drawing all downward activity before the process layers preserves painter order. */
  readonly canBatchDownward: boolean;
  /** Whether drawing all upward activity before the process layers preserves painter order. */
  readonly canBatchUpward: boolean;
  /** Union of complete finite downward rectangles, including signed dimensions. */
  readonly bounds: TraceViewBounds | null;
  /** Union of complete finite upward rectangles, including signed dimensions. */
  readonly upBounds: TraceViewBounds | null;
  /** Original input-row metadata references in input order. */
  readonly processRows: readonly TraceLayoutRow[];
  /** Shared process-row owner index for each rectangle in either direction. */
  readonly processRowIndices: Uint32Array;
};

/** Streams canonical collapsed rows into final geometry buffers without interval copies. */
export function buildTraceDeckBinaryCollapsedActivityData(params: {
  /** Prepared process rows whose activity intervals may be rendered. */
  readonly rows: readonly TracePreparedProcessRow[];
  /** Canonical process layouts that determine collapse state and vertical origins. */
  readonly traceLayout: Readonly<TraceLayout>;
  /** Layout density that determines the inset above the activity rectangles. */
  readonly settings: Pick<TraceVisSettings, 'layoutDensity'>;
}): TraceDeckBinaryCollapsedActivityData | null {
  const { rows, traceLayout, settings } = params;
  let length = 0;
  let ownerBandsOrdered = true;
  let previousBandBottom = -Infinity;
  for (const preparedRow of rows) {
    const processLayout = getCollapsedProcessLayout(traceLayout, preparedRow.row);
    if (!processLayout) {
      ownerBandsOrdered = false;
      continue;
    }
    const bandTop = processLayout.yOffset;
    const bandHeight = processLayout.yHeight;
    const bandBottom = bandTop + bandHeight;
    if (
      !Number.isFinite(bandTop) ||
      !Number.isFinite(bandHeight) ||
      bandHeight < 0 ||
      !Number.isFinite(bandBottom) ||
      bandTop < previousBandBottom
    ) {
      ownerBandsOrdered = false;
    }
    previousBandBottom = bandBottom;
    if (processLayout.isCollapsed === true) {
      length += preparedRow.collapsedActivityIntervals.length;
    }
  }
  if (length === 0) return null;

  const positions = new Float64Array(length * 3);
  const sizes = new Float32Array(length * 2);
  const upSizes = new Float32Array(length * 2);
  const fillColors = new Uint8Array(length * 4);
  const processRows = new Array<TraceLayoutRow>(rows.length);
  const processRowIndices = new Uint32Array(length);
  const overviewTopGap = getLayoutDensityPreset(settings.layoutDensity).overviewTopGap;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let upMinY = Infinity;
  let upMaxY = -Infinity;
  let outputIndex = 0;
  let downwardGeometrySafe = true;
  let upwardGeometrySafe = true;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const preparedRow = rows[rowIndex];
    processRows[rowIndex] = preparedRow.row;
    const processLayout = getCollapsedProcessLayout(traceLayout, preparedRow.row);
    if (processLayout?.isCollapsed !== true) continue;

    const intervals = preparedRow.collapsedActivityIntervals;
    const maxActivity = getMaximumFiniteActivity(intervals);
    const originY = processLayout.yOffset + overviewTopGap;
    for (const interval of intervals) {
      const positionOffset = outputIndex * 3;
      const sizeOffset = outputIndex * 2;
      const colorOffset = outputIndex * 4;
      const x = interval.startX;
      const y = originY + (interval.yOffset ?? 0);
      let height: number;
      let upHeight: number;
      if (interval.height != null && Number.isFinite(interval.height)) {
        height = interval.height;
        upHeight = height;
      } else {
        const normalized = maxActivity > 0 ? Math.min(1, interval.activity / maxActivity) : 0;
        height = 0.1 + normalized * (0.8 - 0.1);
        upHeight = -height;
      }

      positions[positionOffset] = x;
      positions[positionOffset + 1] = y;
      positions[positionOffset + 2] = 0;
      sizes[sizeOffset] = interval.endX - interval.startX;
      sizes[sizeOffset + 1] = height;
      upSizes[sizeOffset] = sizes[sizeOffset];
      upSizes[sizeOffset + 1] = upHeight;
      fillColors[colorOffset] = interval.color?.[0] ?? 54;
      fillColors[colorOffset + 1] = interval.color?.[1] ?? 54;
      fillColors[colorOffset + 2] = interval.color?.[2] ?? 54;
      fillColors[colorOffset + 3] = 255;
      processRowIndices[outputIndex] = rowIndex;

      const emittedHeight = sizes[sizeOffset + 1];
      const emittedUpHeight = upSizes[sizeOffset + 1];
      const startsWithinOwner = Number.isFinite(y) && y >= processLayout.yOffset;
      // Negative heights can extend backward even further under the pixel-size minimum.
      // Forward extent is unrestricted: later process layers already painted over it.
      if (!startsWithinOwner || !Number.isFinite(emittedHeight) || emittedHeight < 0) {
        downwardGeometrySafe = false;
      }
      if (!startsWithinOwner || !Number.isFinite(emittedUpHeight) || emittedUpHeight < 0) {
        upwardGeometrySafe = false;
      }

      const endX = x + sizes[sizeOffset];
      const endY = y + emittedHeight;
      const upEndY = y + emittedUpHeight;
      if (
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Number.isFinite(endX) &&
        Number.isFinite(endY) &&
        Number.isFinite(upEndY)
      ) {
        minX = Math.min(minX, x, endX);
        maxX = Math.max(maxX, x, endX);
        minY = Math.min(minY, y, endY);
        maxY = Math.max(maxY, y, endY);
        upMinY = Math.min(upMinY, y, upEndY);
        upMaxY = Math.max(upMaxY, y, upEndY);
      }
      outputIndex++;
    }
  }

  const positionAttribute = { value: positions, size: 3 } as const;
  const colorAttribute = { value: fillColors, size: 4 } as const;
  return {
    data: {
      length,
      attributes: {
        getPosition: positionAttribute,
        getSize: { value: sizes, size: 2 },
        getFillColor: colorAttribute,
      },
    },
    upData: {
      length,
      attributes: {
        getPosition: positionAttribute,
        getSize: { value: upSizes, size: 2 },
        getFillColor: colorAttribute,
      },
    },
    canBatchDownward: ownerBandsOrdered && downwardGeometrySafe,
    canBatchUpward: ownerBandsOrdered && upwardGeometrySafe,
    bounds: Number.isFinite(minX)
      ? [
          [minX, minY],
          [maxX, maxY],
        ]
      : null,
    upBounds: Number.isFinite(minX)
      ? [
          [minX, upMinY],
          [maxX, upMaxY],
        ]
      : null,
    processRows,
    processRowIndices,
  };
}

/** Uses the normal constant-time row lookup without trusting stale ref-indexed mirrors. */
function getCollapsedProcessLayout(
  traceLayout: Readonly<TraceLayout>,
  row: TraceLayoutRow,
): ProcessLayout | undefined {
  const indexedLayout = traceLayout.processLayouts[row.rankIndex];
  return indexedLayout?.processRef === row.processRef
    ? indexedLayout
    : getTraceLayoutProcessLayoutByRef(traceLayout, row.processRef);
}

/** Preserves the per-process finite-only maximum used by the foreground density accessor. */
function getMaximumFiniteActivity(intervals: readonly TraceProcessActivityInterval[]): number {
  let maximum = 0;
  for (const interval of intervals) {
    if (Number.isFinite(interval.activity)) maximum = Math.max(maximum, interval.activity);
  }
  return maximum;
}
