import { TRACE_SPAN_FILTER_MASK_DURATION, TRACE_SPAN_FILTER_MASK_NONE } from './trace-graph-types';

import type { ArrowTraceSpanSidecarTable, ArrowTraceSpanTable } from '../ingestion/arrow-trace';
import type {
  TraceSpanDurationFilterColumn,
  TraceSpanDurationFilterColumns,
  TraceSpanFilterMask,
} from './trace-graph-types';
import type * as arrow from 'apache-arrow';

/** Binds primary and selected timing duration columns without materializing any span rows. */
export function bindTraceSpanDurationFilterColumns(params: {
  /** Canonical span table containing primary timing durations. */
  readonly spanTable: Readonly<ArrowTraceSpanTable>;
  /** Optional row-aligned sidecar containing non-primary Arrow timing projections. */
  readonly spanSidecarTable?: Readonly<ArrowTraceSpanSidecarTable>;
  /** Named timing projection selected by the active duration filter. */
  readonly timingKey: string;
}): TraceSpanDurationFilterColumns {
  const spanTable = params.spanTable as unknown as {
    /** Resolves one nullable canonical Arrow child vector. */
    getChild<Value>(name: string): TraceSpanDurationFilterColumn<Value> | null | undefined;
  };
  const timingsColumn = params.spanSidecarTable?.getChild('timings') as
    arrow.Vector<arrow.Struct<arrow.TypeMap>> | null | undefined;
  const timingFieldIndex =
    timingsColumn?.type.children.findIndex((field) => field.name === params.timingKey) ?? -1;
  const selectedTiming =
    timingFieldIndex < 0
      ? null
      : (timingsColumn?.getChildAt(timingFieldIndex) as
          arrow.Vector<arrow.Struct<arrow.TypeMap>> | null | undefined);
  const durationFieldIndex =
    selectedTiming?.type.children.findIndex((field) => field.name === 'duration_ms') ?? -1;
  const statusFieldIndex =
    selectedTiming?.type.children.findIndex((field) => field.name === 'status_code') ?? -1;

  return {
    primaryDuration: spanTable.getChild<number>('duration_ms') ?? null,
    primaryStatusCode: spanTable.getChild<number>('status_code') ?? null,
    selectedDuration:
      durationFieldIndex < 0
        ? null
        : ((selectedTiming?.getChildAt(durationFieldIndex) as
            TraceSpanDurationFilterColumn<number> | null | undefined) ?? null),
    selectedStatusCode:
      statusFieldIndex < 0
        ? null
        : ((selectedTiming?.getChildAt(statusFieldIndex) as
            TraceSpanDurationFilterColumn<number> | null | undefined) ?? null),
  };
}

/** Returns duration-filter provenance when the resolved timing falls below its threshold. */
export function getTraceSpanDurationFilterMatchMask(params: {
  /** Duration columns bound once for the current canonical span table. */
  readonly columns: Readonly<TraceSpanDurationFilterColumns>;
  /** Canonical Arrow row index whose selected duration should be inspected. */
  readonly rowIndex: number;
  /** Minimum inclusive duration configured for visible spans, in milliseconds. */
  readonly minDurationMs: number;
}): TraceSpanFilterMask {
  const selectedStatusCode = params.columns.selectedStatusCode?.get(params.rowIndex);
  const selectedDuration =
    selectedStatusCode === 2 ? params.columns.selectedDuration?.get(params.rowIndex) : undefined;
  const primaryStatusCode = params.columns.primaryStatusCode?.get(params.rowIndex);
  const durationMs =
    typeof selectedDuration === 'number' && Number.isFinite(selectedDuration)
      ? selectedDuration
      : primaryStatusCode === 2
        ? params.columns.primaryDuration?.get(params.rowIndex)
        : undefined;
  return typeof durationMs === 'number' &&
    Number.isFinite(durationMs) &&
    durationMs < params.minDurationMs
    ? TRACE_SPAN_FILTER_MASK_DURATION
    : TRACE_SPAN_FILTER_MASK_NONE;
}
