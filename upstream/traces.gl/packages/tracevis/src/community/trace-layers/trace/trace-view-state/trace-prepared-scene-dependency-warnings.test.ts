import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildArrowTraceSameProcessDependencyTableFromColumns } from '../ingestion/arrow-trace';
import { buildSyntheticArrowTraceFixture } from '../test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from '../trace-chunk-graph-assembler';
import { TraceGraph } from '../trace-graph/trace-graph';
import {
  encodeLocalSpanRef,
  encodeSameProcessDependencyRef,
  encodeSpanRef,
} from '../trace-graph/trace-id-encoder';
import { DEFAULT_SUBMIT_MIN_WAIT_TIME_MS } from '../trace-graph/trace-settings';
import { buildTraceLayout } from '../trace-layout/trace-geometry-layout';
import { buildTracePreparedProcessRows } from './trace-prepared-scene';
import { DEFAULT_VIS_SETTINGS } from './trace-view-settings';

import type { ArrowTraceSameProcessDependencyTable } from '../ingestion/arrow-trace';
import type { TraceVisSettings } from '../trace-graph/trace-settings';
import type { TraceProcessId } from '../trace-graph/trace-types';

const WARNING_SCENE_SETTINGS = {
  ...DEFAULT_VIS_SETTINGS,
  showDependencies: true,
  showCrossProcessDependencies: false,
  sameProcessDependencyMode: 'warnings',
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
} satisfies TraceVisSettings;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('prepared same-process dependency warning selection', () => {
  it('never reads wait times for 64 ordinary non-SUBMIT dependency rows', () => {
    const { dependencyTable, buildRows } = createWarningDependencyScene(
      Array.from({ length: 64 }, () => [[], -1] as const),
    );
    const { keywordFlagsRead, waitTimeRead } = bindWarningDependencyColumnSpies(dependencyTable);

    const rows = buildRows();

    expect(rows[0]?.binaryDependencyLineData?.dependencies).toEqual([]);
    expect(keywordFlagsRead).toHaveBeenCalledTimes(64);
    expect(waitTimeRead).not.toHaveBeenCalled();
  });

  it('reads waits only for SUBMIT rows and preserves thresholds and nonfinite normalization', () => {
    const dependencyRows = [
      [[], -1],
      [['SUBMIT'], -1],
      [['SUBMIT'], 0],
      [['SUBMIT'], DEFAULT_SUBMIT_MIN_WAIT_TIME_MS - 1],
      [['SUBMIT'], DEFAULT_SUBMIT_MIN_WAIT_TIME_MS],
      [['SUBMIT'], DEFAULT_SUBMIT_MIN_WAIT_TIME_MS + 1],
      [['SUBMIT'], Number.NaN],
      [['SUBMIT'], Number.POSITIVE_INFINITY],
      [['SUBMIT'], Number.NEGATIVE_INFINITY],
      [['PARENT'], 0],
    ] as const;
    const { dependencyTable, buildRows } = createWarningDependencyScene(dependencyRows);
    const { waitTimeRead } = bindWarningDependencyColumnSpies(dependencyTable);

    const rows = buildRows();

    expect(Array.from(rows[0]?.binaryDependencyLineData?.dependencies ?? [])).toEqual(
      [1, 2, 3, 6, 7, 8].map((rowIndex) =>
        encodeSameProcessDependencyRef(encodeLocalSpanRef(0, rowIndex)),
      ),
    );
    const rowsWithReadWaits = new Set(waitTimeRead.mock.calls.map(([rowIndex]) => rowIndex));
    expect(Array.from(rowsWithReadWaits)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rowsWithReadWaits.has(0)).toBe(false);
    expect(rowsWithReadWaits.has(9)).toBe(false);
  });

  it('reads SUBMIT-mode wait durations only for already-selected binary geometry rows', () => {
    const dependencyRows = [
      [[], -1],
      [['SUBMIT'], DEFAULT_SUBMIT_MIN_WAIT_TIME_MS + 1],
      [['PARENT'], 0],
      [['SUBMIT'], Number.NaN],
    ] as const;
    const { dependencyTable, buildRows } = createWarningDependencyScene(dependencyRows, 'submit');
    const { dependencyColumnRead, waitTimeRead } =
      bindWarningDependencyColumnSpies(dependencyTable);

    const rows = buildRows();

    expect(Array.from(rows[0]?.binaryDependencyLineData?.dependencies ?? [])).toEqual(
      [1, 3].map((rowIndex) => encodeSameProcessDependencyRef(encodeLocalSpanRef(0, rowIndex))),
    );
    expect(waitTimeRead.mock.calls).toEqual([[1], [3]]);
    expect(
      dependencyColumnRead.mock.calls.filter(([columnName]) => columnName === 'waitTimeMs'),
    ).toHaveLength(1);
  });

  it('retains the dense all-mode path without reading keyword flags or wait durations', () => {
    const { dependencyTable, buildRows } = createWarningDependencyScene(
      [
        [[], 0],
        [['SUBMIT'], DEFAULT_SUBMIT_MIN_WAIT_TIME_MS],
        [['PARENT'], 0],
      ],
      'all',
    );
    const { keywordFlagsRead, waitTimeRead } = bindWarningDependencyColumnSpies(dependencyTable);

    const rows = buildRows();

    expect(Array.from(rows[0]?.binaryDependencyLineData?.dependencies ?? [])).toEqual(
      [0, 1, 2].map((rowIndex) => encodeSameProcessDependencyRef(encodeLocalSpanRef(0, rowIndex))),
    );
    expect(keywordFlagsRead).not.toHaveBeenCalled();
    expect(waitTimeRead).not.toHaveBeenCalled();
  });

  it('never reads warning columns when same-process dependencies are hidden', () => {
    const { dependencyTable, buildRows } = createWarningDependencyScene(
      [[['SUBMIT'], 0]],
      'warnings',
      { showDependencies: false },
    );
    const { keywordFlagsRead, waitTimeRead } = bindWarningDependencyColumnSpies(dependencyTable);

    const rows = buildRows();

    expect(rows[0]?.binaryDependencyLineData?.dependencies ?? []).toEqual([]);
    expect(keywordFlagsRead).not.toHaveBeenCalled();
    expect(waitTimeRead).not.toHaveBeenCalled();
  });

  it('keeps sliced canonical dependency vectors aligned without reading ordinary-row waits', () => {
    const { dependencyTable, buildRows } = createWarningDependencyScene(
      [
        [['SUBMIT'], 0],
        [[], 0],
        [['SUBMIT'], DEFAULT_SUBMIT_MIN_WAIT_TIME_MS - 1],
        [['PARENT'], 0],
      ],
      'warnings',
      {},
      (table) => table.slice(1) as unknown as ArrowTraceSameProcessDependencyTable,
    );
    const { waitTimeRead } = bindWarningDependencyColumnSpies(dependencyTable);

    const rows = buildRows();

    expect(Array.from(rows[0]?.binaryDependencyLineData?.dependencies ?? [])).toEqual([
      encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 1)),
    ]);
    expect(new Set(waitTimeRead.mock.calls.map(([rowIndex]) => rowIndex))).toEqual(new Set([1]));
  });

  it('skips wait reads for every process when multiple owners contain no SUBMIT rows', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'prepared-scene-warning-multiple-processes',
      processCount: 3,
      rowCount: 66,
      threadsPerProcess: 1,
    });
    const traceDataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'prepared-scene-warning-multiple-processes',
      ...fixture.materializationInputs,
    });
    const graph = new TraceGraph({ traceDataset, traceStore: fixture.traceStore });
    const layout = buildTraceLayout({ traceGraph: graph, settings: WARNING_SCENE_SETTINGS });
    const waitTimeReads = graph.processes.map((process) => {
      const table = graph.sameProcessDependencyTableMap[process.processId as TraceProcessId];
      if (!table) {
        throw new Error('Expected same-process wait durations for every process.');
      }
      return bindWarningDependencyColumnSpies(table).waitTimeRead;
    });

    const rows = buildTracePreparedProcessRows({
      graph,
      layout,
      settings: WARNING_SCENE_SETTINGS,
      includeSpans: false,
      includeOverflowLabels: false,
    });

    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.binaryDependencyLineData?.data.length === 0)).toBe(true);
    expect(waitTimeReads.every((waitTimeRead) => waitTimeRead.mock.calls.length === 0)).toBe(true);
  });
});

