import { describe, expect, it } from 'vitest';

import {
  buildArrowTraceCrossProcessDependencyTable,
  buildTraceChunkDataFromTraceProcesses,
} from './ingestion/arrow-trace';
import { prepareChromeTraceWorkerResult } from './loaders/chrome-trace-loader/chrome-trace-worker';
import { createStaticTraceGraphRuntimeSource } from './trace-chunk-store';
import { materializeTraceCrossProcessDependenciesFromArrowTable } from './trace-graph/trace-cross-process-dependency-table';

const CROSS_PROCESS_TRACE_BYTES = new TextEncoder().encode(
  JSON.stringify({
    traceEvents: [
      { name: 'process_name', ph: 'M', pid: 1, tid: 11, args: { name: 'Browser' } },
      { name: 'process_name', ph: 'M', pid: 2, tid: 22, args: { name: 'GPU' } },
      { name: 'Submit', ph: 'X', pid: 1, tid: 11, ts: 1_000, dur: 2_000 },
      { name: 'Execute', ph: 'X', pid: 2, tid: 22, ts: 4_000, dur: 2_000 },
      { name: 'GPU flow', ph: 's', pid: 1, tid: 11, ts: 2_000, id: 'flow-1' },
      { name: 'GPU flow', ph: 'f', pid: 2, tid: 22, ts: 5_000, id: 'flow-1' },
    ],
  }),
).buffer;

describe('static cross-process Arrow dependency ownership', () => {
  it('retains a worker-built canonical dependency table by identity without object inputs', () => {
    const prepared = prepareChromeTraceWorkerResult(CROSS_PROCESS_TRACE_BYTES.slice(0));
    const crossProcessDependencyTable = buildArrowTraceCrossProcessDependencyTable(
      prepared.crossProcessDependencies,
    );

    const runtime = createStaticTraceGraphRuntimeSource({
      identityKey: 'worker-built-cross-process-dependencies',
      chunks: buildTraceChunkDataFromTraceProcesses(prepared.ranks),
      crossProcessDependencyTable,
    });

    expect(runtime.traceDataset.crossProcessDependencyTable).toBe(crossProcessDependencyTable);
    expect(runtime.traceDataset.stats.crossProcessDependencyCount).toBe(1);
    expect(
      materializeTraceCrossProcessDependenciesFromArrowTable({
        crossProcessDependencyTable: runtime.traceDataset.crossProcessDependencyTable,
      }),
    ).toEqual(prepared.crossProcessDependencies);
  });

  it('prefers a supplied Arrow table when a legacy object array is also present', () => {
    const prepared = prepareChromeTraceWorkerResult(CROSS_PROCESS_TRACE_BYTES.slice(0));
    const crossProcessDependencyTable = buildArrowTraceCrossProcessDependencyTable(
      prepared.crossProcessDependencies,
    );

    const runtime = createStaticTraceGraphRuntimeSource({
      identityKey: 'columnar-cross-process-dependency-precedence',
      chunks: buildTraceChunkDataFromTraceProcesses(prepared.ranks),
      crossProcessDependencies: [],
      crossProcessDependencyTable,
    });

    expect(runtime.traceDataset.crossProcessDependencyTable).toBe(crossProcessDependencyTable);
    expect(runtime.traceDataset.stats.crossProcessDependencyCount).toBe(1);
  });

  it('continues building dependency tables for compatibility object-array callers', () => {
    const prepared = prepareChromeTraceWorkerResult(CROSS_PROCESS_TRACE_BYTES.slice(0));

    const runtime = createStaticTraceGraphRuntimeSource({
      identityKey: 'legacy-cross-process-dependencies',
      chunks: buildTraceChunkDataFromTraceProcesses(prepared.ranks),
      crossProcessDependencies: prepared.crossProcessDependencies,
    });

    expect(runtime.traceDataset.crossProcessDependencyTable.numRows).toBe(1);
    expect(runtime.traceDataset.stats.crossProcessDependencyCount).toBe(1);
    expect(
      materializeTraceCrossProcessDependenciesFromArrowTable({
        crossProcessDependencyTable: runtime.traceDataset.crossProcessDependencyTable,
      }),
    ).toEqual(prepared.crossProcessDependencies);
  });
});
