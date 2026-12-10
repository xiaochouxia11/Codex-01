import * as arrow from 'apache-arrow';
import { describe, expect, it, vi } from 'vitest';

import { buildTraceSqlArrowTables } from '../analysis/trace-sql-tables';
import { createStaticTraceGraphRuntimeSource } from '../trace-chunk-store';
import {
  collectDehydratedTraceChunkTransferables,
  dehydrateTraceChunkData,
  hydrateTraceChunkData,
} from '../trace-chunk-transport';
import { buildArrowChromeTraceFile } from '../loaders/chrome-trace-loader/chrome-trace-writer';
import { TraceGraph } from '../trace-graph/trace-graph';
import { createBlockForProcess, createProcess } from '../trace-graph/trace-graph-test-fixtures';
import {
  buildArrowTraceSpanSidecarTableFromRows,
  buildTraceChunkDataFromTraceProcesses,
  buildTraceSpanSidecarTablesByProcessId,
  toTraceSpanArrowSidecarRow,
} from './arrow-trace';
import { deserializeArrowTraceJson } from './arrow-trace-json';

import type {
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceProcess,
  TraceProcessId,
  TraceSpan,
} from '../trace-graph/trace-types';

describe('direct Arrow span-sidecar ingestion', () => {
  it('projects persisted source fields without reading ingestion-only span arrays', () => {
    const span = createSidecarSourceSpan('unread-sidecar-arrays');
    span.keywords = ['visible-keyword'];
    span.userData = { component: 'visible detail' };
    const readUnusedArray = vi.fn(() => {
      throw new Error('Persisted sidecars must not materialize ingestion-only dependency arrays.');
    });
    Object.defineProperties(span, {
      sameProcessDependencyIds: { configurable: true, get: readUnusedArray },
      crossProcessDependencyEndpoints: { configurable: true, get: readUnusedArray },
    });
    const process = createSidecarProcess('direct-source', [span]);

    const sidecar = buildTraceSpanSidecarTablesByProcessId([process])[
      'direct-source' as TraceProcessId
    ];

    expect(sidecar?.numRows).toBe(1);
    expect(Array.from(sidecar?.getChild('keywords')?.get(0) ?? [])).toEqual(['visible-keyword']);
    expect(deserializeArrowTraceJson(sidecar?.getChild('userDataJson')?.get(0))).toEqual({
      component: 'visible detail',
    });
    expect(readUnusedArray).not.toHaveBeenCalled();
  });

  it('preserves exact Arrow bytes for nullable Unicode details and secondary timings', () => {
    const ordinarySpan = createSidecarSourceSpan('ordinary');
    delete ordinarySpan.keywords;
    delete ordinarySpan.userData;

    const unicodeSpan = createSidecarSourceSpan('span-雪-🙂');
    unicodeSpan.keywords = ['α', '🙂漢', ''];
    unicodeSpan.crossProcessEndpointId = 'endpoint-雪' as TraceCrossProcessEndpointId;
    unicodeSpan.userData = {
      label: 'snow-雪-🙂',
      nested: { exact: 9_007_199_254_740_993n },
      values: [null, 'β', { count: 2 }],
      grouped: new Map([['key-🙂', 'value-雪']]),
      unique: new Set(['α', 'β']),
    };
    unicodeSpan.timings['secondary-雪'] = {
      status: 'not-finished',
      startTimeMs: 1.25,
      endTimeMs: 3.5,
      durationMs: 2.25,
      durationMsAsString: '2.25 ms',
    };

    const spans = [ordinarySpan, unicodeSpan];
    const process = createSidecarProcess('unicode-rank', spans);
    const sidecar = buildTraceSpanSidecarTablesByProcessId([process])[
      'unicode-rank' as TraceProcessId
    ];
    const compatibilitySidecar = buildArrowTraceSpanSidecarTableFromRows(
      spans.map(toTraceSpanArrowSidecarRow),
    );

    expect(sidecar).toBeDefined();
    expect(arrow.tableToIPC(sidecar!)).toEqual(arrow.tableToIPC(compatibilitySidecar));
    expect(sidecar?.getChild('userDataJson')?.get(0)).toBeNull();
    expect(Array.from(sidecar?.getChild('keywords')?.get(0) ?? [])).toEqual([]);
    expect(Array.from(sidecar?.getChild('keywords')?.get(1) ?? [])).toEqual(['α', '🙂漢', '']);
    expect(sidecar?.getChild('crossProcessEndpointId')?.get(1)).toBe('endpoint-雪');
    expect(deserializeArrowTraceJson(sidecar?.getChild('userDataJson')?.get(1))).toEqual({
      label: 'snow-雪-🙂',
      nested: { exact: 9_007_199_254_740_993n },
      values: [null, 'β', { count: 2 }],
      grouped: { 'key-🙂': 'value-雪' },
      unique: ['α', 'β'],
    });
    const timingProjection = sidecar?.getChild('timings')?.get(1) as
      Record<string, unknown> | null | undefined;
    expect(timingProjection?.['secondary-雪']).toMatchObject({
      status_code: 1,
      start_time_ms: 1.25,
      end_time_ms: 3.5,
      duration_ms: 2.25,
    });
    expect(unicodeSpan.userData?.grouped).toBeInstanceOf(Map);
    expect(unicodeSpan.userData?.unique).toBeInstanceOf(Set);
  });

  it('can skip bulky compatibility user data after declared attributes are projected', () => {
    const span = createSidecarSourceSpan('lean-sidecar');
    span.userData = {
      category: 'kernel',
      payload: 'details that stay parser-local',
    };
    const process = createSidecarProcess('lean-rank', [span]);

    const chunk = buildTraceChunkDataFromTraceProcesses([process], {
      declaredSpanAttributePaths: [['category']],
      retainSpanUserDataJson: false,
    })[0]!;
    const spanTable = chunk.spanTable as unknown as {
      getChild(name: string): { get(index: number): unknown } | null;
    };

    expect(spanTable.getChild('category')?.get(0)).toBe('kernel');
    expect(chunk.spanSidecarTable?.getChild('userDataJson')?.get(0)).toBeNull();
    expect(Array.from(chunk.spanSidecarTable?.getChild('keywords')?.get(0) ?? [])).toEqual([]);
  });

  it('preserves empty and special-key process ownership without retaining compatibility rows', () => {
    const firstSpan = createSidecarSourceSpan('prototype-safe');
    firstSpan.userData = { label: 'prototype-safe' };
    const secondSpan = createSidecarSourceSpan('constructor-safe');
    secondSpan.userData = { label: 'constructor-safe' };
    const processes = [
      createSidecarProcess('__proto__', [firstSpan]),
      createSidecarProcess('constructor', [secondSpan]),
      createSidecarProcess('empty', []),
    ];

    const sidecars = buildTraceSpanSidecarTablesByProcessId(processes);

    expect(Object.keys(sidecars)).toEqual(['__proto__', 'constructor', 'empty']);
    expect(sidecars['__proto__' as TraceProcessId]?.numRows).toBe(1);
    expect(sidecars['constructor' as TraceProcessId]?.numRows).toBe(1);
    expect(sidecars['empty' as TraceProcessId]?.numRows).toBe(0);
    expect(Object.getPrototypeOf(sidecars)).toBe(Object.prototype);
  });

  it('keeps timing-key ownership and enumeration unchanged without per-span key arrays', () => {
    const span = createSidecarSourceSpan('timing-key-ownership');
    const originalTiming = span.timings.test!;
    const inheritedTiming = { ...originalTiming, startTimeMs: 100 };
    const ownSecondaryTiming = { ...originalTiming, startTimeMs: 2 };
    span.timings = Object.assign(Object.create({ inherited: inheritedTiming }), {
      test: originalTiming,
      'own-雪': ownSecondaryTiming,
    }) as TraceSpan['timings'];
    Object.defineProperty(span.timings, 'hidden', {
      enumerable: false,
      value: inheritedTiming,
    });
    const process = createSidecarProcess('timing-rank', [span]);

    const sidecar = buildTraceSpanSidecarTablesByProcessId([process])[
      'timing-rank' as TraceProcessId
    ];
    const timingProjection = sidecar?.getChild('timings')?.get(0) as
      Record<string, unknown> | null | undefined;

    expect(Object.keys(timingProjection ?? {})).toEqual(['own-雪']);
    expect(timingProjection?.['own-雪']).toMatchObject({ start_time_ms: 2 });
    expect(timingProjection?.inherited).toBeUndefined();
    expect(timingProjection?.hidden).toBeUndefined();
  });

  it('keeps public compatibility row copies independent from source arrays', () => {
    const span = createSidecarSourceSpan('compatibility-copy');
    span.sameProcessDependencyIds.push('source-dependency' as TraceDependencyId);
    span.crossProcessDependencyEndpoints.push({
      type: 'cross-process-dependency-endpoint',
      endpointId: 'endpoint-compatibility' as TraceCrossProcessEndpointId,
      spanId: span.spanId,
      startRankNum: 0,
      endRankNum: 1,
      waitTimeMs: 2,
      waiting: false,
      waitNotFinished: false,
      userData: { label: 'remote-worker' },
    });

    const sidecar = toTraceSpanArrowSidecarRow(span);
    expect(sidecar.crossProcessDependencyEndpoints).toStrictEqual([
      {
        endpointId: 'endpoint-compatibility',
        spanId: span.spanId,
        startRankNum: 0,
        endRankNum: 1,
        waitTimeMs: 2,
        waiting: false,
        waitNotFinished: false,
        userData: { label: 'remote-worker' },
      },
    ]);
    sidecar.sameProcessDependencyIds.push('sidecar-only');
    sidecar.crossProcessDependencyEndpoints[0]!.waitTimeMs = 99;

    expect(span.sameProcessDependencyIds).toEqual(['source-dependency']);
    expect(span.crossProcessDependencyEndpoints[0]?.waitTimeMs).toBe(2);
  });

  it('retains inspector metadata, SQL safety, worker ownership, and Chrome export', () => {
    const span = createSidecarSourceSpan('transport-🙂');
    span.keywords = ['keyword-雪'];
    span.userData = { label: 'private-visible-detail-🙂', nested: { exact: 11n } };
    const process = createSidecarProcess('transport-rank', [span]);
    const sourceChunk = buildTraceChunkDataFromTraceProcesses([process])[0]!;
    const dehydrated = dehydrateTraceChunkData(sourceChunk);
    const transferables = collectDehydratedTraceChunkTransferables(dehydrated);
    const transferred = structuredClone(dehydrated, { transfer: transferables });
    const hydrated = hydrateTraceChunkData(transferred);
    const runtime = createStaticTraceGraphRuntimeSource({
      identityKey: 'direct-sidecar-transfer',
      name: 'Direct sidecar transfer',
      chunks: [hydrated],
    });
    const graph = new TraceGraph(runtime);
    const spanRef = graph.getSpanRefById(span.spanId);

    expect(graph.getSpanDetailSource(spanRef!)?.userData).toEqual(span.userData);
    expect(graph.getSpanDetailSource(spanRef!)?.keywords).toEqual(['keyword-雪']);

    const sqlSpans = buildTraceSqlArrowTables(graph).find((table) => table.name === 'spans');
    expect(sqlSpans?.table.getChild('span_id')?.get(0)).toBe('transport-🙂');
    expect(sqlSpans?.table.schema.fields.some((field) => field.name === 'userDataJson')).toBe(
      false,
    );

    const exportedSpan = buildArrowChromeTraceFile(runtime.traceDataset, {
      includeUserData: true,
    }).traceEvents.find((event) => event.name === 'transport-🙂');
    expect(exportedSpan?.args).toMatchObject({
      userData: { label: 'private-visible-detail-🙂', nested: { exact: '11' } },
    });
  });
});

/** Creates one canonical source span without allocating sidecar-only compatibility objects. */
function createSidecarSourceSpan(spanId: string): TraceSpan {
  return createBlockForProcess({
    spanId,
    processId: 'rank',
    threadId: 'thread-1',
    name: spanId,
    startTimeMs: 1,
    endTimeMs: 4,
  });
}

/** Creates one process that retains its exact source span array until parser publication. */
function createSidecarProcess(processId: string, spans: TraceSpan[]): TraceProcess {
  return createProcess({
    processId,
    rankNum: 0,
    threadId: 'thread-1',
    spans,
  });
}
