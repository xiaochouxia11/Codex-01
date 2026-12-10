import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addTraceSearchFilters,
  createTraceSearchFilterState,
  DEFAULT_TRACE_COLOR_SCHEME,
  installChromeTraceWorkerHost,
} from 'traces.gl/trace-layers/trace';

import type {
  EmbeddedTraceContext,
  EmbeddedTraceController,
  SpanRef,
  ChromeTraceWorkerHostScope,
} from 'traces.gl/trace-layers/trace';

import { useRoomStore } from './tracevis-store';

const TRACE_BYTES = new TextEncoder().encode(
  JSON.stringify({
    traceEvents: [
      { name: 'process_name', ph: 'M', pid: 7, tid: 9, args: { name: 'Renderer' } },
      { name: 'thread_name', ph: 'M', pid: 7, tid: 9, args: { name: 'Main' } },
      { name: 'Commit', ph: 'X', pid: 7, tid: 9, ts: 5_000, dur: 3_000, cat: 'cpu_op' },
    ],
  }),
).buffer;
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
const INVALID_TRACE_BYTES = new TextEncoder().encode('{"not":"a chrome trace"}').buffer;

describe('traces.gl demo worker loading', () => {
  beforeEach(() => {
    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([]);
    TestWorker.instances = [];
    TestWorker.respond = true;
    vi.stubGlobal('Worker', TestWorker);
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        errorMap: {},
        dataLoaded: false,
        loadingTraceIdMap: {},
        traceLoadStartedAtMsMap: {},
        traceLoadProgressMap: {},
        activeTraceRuntimeLoadMap: {},
        uploadedTraces: {},
        uploadedTraceMetadatas: [],
        exampleTraceSelectionMap: {},
        uploadedTraceSelectionMap: {},
        selectedTraceRuntimeSelection: [],
        selectedTraceRuntimeMap: {},
        selectedTraceRuntimeSlots: [],
        traceSearchFilterState: createTraceSearchFilterState(),
        visSettings: {
          ...state.tracevis.visSettings,
          traceColorSchemeId: DEFAULT_TRACE_COLOR_SCHEME.id,
        },
        selectedTraceColorScheme: DEFAULT_TRACE_COLOR_SCHEME,
        whySlowAnalysisSession: null,
        previousWhySlowAnalysisSession: null,
        whySlowAnalysisGeneration: 0,
        whySlowAnalysisError: null,
      },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not overwrite a bookmarked presentation with a default dataset preset', () => {
    useRoomStore
      .getState()
      .tracevis.setExampleTraceSelectionMap({ 'all-ranks-distributed-trace': true }, false);
    expect(useRoomStore.getState().tracevis.examplePresetRequest).toBeNull();
  });

  it('requests the default dataset preset once and reapplies without reloading', () => {
    const actions = useRoomStore.getState().tracevis;
    actions.setExampleTraceSelectionMap({ 'all-ranks-distributed-trace': true });
    const first = useRoomStore.getState().tracevis.examplePresetRequest;
    expect(first).toEqual({
      traceId: 'all-ranks-distributed-trace',
      presetId: 'cpu-gpu-causality',
    });
    actions.setExampleTraceSelectionMap({ 'all-ranks-distributed-trace': true });
    expect(useRoomStore.getState().tracevis.examplePresetRequest).toBe(first);
    const slots = useRoomStore.getState().tracevis.selectedTraceRuntimeSlots;
    actions.applyExamplePreset('all-ranks-distributed-trace', 'distributed-communication');
    const next = useRoomStore.getState().tracevis.examplePresetRequest;
    expect(next?.presetId).toBe('distributed-communication');
    expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots).toBe(slots);
    actions.applyExamplePreset('all-ranks-distributed-trace', 'distributed-communication');
    expect(useRoomStore.getState().tracevis.examplePresetRequest).not.toBe(next);
    actions.applyExamplePreset('all-ranks-distributed-trace', 'invalid');
    expect(useRoomStore.getState().tracevis.examplePresetRequest?.presetId).toBe(
      'distributed-communication',
    );
  });

  it('applies activity colors and name-only ProfilerStep exclusion for the four-GPU example', () => {
    useRoomStore.getState().tracevis.setVisSettings({ widgetTheme: 'dark' });

    useRoomStore.getState().tracevis.setExampleTraceSelectionMap({
      'all-ranks-distributed-trace': true,
    });

    const { visSettings, selectedTraceColorScheme, traceSearchFilterState } =
      useRoomStore.getState().tracevis;

    expect(visSettings.traceColorSchemeId).toBe('activity');
    expect(visSettings.widgetTheme).toBe('dark');
    expect(selectedTraceColorScheme.id).toBe('activity');
    expect(traceSearchFilterState.filters).toEqual([
      expect.objectContaining({
        query: 'ProfilerStep',
        searchScope: 'name',
        mode: 'exclude',
        enabled: true,
      }),
    ]);
  });

  it('preserves existing filters and does not reapply defaults to already-selected examples', () => {
    useRoomStore.getState().tracevis.setTraceSearchFilterState(
      addTraceSearchFilters(createTraceSearchFilterState(), {
        query: 'existing-custom-filter',
        searchScope: 'all-fields',
        mode: 'include',
      }),
    );
    useRoomStore.getState().tracevis.setExampleTraceSelectionMap({
      'all-ranks-distributed-trace': true,
    });

    expect(useRoomStore.getState().tracevis.traceSearchFilterState.filters).toEqual([
      expect.objectContaining({ query: 'existing-custom-filter', mode: 'include' }),
      expect.objectContaining({ query: 'ProfilerStep', mode: 'exclude' }),
    ]);

    useRoomStore.getState().tracevis.setTraceColorSchemeId('perfetto');
    useRoomStore.getState().tracevis.setTraceSearchFilterState(createTraceSearchFilterState());
    useRoomStore.getState().tracevis.setExampleTraceSelectionMap({
      'all-ranks-distributed-trace': true,
      'simple-synthetic-chrome-trace': true,
    });

    expect(useRoomStore.getState().tracevis.visSettings.traceColorSchemeId).toBe('perfetto');
    expect(useRoomStore.getState().tracevis.traceSearchFilterState.filters).toEqual([]);
  });

  it('prepares uploaded bytes in a module worker and publishes phase progress', async () => {
    const progressMessages: string[] = [];
    const unsubscribe = useRoomStore.subscribe((state) => {
      const message = state.tracevis.traceLoadProgressMap.uploaded?.message;
      if (message && progressMessages.at(-1) !== message) {
        progressMessages.push(message);
      }
    });
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: { uploaded: TRACE_BYTES.slice(0) },
      },
    }));

    const result = await useRoomStore
      .getState()
      .tracevis.loadTraceRuntime({ traceId: 'uploaded', source: 'uploaded' }, 'Uploaded');
    unsubscribe();

    expect(TestWorker.instances).toHaveLength(1);
    expect(TestWorker.instances[0]?.options).toMatchObject({
      name: 'tracevis-chrome-trace-loader',
      type: 'module',
    });
    expect(TestWorker.instances[0]?.lastTransfer).toBeUndefined();
    expect(TestWorker.instances[0]?.lastResultTransfer?.length).toBeGreaterThan(0);
    expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledTimes(1);
    expect(progressMessages).toEqual([
      'Parsing trace JSON…',
      'Normalizing trace events…',
      'Building processes and tracks…',
    ]);
    expect(result?.runtimeSource.traceDataset.processes[0]?.name).toBe('Renderer');
    expect(result?.traceGraph.stats.spanCount).toBe(1);
    expect(result?.traceGraph.hasSpanAttribute(['category'])).toBe(true);
  });

  it('loads an embedded Chrome Trace example without routing it through the worker', async () => {
    const result = await useRoomStore
      .getState()
      .tracevis.loadTraceRuntime(
        { traceId: 'simple-synthetic-chrome-trace', source: 'example' },
        'Simple synthetic Chrome Trace',
      );

    expect(TestWorker.instances).toHaveLength(0);
    expect(result?.runtimeSource.traceDataset.processes.length).toBeGreaterThan(0);
    expect(result?.traceGraph.stats.spanCount).toBeGreaterThan(0);
  });

  it('retains transferable cross-process Arrow dependencies through static graph publication', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: { 'cross-process': CROSS_PROCESS_TRACE_BYTES.slice(0) },
      },
    }));

    const result = await useRoomStore
      .getState()
      .tracevis.loadTraceRuntime(
        { traceId: 'cross-process', source: 'uploaded' },
        'Cross-process trace',
      );
    const dependencyTable = result?.runtimeSource.traceDataset.crossProcessDependencyTable;

    expect(TestWorker.instances).toHaveLength(1);
    expect(TestWorker.instances[0]?.lastResultTransfer?.length).toBeGreaterThan(0);
    expect(result?.traceGraph.stats).toMatchObject({
      processCount: 2,
      spanCount: 2,
      crossProcessDependencyCount: 1,
    });
    expect(dependencyTable).toBe(result?.traceGraph.crossProcessDependencyTable);
    expect(dependencyTable?.numRows).toBe(1);
    expect(dependencyTable?.getChild('startSpanId')?.get(0)).toContain('Submit');
    expect(dependencyTable?.getChild('endSpanId')?.get(0)).toContain('Execute');
    expect(dependencyTable?.getChild('startSpanRef')?.get(0)).toEqual(expect.any(Number));
    expect(dependencyTable?.getChild('endSpanRef')?.get(0)).toEqual(expect.any(Number));
  });

  it('publishes selected runtimes idempotently for recreated source descriptors', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: { uploaded: TRACE_BYTES.slice(0) },
      },
    }));
    const selection = [{ traceId: 'uploaded', source: 'uploaded' as const, displayName: 'Upload' }];

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection(selection);
    await vi.waitFor(() =>
      expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]).toBeDefined(),
    );
    const firstRuntime = useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0];

    useRoomStore
      .getState()
      .tracevis.setSelectedTraceRuntimeSelection(selection.map((item) => ({ ...item })));

    expect(TestWorker.instances).toHaveLength(1);
    expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]?.runtimeSource).toBe(
      firstRuntime?.runtimeSource,
    );
  });

  it('reorders ready role slots without reloading or rebuilding their runtimes', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: {
          baseline: TRACE_BYTES.slice(0),
          candidate: TRACE_BYTES.slice(0),
        },
      },
    }));
    const baseline = {
      traceId: 'baseline',
      source: 'uploaded' as const,
      displayName: 'Baseline',
    };
    const candidate = {
      traceId: 'candidate',
      source: 'uploaded' as const,
      displayName: 'Candidate',
    };

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([baseline, candidate]);
    await vi.waitFor(() => {
      const slots = useRoomStore.getState().tracevis.selectedTraceRuntimeSlots;
      expect(slots).toHaveLength(2);
      expect(slots.every(Boolean)).toBe(true);
    });
    const firstSources = useRoomStore
      .getState()
      .tracevis.selectedTraceRuntimeSlots.map((runtime) => runtime?.runtimeSource);

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([candidate, baseline]);

    expect(TestWorker.instances).toHaveLength(2);
    expect(
      useRoomStore
        .getState()
        .tracevis.selectedTraceRuntimeSlots.map((runtime) => runtime?.runtimeSource),
    ).toEqual([firstSources[1], firstSources[0]]);
  });

  it('retains the published role batch until an overlapping successor settles', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: {
          baseline: TRACE_BYTES.slice(0),
          candidate: TRACE_BYTES.slice(0),
        },
      },
    }));
    const baseline = {
      traceId: 'baseline',
      source: 'uploaded' as const,
      displayName: 'Baseline',
    };
    const candidate = {
      traceId: 'candidate',
      source: 'uploaded' as const,
      displayName: 'Candidate',
    };

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([baseline]);
    await vi.waitFor(() =>
      expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]?.traceId).toBe(
        'baseline',
      ),
    );
    const baselineRuntime = useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0];
    TestWorker.respond = false;

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([candidate, baseline]);
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(2));

    expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots).toEqual([baselineRuntime]);

    TestWorker.instances[1]?.respondToLastMessage();
    await vi.waitFor(() =>
      expect(
        useRoomStore
          .getState()
          .tracevis.selectedTraceRuntimeSlots.map((runtime) => runtime?.traceId),
      ).toEqual(['candidate', 'baseline']),
    );
  });

  it('releases a disjoint published trace before preparing its replacement', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: {
          baseline: TRACE_BYTES.slice(0),
          replacement: TRACE_BYTES.slice(0),
        },
      },
    }));
    const baseline = {
      traceId: 'baseline',
      source: 'uploaded' as const,
      displayName: 'Baseline',
    };
    const replacement = {
      traceId: 'replacement',
      source: 'uploaded' as const,
      displayName: 'Replacement',
    };

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([baseline]);
    await vi.waitFor(() =>
      expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]?.traceId).toBe(
        'baseline',
      ),
    );
    const baselineRuntime = useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]!;
    const dispose = vi.spyOn(baselineRuntime.runtimeSource.traceStore, 'dispose');
    TestWorker.respond = false;

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([replacement]);

    expect(dispose).toHaveBeenCalledOnce();
    expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots).toEqual([]);
    expect(TestWorker.instances).toHaveLength(1);
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(2));

    TestWorker.instances[1]?.respondToLastMessage();
    await vi.waitFor(() =>
      expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]?.traceId).toBe(
        'replacement',
      ),
    );
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('reuses an early completion across overlapping pending selections', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: { pending: TRACE_BYTES.slice(0) },
      },
    }));
    const embedded = {
      traceId: 'simple-synthetic-chrome-trace',
      source: 'example' as const,
      displayName: 'Embedded',
    };
    const pending = {
      traceId: 'pending',
      source: 'uploaded' as const,
      displayName: 'Pending',
    };
    TestWorker.respond = false;

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([embedded, pending]);
    await vi.waitFor(() =>
      expect(
        useRoomStore.getState().tracevis.selectedTraceRuntimeMap[
          'example::simple-synthetic-chrome-trace'
        ],
      ).toBeDefined(),
    );
    const embeddedRuntime =
      useRoomStore.getState().tracevis.selectedTraceRuntimeMap[
        'example::simple-synthetic-chrome-trace'
      ];

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([embedded]);
    await vi.waitFor(() =>
      expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]).toBeDefined(),
    );

    expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]?.runtimeSource).toBe(
      embeddedRuntime?.runtimeSource,
    );
    expect(TestWorker.instances).toHaveLength(1);
    expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledOnce();
  });

  it('publishes successful roles together while isolating a sibling source failure', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: {
          invalid: INVALID_TRACE_BYTES.slice(0),
          valid: TRACE_BYTES.slice(0),
        },
      },
    }));

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([
      { traceId: 'invalid', source: 'uploaded', displayName: 'Invalid' },
      { traceId: 'valid', source: 'uploaded', displayName: 'Valid' },
    ]);
    await vi.waitFor(() =>
      expect(useRoomStore.getState().tracevis.activeTraceRuntimeLoadMap).toEqual({}),
    );

    const slots = useRoomStore.getState().tracevis.selectedTraceRuntimeSlots;
    expect(slots[0]).toBeNull();
    expect(slots[1]?.traceId).toBe('valid');
    expect(useRoomStore.getState().tracevis.errorMap.invalid?.message).toContain(
      'not a supported Chrome Trace',
    );
  });

  it('disposes a runtime when its source leaves the bounded selection', async () => {
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: { uploaded: TRACE_BYTES.slice(0) },
      },
    }));
    useRoomStore
      .getState()
      .tracevis.setSelectedTraceRuntimeSelection([
        { traceId: 'uploaded', source: 'uploaded', displayName: 'Upload' },
      ]);
    await vi.waitFor(() =>
      expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0]).toBeDefined(),
    );
    const runtime = useRoomStore.getState().tracevis.selectedTraceRuntimeSlots[0];
    const dispose = vi.spyOn(runtime!.runtimeSource.traceStore, 'dispose');

    useRoomStore.getState().tracevis.setSelectedTraceRuntimeSelection([]);

    expect(dispose).toHaveBeenCalledOnce();
    expect(useRoomStore.getState().tracevis.selectedTraceRuntimeSlots).toEqual([]);
  });

  it('terminates worker work and clears loading state when a selected trace is deselected', async () => {
    TestWorker.respond = false;
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: { uploaded: TRACE_BYTES.slice(0) },
        uploadedTraceSelectionMap: { uploaded: true },
      },
    }));
    const promise = useRoomStore
      .getState()
      .tracevis.loadTraceRuntime({ traceId: 'uploaded', source: 'uploaded' }, 'Uploaded');
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
    const firstLoadStartedAtMs = useRoomStore.getState().tracevis.traceLoadStartedAtMsMap.uploaded;

    expect(firstLoadStartedAtMs).toEqual(expect.any(Number));
    const duplicatePromise = useRoomStore
      .getState()
      .tracevis.loadTraceRuntime({ traceId: 'uploaded', source: 'uploaded' }, 'Uploaded');
    expect(useRoomStore.getState().tracevis.traceLoadStartedAtMsMap.uploaded).toBe(
      firstLoadStartedAtMs,
    );
    expect(TestWorker.instances).toHaveLength(1);

    useRoomStore.getState().tracevis.setUploadedTraceSelectionMap({ uploaded: false });

    await expect(promise).resolves.toBeNull();
    await expect(duplicatePromise).resolves.toBeNull();
    expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledTimes(1);
    expect(useRoomStore.getState().tracevis.loadingTraceIdMap).toEqual({});
    expect(useRoomStore.getState().tracevis.traceLoadStartedAtMsMap).toEqual({});
    expect(useRoomStore.getState().tracevis.traceLoadProgressMap).toEqual({});
    expect(useRoomStore.getState().tracevis.errorMap).toEqual({});
  });

  it('starts a fresh request when a cancelled trace is selected again immediately', async () => {
    TestWorker.respond = false;
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    useRoomStore.setState((state) => ({
      tracevis: {
        ...state.tracevis,
        uploadedTraces: { uploaded: TRACE_BYTES.slice(0) },
      },
    }));
    const firstPromise = useRoomStore
      .getState()
      .tracevis.loadTraceRuntime({ traceId: 'uploaded', source: 'uploaded' }, 'Uploaded');
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
    expect(useRoomStore.getState().tracevis.traceLoadStartedAtMsMap.uploaded).toBe(1_000);

    useRoomStore.getState().tracevis.cancelTraceLoad({ traceId: 'uploaded', source: 'uploaded' });
    TestWorker.respond = true;
    dateNow.mockReturnValue(2_000);
    const secondPromise = useRoomStore
      .getState()
      .tracevis.loadTraceRuntime({ traceId: 'uploaded', source: 'uploaded' }, 'Uploaded');
    expect(useRoomStore.getState().tracevis.traceLoadStartedAtMsMap.uploaded).toBe(2_000);

    await expect(firstPromise).resolves.toBeNull();
    await expect(secondPromise).resolves.toMatchObject({
      traceId: 'uploaded',
      runtimeSource: expect.objectContaining({
        traceDataset: expect.objectContaining({
          processes: [expect.objectContaining({ name: 'Renderer' })],
        }),
      }),
    });
    expect(TestWorker.instances).toHaveLength(2);
    expect(TestWorker.instances[0]?.terminate).toHaveBeenCalledTimes(1);
    expect(TestWorker.instances[1]?.terminate).toHaveBeenCalledTimes(1);
    expect(useRoomStore.getState().tracevis.activeTraceRuntimeLoadMap).toEqual({});
    dateNow.mockRestore();
  });

  it('removes rejected upload bytes and metadata from the catalog', async () => {
    const invalidFile = new File(['{"not":"a chrome trace"}'], 'invalid.json', {
      type: 'application/json',
    });

    await useRoomStore.getState().tracevis.uploadTraceFiles([invalidFile]);

    expect(useRoomStore.getState().tracevis.uploadedTraces).toEqual({});
    expect(useRoomStore.getState().tracevis.uploadedTraceMetadatas).toEqual([]);
    expect(useRoomStore.getState().tracevis.uploadedTraceSelectionMap).toEqual({});
    expect(useRoomStore.getState().tracevis.errorMap.invalid?.message).toContain(
      'not a supported Chrome Trace',
    );
  });

  it('retains an uploaded trace when its initial worker load is cancelled', async () => {
    TestWorker.respond = false;
    const uploadedFile = new File([TRACE_BYTES.slice(0)], 'cancelled.json', {
      type: 'application/json',
    });

    const uploadPromise = useRoomStore.getState().tracevis.uploadTraceFiles([uploadedFile]);
    await vi.waitFor(() => expect(TestWorker.instances).toHaveLength(1));
    useRoomStore.getState().tracevis.cancelTraceLoad({ traceId: 'cancelled', source: 'uploaded' });
    await uploadPromise;

    expect(useRoomStore.getState().tracevis.uploadedTraces.cancelled).toBeInstanceOf(ArrayBuffer);
    expect(useRoomStore.getState().tracevis.uploadedTraceMetadatas).toEqual([
      expect.objectContaining({ traceId: 'cancelled' }),
    ]);
    expect(useRoomStore.getState().tracevis.uploadedTraceSelectionMap).toEqual({ cancelled: true });
    expect(useRoomStore.getState().tracevis.errorMap).toEqual({});
  });

  it('publishes, invalidates, and supersedes durable why-slow sessions explicitly', () => {
    const controller = createInvestigationController();

    const first = useRoomStore.getState().tracevis.startWhySlowAnalysis(controller);

    expect(first).toMatchObject({
      sessionId: 'tracevis-analysis-1',
      generation: 1,
      status: 'completed',
      scope: { selectedSpanId: 'selected' },
    });
    useRoomStore.getState().tracevis.setSelectedSpanRefs([1 as SpanRef]);
    expect(useRoomStore.getState().tracevis.whySlowAnalysisSession?.status).toBe('stale');

    const second = useRoomStore.getState().tracevis.startWhySlowAnalysis(controller);

    expect(second).toMatchObject({
      sessionId: 'tracevis-analysis-2',
      generation: 2,
      status: 'completed',
    });
    expect(
      useRoomStore.getState().tracevis.getWhySlowAnalysisStatus('tracevis-analysis-1'),
    ).toMatchObject({ status: 'superseded' });
    expect(useRoomStore.getState().tracevis.getWhySlowAnalysisStatus('tracevis-analysis-2')).toBe(
      second,
    );
  });

  it('invalidates retained analysis when the controller graph or breadcrumb selection changes', () => {
    const controller = createInvestigationController();
    useRoomStore.getState().tracevis.startWhySlowAnalysis(controller);

    useRoomStore
      .getState()
      .tracevis.observeWhySlowAnalysisContext(createInvestigationContext(7, 'selected'));
    expect(useRoomStore.getState().tracevis.whySlowAnalysisSession?.status).toBe('completed');

    useRoomStore
      .getState()
      .tracevis.observeWhySlowAnalysisContext(createInvestigationContext(8, 'selected'));
    expect(useRoomStore.getState().tracevis.whySlowAnalysisSession?.status).toBe('stale');

    useRoomStore.getState().tracevis.startWhySlowAnalysis(controller);
    useRoomStore.getState().tracevis.pushBreadcrumb({ spanRef: 2 as SpanRef });
    useRoomStore.getState().tracevis.goToBreadcrumb(0);
    expect(useRoomStore.getState().tracevis.whySlowAnalysisSession?.status).toBe('stale');
  });
});

