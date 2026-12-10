import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { buildArrowTraceSpanSidecarTableFromColumns } from './ingestion/arrow-trace';
import { encodeTraceSpanTimingStatusCode } from './ingestion/trace-span-timing-status-code';
import { buildSyntheticArrowTraceFixture } from './test-stubs/synthetic-arrow-trace';
import { finalizeTraceChunkData, traceChunkHasSpanRefRow } from './trace-chunk';
import { buildTraceChunkSourceDependencyTable } from './trace-chunk-data';
import { encodeChunkRef, encodeProcessRef } from './trace-graph/trace-id-encoder';

import type { ArrowTraceSpanSidecarTable, ArrowTraceSpanTable } from './ingestion/arrow-trace';
import type { TraceChunk } from './trace-chunk';
import type { TraceChunkData } from './trace-chunk-data';

describe('finalized trace chunk owner preparation', () => {
  it('binds the span row count and external identity vector once for populated identities', () => {
    const data = createFinalizationChunkData(64);
    const externalIdColumn = data.spanTable.getChild('external_span_id');
    if (!externalIdColumn) {
      throw new Error('Expected one populated synthetic external identity vector.');
    }
    const readRowCount = vi.spyOn(data.spanTable, 'numRows', 'get');
    const readColumn = vi.spyOn(data.spanTable, 'getChild');
    const readExternalId = vi.spyOn(externalIdColumn, 'get');
    readColumn.mockImplementation((columnName) =>
      columnName === 'external_span_id' ? externalIdColumn : null,
    );

    const chunk = finalizeChunk(data);

    expect(readRowCount).toHaveBeenCalledOnce();
    expect(readColumn).toHaveBeenCalledExactlyOnceWith('external_span_id');
    expect(readExternalId).toHaveBeenCalledTimes(64);
    expect(chunk.metadata).toEqual({ rowCount: 64, hasWindowRows: false });
    expect(chunk.indexes.externalSpanIdByRowIndex).toHaveLength(64);
    expect(chunk.indexes.parentExternalSpanIdByRowIndex).toHaveLength(64);
  });

  it.each(['absent', 'empty'] as const)(
    'skips H100-shaped null external identities with %s source dependencies',
    (sourceDependencies) => {
      const baseData = withExternalSpanIds(
        createFinalizationChunkData(2_048),
        Array.from({ length: 2_048 }, () => null),
      );
      const data =
        sourceDependencies === 'empty'
          ? { ...baseData, sourceDependencyTable: buildTraceChunkSourceDependencyTable([]) }
          : baseData;
      const externalIdColumn = data.spanTable.getChild('external_span_id');
      if (!externalIdColumn) {
        throw new Error('Expected the all-null H100-shaped external identity vector.');
      }
      const readRowCount = vi.spyOn(data.spanTable, 'numRows', 'get');
      const readColumn = vi.spyOn(data.spanTable, 'getChild').mockReturnValue(externalIdColumn);
      const readExternalId = vi.spyOn(externalIdColumn, 'get');

      const chunk = finalizeChunk(data);

      expect(readRowCount).toHaveBeenCalledOnce();
      expect(readColumn).toHaveBeenCalledExactlyOnceWith('external_span_id');
      expect(readExternalId).not.toHaveBeenCalled();
      expect(chunk.indexes.externalSpanIdByRowIndex).toEqual([]);
      expect(chunk.indexes.parentExternalSpanIdByRowIndex).toEqual([]);
      expect(chunk.indexes.rowIndexByExternalSpanId.size).toBe(0);
      expect(chunk.indexes.sourceDependencyRowsByEndExternalSpanId.size).toBe(0);
      expect(chunk.metadata.rowCount).toBe(2_048);
    },
  );

  it('preserves actual row bounds when the external identity column is absent', () => {
    const data = createFinalizationChunkData(64);
    vi.spyOn(data.spanTable, 'getChild').mockReturnValue(null);
    const chunk = finalizeChunk(data);
    const readRowCount = vi.spyOn(chunk.spanTable, 'numRows', 'get');

    expect(chunk.indexes.externalSpanIdByRowIndex).toEqual([]);
    expect(chunk.indexes.parentExternalSpanIdByRowIndex).toEqual([]);
    expect(chunk.metadata.rowCount).toBe(64);
    expect(traceChunkHasSpanRefRow(chunk, -1)).toBe(false);
    expect(traceChunkHasSpanRefRow(chunk, 0)).toBe(true);
    expect(traceChunkHasSpanRefRow(chunk, 63)).toBe(true);
    expect(traceChunkHasSpanRefRow(chunk, 64)).toBe(false);
    expect(traceChunkHasSpanRefRow(chunk, Number.NaN)).toBe(false);
    expect(readRowCount).not.toHaveBeenCalled();
  });

  it('retains source dependency indexes when every external identity is null', () => {
    const data = {
      ...withExternalSpanIds(createFinalizationChunkData(2), [null, null]),
      sourceDependencyTable: buildTraceChunkSourceDependencyTable([
        {
          dependencyKind: 'parent',
          startExternalSpanId: 'parent',
          endExternalSpanId: 'child',
          waitMode: 'start-to-start',
        },
      ]),
    };

    const chunk = finalizeChunk(data);

    expect(chunk.indexes.externalSpanIdByRowIndex).toEqual([null, null]);
    expect(chunk.indexes.parentExternalSpanIdByRowIndex).toEqual([null, null]);
    expect(chunk.indexes.sourceDependencyRowsByEndExternalSpanId.get('child')).toEqual([0]);
    expect(chunk.metadata.rowCount).toBe(2);
  });

  it.each([
    { label: 'finished secondary timing', status: 'finished', expected: false },
    { label: 'unfinished secondary timing', status: 'not-finished', expected: true },
    { label: 'null secondary timing', status: null, expected: false },
    {
      label: 'null outer timing struct',
      status: 'not-finished',
      invalidateParent: true,
      expected: false,
    },
    {
      label: 'null inner timing struct',
      status: 'not-finished',
      invalidateTiming: true,
      expected: false,
    },
  ] as const)('finalizes $label exactly once', ({ status, expected, ...options }) => {
    const sidecarTable = createTimingSidecar([
      status === null ? null : encodeTraceSpanTimingStatusCode(status),
      encodeTraceSpanTimingStatusCode('finished'),
    ]);
    const timings = sidecarTable.getChild('timings');
    const secondaryTiming = timings?.getChildAt(0);
    if (!timings || !secondaryTiming) {
      throw new Error('Expected nested Arrow secondary timing projections.');
    }
    if ('invalidateParent' in options) {
      timings.data[0]?.setValid(0, false);
    }
    if ('invalidateTiming' in options) {
      secondaryTiming.data[0]?.setValid(0, false);
    }

    const chunk = finalizeChunk({
      ...createFinalizationChunkData(2),
      spanSidecarTable: sidecarTable,
    });

    expect(chunk.metadata.hasUnfinishedTimingProjection === true).toBe(expected);
  });

  it('preserves sliced and multiple-batch secondary timing semantics', () => {
    const finished = encodeTraceSpanTimingStatusCode('finished');
    const unfinished = encodeTraceSpanTimingStatusCode('not-finished');

    for (const [sidecarTable, expected] of [
      [createTimingSidecar([unfinished, finished, finished]).slice(1, 3), false],
      [createTimingSidecar([finished, finished, unfinished]).slice(1, 3), true],
      [createTimingSidecar([finished]).concat(createTimingSidecar([unfinished])), true],
    ] as const) {
      const chunk = finalizeChunk({
        ...createFinalizationChunkData(2),
        spanSidecarTable: sidecarTable as ArrowTraceSpanSidecarTable,
      });

      expect(chunk.metadata.hasUnfinishedTimingProjection === true).toBe(expected);
    }
  });

  it('summarizes legacy opaque timing columns without decoding their rows', () => {
    const data = createFinalizationChunkData(2);
    const legacySidecarTable = buildArrowTraceSpanSidecarTableFromColumns({
      rowCount: 2,
      timingsJson: [null, null],
    });
    const legacySpanTable = data.spanTable.assign(
      new arrow.Table({ timingsJson: arrow.vectorFromArray([null, null], new arrow.Utf8()) }),
    ) as unknown as ArrowTraceSpanTable;

    expect(
      finalizeChunk({ ...data, spanSidecarTable: legacySidecarTable }).metadata
        .hasUnfinishedTimingProjection,
    ).toBe(true);
    expect(
      finalizeChunk({ ...data, spanTable: legacySpanTable }).metadata.hasUnfinishedTimingProjection,
    ).toBe(true);
  });

  it('uses primary unfinished diagnostics without opening optional timing vectors', () => {
    const data = createFinalizationChunkData(2);
    const sidecarTable = createTimingSidecar([
      encodeTraceSpanTimingStatusCode('finished'),
      encodeTraceSpanTimingStatusCode('finished'),
    ]);
    const readSidecarColumn = vi.spyOn(sidecarTable, 'getChild');

    const chunk = finalizeChunk({
      ...data,
      spanSidecarTable: sidecarTable,
      diagnostics: { ...data.diagnostics, unfinishedSpanCount: 1 },
    });

    expect(chunk.metadata.hasUnfinishedTimingProjection).toBe(true);
    expect(readSidecarColumn).not.toHaveBeenCalled();
  });
});