/** Binds stable borrowed Arrow field vectors so spies observe the production owner reads. */
function bindWarningDependencyColumnSpies(dependencyTable: ArrowTraceSameProcessDependencyTable) {
  const keywordFlagsColumn = dependencyTable.getChild('keywordFlags');
  const waitTimeColumn = dependencyTable.getChild('waitTimeMs');
  if (!keywordFlagsColumn || !waitTimeColumn) {
    throw new Error('Expected canonical same-process keyword flags and wait durations.');
  }
  const originalGetChild = dependencyTable.getChild.bind(dependencyTable);
  const dependencyColumnRead = vi.spyOn(dependencyTable, 'getChild').mockImplementation(((
    columnName: string,
  ) => {
    if (columnName === 'keywordFlags') {
      return keywordFlagsColumn;
    }
    if (columnName === 'waitTimeMs') {
      return waitTimeColumn;
    }
    return originalGetChild(columnName as never);
  }) as typeof dependencyTable.getChild);
  return {
    dependencyColumnRead,
    keywordFlagsRead: vi.spyOn(keywordFlagsColumn, 'get'),
    waitTimeRead: vi.spyOn(waitTimeColumn, 'get'),
  };
}

/** Builds a canonical owner-backed Arrow scene with independently controlled dependency flags. */
function createWarningDependencyScene(
  dependencyRows: ReadonlyArray<readonly [readonly string[], number]>,
  mode: TraceVisSettings['sameProcessDependencyMode'] = 'warnings',
  settingsOverrides: Partial<TraceVisSettings> = {},
  transformDependencyTable: (
    table: ArrowTraceSameProcessDependencyTable,
  ) => ArrowTraceSameProcessDependencyTable = (table) => table,
) {
  const fixture = buildSyntheticArrowTraceFixture({
    identityKey: 'prepared-scene-warning-' + mode + '-' + dependencyRows.length,
    processCount: 1,
    rowCount: Math.max(2, dependencyRows.length + 1),
    threadsPerProcess: 1,
  });
  const traceDataset = buildTraceDatasetFromReadyTraceChunks({
    name: 'prepared-scene-warning-' + mode,
    ...fixture.materializationInputs,
  });
  const processId = traceDataset.processes[0]?.processId;
  if (!processId) {
    throw new Error('Expected one owner-backed synthetic trace process.');
  }
  const dependencyTable = transformDependencyTable(
    buildArrowTraceSameProcessDependencyTableFromColumns({
      startSpanRef: dependencyRows.map((_, rowIndex) => encodeSpanRef(0, rowIndex)),
      endSpanRef: dependencyRows.map((_, rowIndex) => encodeSpanRef(0, rowIndex + 1)),
      waitMode: dependencyRows.map(() => 'end-to-start'),
      bidirectional: dependencyRows.map(() => false),
      waitTimeMs: dependencyRows.map(([, waitTimeMs]) => waitTimeMs),
      keywords: dependencyRows.map(([keywords]) => keywords),
      hasParentKeyword: dependencyRows.map(([keywords]) => keywords.includes('PARENT')),
    }),
  );
  const graph = new TraceGraph({
    traceDataset: {
      ...traceDataset,
      sameProcessDependencyTableMap: {
        ...traceDataset.sameProcessDependencyTableMap,
        [processId]: dependencyTable,
      },
    },
    traceStore: fixture.traceStore,
  });
  const settings: TraceVisSettings = {
    ...WARNING_SCENE_SETTINGS,
    sameProcessDependencyMode: mode,
    ...settingsOverrides,
  };
  const layout = buildTraceLayout({ traceGraph: graph, settings });
  return {
    dependencyTable,
    buildRows: () =>
      buildTracePreparedProcessRows({
        graph,
        layout,
        settings,
        includeSpans: false,
        includeOverflowLabels: false,
      }),
  };
}