/** Builds one complete bounded controller context for analysis-scope invalidation tests. */
function createInvestigationContext(
  engineRevision: number,
  selectedSpanId: string,
): EmbeddedTraceContext {
  return {
    version: 1,
    sourceKind: 'tracevis-demo',
    engineRevision,
    selectedSpanCount: 1,
    selectedSpans: [
      {
        spanId: selectedSpanId,
        name: 'render frame',
        processName: 'renderer',
        threadId: 'main',
      },
    ],
    selectedSpansTruncated: false,
    visibleTimeWindow: { startTimeMs: 0, endTimeMs: 100 },
    displayedProcessCount: 1,
    totalProcessCount: 1,
  };
}

/** Builds a scalar-only bounded investigation controller fixture for demo session ownership. */
function createInvestigationController(): EmbeddedTraceController {
  const selectedSpan = {
    spanId: 'selected',
    spanSelector: 'candidate:1:1',
    name: 'render frame',
    processName: 'renderer',
    threadId: 'main',
    startTimeMs: 10,
    endTimeMs: 30,
    durationMs: 20,
  };
  return {
    investigateSpanDossier: () => ({
      ok: true as const,
      context: { sourceKind: 'tracevis-demo', engineRevision: 7 },
      dossier: {
        version: 1 as const,
        selectedSpan,
        evidence: {
          version: 1 as const,
          selectedSpan,
          children: [],
          incomingDependencies: [],
          outgoingDependencies: [],
          timing: { durationMs: 20, inboundWaitMs: 4 },
          signals: [],
          truncated: {
            children: false,
            incomingDependencies: false,
            outgoingDependencies: false,
          },
        },
        causalChain: [
          {
            span: selectedSpan,
            relationship: 'selected' as const,
            isCrossProcess: false,
            visibility: { state: 'visible' as const, isFiltered: false, filterCategories: [] },
          },
        ],
        hypotheses: [
          {
            kind: 'incoming_dependency_wait' as const,
            severity: 'medium' as const,
            confidence: 'high' as const,
            evidence: 'Observed 4 ms of incoming dependency wait.',
          },
        ],
        totalWaitTimeMs: 4,
        crossProcessHopCount: 0,
        inspectedSpanCount: 1,
        maxDepth: 4,
        truncated: false,
        cycleDetected: false,
      },
    }),
  } as unknown as EmbeddedTraceController;
}