/** Creates one parser-local process owner backed by finished synthetic Arrow span columns. */
function createFinalizationChunkData(rowCount: number): TraceChunkData {
  const chunk = buildSyntheticArrowTraceFixture({
    identityKey: 'trace-finalized-owner-' + rowCount,
    rowCount,
    processCount: 1,
    threadsPerProcess: 1,
  }).chunks[0];
  if (!chunk) {
    throw new Error('Expected one process-scoped synthetic Arrow chunk.');
  }
  return chunk;
}

/** Replaces only one caller-owned external identity vector while preserving its other columns. */
function withExternalSpanIds(
  data: TraceChunkData,
  externalSpanIds: readonly (string | null)[],
): TraceChunkData {
  return {
    ...data,
    spanTable: data.spanTable.setChild(
      'external_span_id',
      arrow.vectorFromArray([...externalSpanIds], new arrow.Utf8()),
    ) as unknown as ArrowTraceSpanTable,
  };
}

/** Builds a nullable nested Arrow timing owner from caller-provided status codes. */
function createTimingSidecar(statusCodes: readonly (number | null)[]): ArrowTraceSpanSidecarTable {
  return buildArrowTraceSpanSidecarTableFromColumns({
    rowCount: statusCodes.length,
    timings: {
      secondary: {
        statusCode: [...statusCodes],
        startTimeMs: Array.from({ length: statusCodes.length }, () => 1),
        endTimeMs: Array.from({ length: statusCodes.length }, () => 2),
        durationMs: Array.from({ length: statusCodes.length }, () => 1),
      },
    },
  });
}

/** Promotes one parser-owned chunk into its immutable canonical finalized owner. */
function finalizeChunk(data: TraceChunkData, chunkIndex = 0): TraceChunk {
  return finalizeTraceChunkData({
    data,
    chunkIndex,
    chunkRef: encodeChunkRef(chunkIndex),
    processRefs: [encodeProcessRef(chunkIndex)],
  });
}
