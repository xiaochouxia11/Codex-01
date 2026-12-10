import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildJSONTrace,
  buildTraceRanksFromChromeTrace,
  materializeJSONTrace,
  parseChromeTrace,
} from 'traces.gl/trace-layers/trace';

import {
  loadTracevisExampleBytes,
  loadTracevisExampleJson,
  TRACEVIS_EXAMPLE_TRACES,
} from './tracevis-examples';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TRACEVIS_EXAMPLE_TRACES', () => {
  it('keeps declared tile statistics aligned with the parsed synthetic Chrome trace', () => {
    const example = TRACEVIS_EXAMPLE_TRACES[0]!;
    const chromeTrace = parseChromeTrace(example.traceJson!);
    const { ranks, crossProcessDependencies } = buildTraceRanksFromChromeTrace(chromeTrace);
    const traceGraph = buildJSONTrace(ranks, crossProcessDependencies, {
      name: example.name,
      spanLayout: example.spanLayout,
    });
    const stats = materializeJSONTrace(traceGraph).stats;

    expect({
      processCount: stats.processCount,
      threadCount: stats.threadCount,
      spanCount: stats.spanCount,
      dependencyCount: stats.dependencyCount,
    }).toEqual(example.stats!);
  });

  it('keeps declared tile statistics aligned with prebuilt custom-layout examples', () => {
    const manualExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'manual-layout-trace',
    )!;
    const traceGraph = buildJSONTrace(
      manualExample.ranks!,
      manualExample.crossProcessDependencies ?? [],
      {
        name: manualExample.name,
        spanLayout: manualExample.spanLayout,
      },
    );
    const materializedTraceGraph = materializeJSONTrace(traceGraph);
    const manualSpan = materializedTraceGraph.spanMap['manual-layout-render' as never];

    expect(materializedTraceGraph.spanLayout).toBe('manual');
    expect({
      processCount: materializedTraceGraph.stats.processCount,
      threadCount: materializedTraceGraph.stats.threadCount,
      spanCount: materializedTraceGraph.stats.spanCount,
      dependencyCount: materializedTraceGraph.stats.dependencyCount,
    }).toEqual(manualExample.stats);
    expect(manualSpan).toMatchObject({
      layoutTopY: 10.8,
      layoutHeight: 6,
    });
  });

  it('keeps public remote examples commit-pinned and opt-in', () => {
    const remoteExamples = TRACEVIS_EXAMPLE_TRACES.filter((example) => example.remoteSource);

    expect(remoteExamples).toHaveLength(4);
    for (const example of remoteExamples) {
      expect(example.traceJson).toBeUndefined();
      expect(example.remoteSource?.url).toContain('/cf5c715e767d1f153dec32047921c4c69e537a29/');
      expect(example.remoteSource?.url).toMatch(/^https:\/\/raw\.githubusercontent\.com\//);
      expect(example.remoteSource?.compressedSizeBytes).toBeGreaterThan(0);
      expect(example.remoteSource?.uncompressedSizeBytes).toBeGreaterThan(
        example.remoteSource?.compressedSizeBytes ?? 0,
      );
    }
  });

  it('keeps the bundled H100 fixture compressed and opt-in', () => {
    const fixtureExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'hta-h100-gpu-trace',
    );

    expect(fixtureExample).toMatchObject({
      name: 'Dense GPU Training: Compute, Communication & Overlap',
      formatLabel: 'PyTorch Profiler · H100 · NCCL',
      retainSpanUserDataJson: false,
      defaultConfiguration: {
        traceColorSchemeId: 'activity',
      },
    });
    expect(fixtureExample?.traceJson).toBeUndefined();
    expect(fixtureExample?.remoteSource).toBeUndefined();
    expect(fixtureExample?.fixtureSource).toMatchObject({
      url: expect.stringContaining('h100_trace.tracevis.json.gz'),
      sourceUrl: expect.stringContaining(
        'facebookresearch/HolisticTraceAnalysis/blob/3fe0cd2bfe1403077ed69134baca93caee47673e',
      ),
      description:
        'Explore six training steps with 274K CPU and GPU spans, including 38K GPU kernels. Follow CPU launches into GPU execution, HTA-derived critical-path arrows, and compute–communication overlap across multiple streams. Captures one rank of a two-rank distributed workload—not an all-ranks view.',
      origin: 'Meta Holistic Trace Analysis · PyTorch Profiler · rank 1 of 2',
      license: 'MIT',
      compressedSizeBytes: 5_128_267,
      uncompressedSizeBytes: 94_829_436,
    });
  });

  it('keeps the synthetic CPU-GPU training fixture compressed and opt-in', () => {
    const fixtureExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'cpu-gpu-training-causality',
    );

    expect(fixtureExample).toMatchObject({
      name: 'CPU ↔ GPU Training Causality',
      formatLabel: 'Synthetic PyTorch training step',
      defaultConfiguration: {
        traceColorSchemeId: 'activity',
      },
    });
    expect(fixtureExample?.traceJson).toBeUndefined();
    expect(fixtureExample?.remoteSource).toBeUndefined();
    expect(fixtureExample?.fixtureSource).toMatchObject({
      url: expect.stringContaining('cpu-gpu-training-causality.tracevis.json.gz'),
      description:
        'A compact synthetic training step with CPU preparation, asynchronous H→D copy, forward and backward GPU kernels, and a final CPU synchronization wait connected by causal flow arrows.',
      origin: 'traces.gl synthetic fixture',
      compressedSizeBytes: 768,
      uncompressedSizeBytes: 3_146,
    });
  });

  it('keeps the bundled all-ranks fixture compressed and opt-in', () => {
    const fixtureExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'all-ranks-distributed-trace',
    );

    expect(fixtureExample).toMatchObject({
      name: '4-GPU Distributed Transformer Training',
      formatLabel: 'PyTorch Profiler · NCCL · 4 ranks',
      defaultConfiguration: {
        traceColorSchemeId: 'activity',
        searchFilters: [{ query: 'ProfilerStep', searchScope: 'name', mode: 'exclude' }],
      },
    });
    expect(fixtureExample?.traceJson).toBeUndefined();
    expect(fixtureExample?.remoteSource).toBeUndefined();
    expect(fixtureExample?.fixtureSource).toMatchObject({
      url: expect.stringContaining('all-ranks.tracevis.json.gz'),
      description:
        'A 21M-parameter transformer trained on synthetic tokens across four GPUs using PyTorch DDP, with CPU operators, CUDA kernels, memory transfers, and NCCL all-reduce synchronization.',
      origin: 'traces.gl synthetic fixture · project-generated PyTorch DDP/NCCL workload',
      compressedSizeBytes: 1_327_293,
      uncompressedSizeBytes: 18_507_433,
    });
  });

  it('downloads and decompresses a selected same-origin bundled fixture', async () => {
    const fixtureExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'hta-h100-gpu-trace',
    )!;
    const traceEvents = [{ name: 'H100 kernel', ph: 'X', pid: 1, tid: 1, ts: 0, dur: 100 }];
    const compressedTrace = new Uint8Array(gzipSync(JSON.stringify(traceEvents)));
    const testExample = {
      ...fixtureExample,
      fixtureSource: {
        ...fixtureExample.fixtureSource!,
        url: '/fixtures/traces/h100_trace.tracevis.json.gz',
        compressedSizeBytes: compressedTrace.byteLength,
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(compressedTrace, {
        status: 200,
        headers: { 'content-length': String(compressedTrace.byteLength) },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(loadTracevisExampleJson(testExample)).resolves.toEqual({ traceEvents });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({ origin: window.location.origin }),
      expect.objectContaining({ cache: 'no-cache', credentials: 'omit' }),
    );
  });

  it('rejects bundled fixture URLs outside the current application origin', async () => {
    const fixtureExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'hta-h100-gpu-trace',
    )!;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      loadTracevisExampleBytes({
        ...fixtureExample,
        fixtureSource: {
          ...fixtureExample.fixtureSource!,
          url: 'https://example.com/h100_trace.tracevis.json.gz',
        },
      }),
    ).rejects.toThrow('Bundled trace fixtures must use the current application origin.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a bundled fixture transparently decompressed by the browser transport', async () => {
    const fixtureExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'hta-h100-gpu-trace',
    )!;
    const traceEvents = [{ name: 'Decoded H100 kernel', ph: 'X', pid: 1, tid: 1, ts: 0, dur: 75 }];
    const uncompressedTrace = new TextEncoder().encode(JSON.stringify(traceEvents));
    const compressedTrace = gzipSync(uncompressedTrace);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(uncompressedTrace, {
        status: 200,
        headers: {
          'content-encoding': 'gzip',
          'content-length': String(compressedTrace.byteLength),
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      loadTracevisExampleJson({
        ...fixtureExample,
        fixtureSource: {
          ...fixtureExample.fixtureSource!,
          url: '/fixtures/traces/h100_trace.tracevis.json.gz',
          compressedSizeBytes: compressedTrace.byteLength,
        },
      }),
    ).resolves.toEqual({ traceEvents });
  });

  it('downloads, decompresses, and validates a selected remote example', async () => {
    const remoteExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'chrome-devtools-threejs-gpu',
    )!;
    const traceEvents = [{ name: 'render', ph: 'X', pid: 1, tid: 1, ts: 0, dur: 100 }];
    const compressedTrace = new Uint8Array(gzipSync(JSON.stringify(traceEvents)));
    const testExample = {
      ...remoteExample,
      remoteSource: {
        ...remoteExample.remoteSource!,
        compressedSizeBytes: compressedTrace.byteLength,
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(compressedTrace, {
        status: 200,
        headers: { 'content-length': String(compressedTrace.byteLength) },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const onProgress = vi.fn();

    await expect(loadTracevisExampleJson(testExample, { onProgress })).resolves.toEqual({
      traceEvents,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: 'raw.githubusercontent.com' }),
      expect.objectContaining({ cache: 'force-cache', credentials: 'omit' }),
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'downloading', loadedBytes: 0 }),
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'downloading', loadedBytes: expect.any(Number) }),
    );
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'parsing', loadedBytes: expect.any(Number) }),
    );
  });

  it('cancels a selected remote example before decompression work continues', async () => {
    const remoteExample = TRACEVIS_EXAMPLE_TRACES.find(
      (example) => example.traceId === 'chrome-devtools-threejs-gpu',
    )!;
    const compressedTrace = new Uint8Array(gzipSync('[]'));
    const testExample = {
      ...remoteExample,
      remoteSource: {
        ...remoteExample.remoteSource!,
        compressedSizeBytes: compressedTrace.byteLength,
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(compressedTrace, {
        status: 200,
        headers: { 'content-length': String(compressedTrace.byteLength) },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const abortController = new AbortController();
    abortController.abort();

    await expect(
      loadTracevisExampleBytes(testExample, { signal: abortController.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ signal: abortController.signal }),
    );
  });
});