/** Browser Worker test double that executes the public host preparation boundary in-process. */
class TestWorker {
  static instances: TestWorker[] = [];
  static respond = true;

  readonly terminate = vi.fn();
  readonly options: WorkerOptions | undefined;
  lastTransfer: Transferable[] | undefined;
  lastResultTransfer: Transferable[] | undefined;
  private lastMessage: unknown;
  private readonly listeners = new Map<'message' | 'error', Set<EventListener>>();

  /** Records browser constructor inputs for module-worker assertions. */
  constructor(_: URL, options?: WorkerOptions) {
    this.options = options;
    TestWorker.instances.push(this);
  }

  /** Executes one worker request and emits the standard progress/result protocol. */
  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.lastMessage = message;
    this.lastTransfer = transfer;
    if (!TestWorker.respond) {
      return;
    }
    this.respondToLastMessage();
  }

  /** Completes the most recently posted worker request. */
  respondToLastMessage(): void {
    if (!this.lastMessage) {
      return;
    }
    const message = this.lastMessage;
    this.lastMessage = undefined;
    let requestListener: EventListener | undefined;
    const scope: ChromeTraceWorkerHostScope = {
      postMessage: (response, transfer) => {
        if (transfer) {
          this.lastResultTransfer = transfer;
        }
        const transported = transfer?.length
          ? structuredClone(response, { transfer })
          : structuredClone(response);
        this.emitMessage(transported);
      },
      addEventListener: (_, listener) => {
        requestListener = listener;
      },
      removeEventListener: () => {},
    };
    const cleanup = installChromeTraceWorkerHost(scope);
    requestListener?.(new MessageEvent('message', { data: message }));
    cleanup();
  }

  /** Adds one worker event listener. */
  addEventListener(type: 'message' | 'error', listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  /** Removes one worker event listener. */
  removeEventListener(type: 'message' | 'error', listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  /** Publishes one protocol message to the demo loader. */
  private emitMessage(data: unknown): void {
    const event = new MessageEvent('message', { data });
    for (const listener of this.listeners.get('message') ?? []) {
      listener(event);
    }
  }
}
