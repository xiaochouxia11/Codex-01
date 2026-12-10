import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_TRACE_STYLE,
  encodeCrossProcessDependencyRef,
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SOURCE,
} from '../../../../trace';
import { TraceCrossProcessDependencyCard } from './trace-cross-process-dependency-card';

import type {
  CrossProcessDependencyRef,
  SpanRef,
  TraceCardSpan,
  TraceGraph,
  TraceProcess,
  TraceThread,
  TraceVisSettings,
} from '../../../../trace';
import type { Root } from 'react-dom/client';

vi.mock('../../../../trace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../trace')>();
  return {
    ...actual,
    getTraceSpanDependencyChain: vi.fn(
      (traceGraph: { testDependencyChain?: TraceCardSpan[] }) =>
        traceGraph.testDependencyChain ?? [],
    ),
  };
});

vi.mock('./trace-span-name-badge', () => ({
  TraceSpanNameBadge: ({
    className,
    filtered,
    maxLabelLength,
    spanRef,
    traceGraph,
  }: {
    /** Compact badge sizing classes passed by the hovered dependency card. */
    className?: string;
    filtered?: boolean;
    /** Maximum compact badge label length before middle truncation. */
    maxLabelLength?: number;
    spanRef: SpanRef;
    traceGraph: Pick<TraceGraph, 'getSpanName' | 'spanFilterReason'>;
  }) => {
    const filterReason = traceGraph.spanFilterReason(spanRef);
    const resolvedFiltered = filtered ?? filterReason.isFiltered;
    return (
      <span
        className={className}
        data-filtered={resolvedFiltered ? 'true' : 'false'}
        data-max-label-length={maxLabelLength}
      >
        {traceGraph.getSpanName(spanRef)}
      </span>
    );
  },
}));

vi.mock('../../../utils/trace-span-badge-style', () => ({
  getTraceSpanBadgeStyleForRef: () => ({}),
}));

const defaultTraceVisSettings: TraceVisSettings = {
  showDependencies: true,
  sameProcessDependencyMode: 'all',
  showCrossProcessDependencies: true,
  showInstants: false,
  showCounters: false,
  showGlobalEvents: false,
  transitions: false,
  showPathsOnly: false,
  showOverview: false,
  dependencyDisplayMode: 'all',
  dependencyKeywords: [],
  dependencyOpacity: 0.1,
  minSpanTimeMs: 0,
  threadDisplayMode: 'all',
  selectedThreadNames: [],
  sortThreads: false,
  lineRoutingMode: 'straight',
  layoutDensity: 'comfortable',
  processLayoutMode: 'interleaved',
  trackAggregationMode: 'separate-threads',
  traceOffsetMs: 0,
  traceScale: 1,
  traceColorSchemeId: 'processes',
  traceRunSummaryAggregationKey: 'latest',
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const DEFAULT_CROSS_PROCESS_DEPENDENCY_REF = encodeCrossProcessDependencyRef(0);

describe('TraceCrossProcessDependencyCard', () => {
  afterEach(() => {
    flushSync(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
  });

  it('shows the filtered parent count and truncates the badge list after five entries', () => {
    const startSpan = createSpan(1, 'start-span', 'start-span');
    const endSpan = createSpan(2, 'end-span', 'end-span');
    const filteredParents = Array.from({ length: 10 }, (_, index) =>
      createSpan(index + 3, `filtered-parent-${index + 1}`, `parent-span-${index + 1}`, {
        filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      }),
    );

    renderTraceCrossProcessDependencyCard({
      dependencyRef: DEFAULT_CROSS_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [startSpan, endSpan, ...filteredParents],
        dependencyChain: filteredParents,
      }),
    });

    expect(container?.textContent).toContain('FILTERED PARENTS (10)');
    for (const parent of filteredParents.slice(0, 5)) {
      expect(container?.textContent).toContain(parent.name);
    }
    for (const parent of filteredParents.slice(5)) {
      expect(container?.textContent).not.toContain(parent.name);
    }
    expect(container?.textContent).toContain('...');
  });

  it('omits the truncation marker when five or fewer filtered parents are present', () => {
    const startSpan = createSpan(1, 'start-span', 'start-span');
    const endSpan = createSpan(2, 'end-span', 'end-span');
    const filteredParents = Array.from({ length: 5 }, (_, index) =>
      createSpan(index + 3, `filtered-parent-${index + 1}`, `parent-span-${index + 1}`, {
        filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
      }),
    );

    renderTraceCrossProcessDependencyCard({
      dependencyRef: DEFAULT_CROSS_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [startSpan, endSpan, ...filteredParents],
        dependencyChain: filteredParents,
      }),
    });

    expect(container?.textContent).toContain('FILTERED PARENTS (5)');
    for (const parent of filteredParents) {
      expect(container?.textContent).toContain(parent.name);
    }
    expect(container?.querySelector('[aria-label="Filtered parents truncated"]')).toBeNull();
  });

  it('renders compact process/thread endpoint rows with both span durations', () => {
    const startSpan = createSpan(1, 'start-span', 'start-span', {
      durationMs: 5,
      durationMsAsString: '5ms',
    });
    const endSpan = createSpan(2, 'end-span', 'end-span', {
      durationMs: 7,
      durationMsAsString: '7ms',
    });

    renderTraceCrossProcessDependencyCard({
      dependencyRef: DEFAULT_CROSS_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [startSpan, endSpan],
        dependencyChain: [],
      }),
    });

    const endpointRows = container?.querySelectorAll<HTMLElement>(
      '[data-cross-process-dependency-endpoint-meta]',
    );
    const processThreadLabels = container?.querySelectorAll<HTMLElement>(
      '[data-cross-process-dependency-process-thread]',
    );

    expect(endpointRows).toHaveLength(2);
    expect(endpointRows?.[0]?.textContent).toContain('process-1 / thread-1');
    expect(endpointRows?.[0]?.textContent).toContain('5ms');
    expect(endpointRows?.[1]?.textContent).toContain('process-1 / thread-1');
    expect(endpointRows?.[1]?.textContent).toContain('7ms');
    expect(processThreadLabels?.[0]?.className).toContain('truncate');
    expect(processThreadLabels?.[0]?.getAttribute('title')).toBe('process-1 / thread-1');
  });

  it('renders a compact RPC hover card using only its visible endpoint spans', () => {
    const visibleStartSpan = createSpan(1, 'parent-rpc', 'parent-rpc');
    const visibleEndSpan = createSpan(2, 'child-rpc', 'child-rpc');
    const hiddenParent = createSpan(3, 'hidden-parent', 'hidden-parent', {
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
    });
    const traceGraph = createTraceGraph({
      spans: [visibleStartSpan, visibleEndSpan, hiddenParent],
      dependencyChain: [hiddenParent],
      sourceStartSpanRef: hiddenParent.spanRef,
      waitMode: 'child-start-to-child-start',
      waitTimeMs: 3.5,
    });

    renderTraceCrossProcessDependencyCard({
      dependencyRef: DEFAULT_CROSS_PROCESS_DEPENDENCY_REF,
      traceGraph,
      compact: true,
    });

    const card = container?.querySelector<HTMLElement>('[data-trace-dependency-compact-card]');
    const endpoints = card?.querySelectorAll<HTMLElement>(
      '[data-trace-dependency-compact-endpoint]',
    );
    const connector = card?.querySelector<HTMLElement>('[data-trace-dependency-compact-connector]');

    expect(card?.className).toContain('w-64');
    expect(card?.firstElementChild?.getAttribute('data-trace-dependency-compact-endpoint')).toBe(
      'source',
    );
    expect(card?.children[1]).toBe(connector);
    expect(card?.children[2]?.getAttribute('data-trace-dependency-compact-endpoint')).toBe(
      'target',
    );
    expect(connector?.textContent).toContain('RPC invocation');
    expect(connector?.textContent).toContain('3.5');
    expect(connector?.querySelector('[data-trace-dependency-compact-label]')?.textContent).toMatch(
      /RPC invocation.*3\.5/,
    );
    expect(
      connector?.querySelector('[data-trace-dependency-compact-arrow="target"]'),
    ).not.toBeNull();
    expect(endpoints).toHaveLength(2);
    expect(endpoints?.[0]?.textContent).toContain('parent-rpc');
    expect(endpoints?.[0]?.textContent).toContain('process-1 / thread-1');
    expect(endpoints?.[0]?.className).toContain('items-center');
    expect(endpoints?.[0]?.querySelector('[data-filtered]')?.className).toContain('text-xs');
    expect(
      endpoints?.[0]?.querySelector('[data-filtered]')?.getAttribute('data-max-label-length'),
    ).toBe('32');
    expect(endpoints?.[1]?.textContent).toContain('child-rpc');
    expect(card?.textContent).not.toContain('hidden-parent');
    expect(card?.textContent).not.toContain('FILTERED PARENTS');
    expect(traceGraph.getDependencySourceStartSpan).not.toHaveBeenCalled();
    expect(traceGraph.materializeCrossProcessDependency).not.toHaveBeenCalled();
  });

  it('keeps active lifecycle and keyword context concise in compact cross-process hover cards', () => {
    renderTraceCrossProcessDependencyCard({
      dependencyRef: DEFAULT_CROSS_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [createSpan(1, 'send', 'send'), createSpan(2, 'receive', 'receive')],
        dependencyChain: [],
        keywords: new Set(['PARENT', 'COLLECTIVE']),
        waiting: true,
        waitNotFinished: true,
      }),
      compact: true,
    });

    expect(container?.textContent).toContain('Cross-process dependency');
    expect(container?.textContent).toContain('COLLECTIVE');
    expect(container?.textContent).toContain('Waiting · Not finished');
    expect(container?.textContent).not.toContain('PARENT');
    const connector = container?.querySelector<HTMLElement>(
      '[data-trace-dependency-compact-connector]',
    );
    expect(connector?.textContent).toContain('Cross-process dependency');
    expect(connector?.textContent).toContain('COLLECTIVE');
    expect(connector?.textContent).not.toContain('Waiting · Not finished');
  });

  it('marks text-filtered top-level endpoint badges as hidden', () => {
    const startSpan = createSpan(1, 'hidden-start-span', 'hidden-start-span', {
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
    });
    const endSpan = createSpan(2, 'hidden-end-span', 'hidden-end-span', {
      filterMask: TRACE_SPAN_FILTER_MASK_SOURCE,
    });

    renderTraceCrossProcessDependencyCard({
      dependencyRef: DEFAULT_CROSS_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [startSpan, endSpan],
        dependencyChain: [],
      }),
    });

    expect(findBadgeByText('hidden-start-span')?.dataset.filtered).toBe('true');
    expect(findBadgeByText('hidden-end-span')?.dataset.filtered).toBe('true');
  });

  it('keeps visible endpoints filled when the card shows a filtered parent chain', () => {
    const startSpan = createSpan(1, 'start-span', 'start-span');
    const endSpan = createSpan(2, 'end-span', 'end-span');
    const filteredParent = createSpan(3, 'filtered-parent', 'filtered-parent', {
      filterMask: TRACE_SPAN_FILTER_MASK_REGEXP,
    });

    renderTraceCrossProcessDependencyCard({
      dependencyRef: DEFAULT_CROSS_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [startSpan, endSpan, filteredParent],
        dependencyChain: [filteredParent],
      }),
    });

    expect(findBadgeByText('start-span')?.dataset.filtered).toBe('false');
    expect(findBadgeByText('end-span')?.dataset.filtered).toBe('false');
    expect(findBadgeByText('filtered-parent')?.dataset.filtered).toBe('true');
  });

  it('renders stitched dependency refs with separate hidden source and visible endpoints', () => {
    const visibleStartSpan = createSpan(1, 'visible-start-span', 'start-span');
    const visibleEndSpan = createSpan(2, 'visible-end-span', 'end-span');
    const hiddenSourceSpan = createSpan(3, 'hidden-source-span', 'hidden-source-span', {
      filterMask: TRACE_SPAN_FILTER_MASK_SOURCE,
    });
    const stitchedDependencyRef = encodeCrossProcessDependencyRef(7);
    const traceGraph = createTraceGraph({
      spans: [visibleStartSpan, visibleEndSpan, hiddenSourceSpan],
      dependencyChain: [hiddenSourceSpan],
      dependencyRef: stitchedDependencyRef,
      sourceStartSpanRef: hiddenSourceSpan.spanRef,
      sourceEndSpanRef: visibleEndSpan.spanRef,
    });

    renderTraceCrossProcessDependencyCard({
      dependencyRef: stitchedDependencyRef,
      traceGraph,
    });

    expect(traceGraph.getDependencySourceStartSpan).toHaveBeenCalledWith(stitchedDependencyRef);
    expect(traceGraph.getDependencySourceEndSpan).toHaveBeenCalledWith(stitchedDependencyRef);
    expect(traceGraph.materializeCrossProcessDependency).not.toHaveBeenCalled();
    expect(traceGraph.getDependencySource).not.toHaveBeenCalled();
    expect(container?.textContent).toContain('SOURCE');
    expect(container?.textContent).toContain('RENDERED AS');
    expect(findBadgeByText('hidden-source-span')?.dataset.filtered).toBe('true');
    expect(findBadgeByText('visible-start-span')?.dataset.filtered).toBe('false');
    expect(findBadgeByText('visible-end-span')?.dataset.filtered).toBe('false');
  });

  it('reads wait, keywords, and lifecycle flags without materializing dependency data', () => {
    const dependencyRef = encodeCrossProcessDependencyRef(4);
    const traceGraph = createTraceGraph({
      spans: [createSpan(1, 'start-span', 'start-span'), createSpan(2, 'end-span', 'end-span')],
      dependencyChain: [],
      dependencyRef,
      keywords: new Set(['PARENT', 'COLLECTIVE']),
      waitTimeMs: 12,
      waiting: true,
      waitNotFinished: true,
    });

    renderTraceCrossProcessDependencyCard({ dependencyRef, traceGraph });

    expect(container?.textContent).toContain('PARENT, COLLECTIVE');
    expect(container?.textContent).toContain('WAITING: YES');
    expect(container?.textContent).toContain('NOT FINISHED: YES');
    expect(container?.textContent).toContain('12');
    expect(traceGraph.getCrossProcessDependencyTopology).toHaveBeenCalledWith(dependencyRef);
    expect(traceGraph.getDependencyStartSpan).toHaveBeenCalledWith(dependencyRef);
    expect(traceGraph.getDependencyEndSpan).toHaveBeenCalledWith(dependencyRef);
    expect(traceGraph.materializeCrossProcessDependency).not.toHaveBeenCalled();
    expect(traceGraph.getDependencySource).not.toHaveBeenCalled();
  });

  it('rejects a cross-process ref owned by a different graph', () => {
    const graphDependencyRef = encodeCrossProcessDependencyRef(8);
    const otherGraphDependencyRef = encodeCrossProcessDependencyRef(9);
    const traceGraph = createTraceGraph({
      spans: [createSpan(1, 'start-span', 'start-span'), createSpan(2, 'end-span', 'end-span')],
      dependencyChain: [],
      dependencyRef: graphDependencyRef,
    });

    renderTraceCrossProcessDependencyCard({
      dependencyRef: otherGraphDependencyRef,
      traceGraph,
    });

    expect(container?.textContent).toContain('Error: Missing dependency data');
    expect(traceGraph.materializeCrossProcessDependency).not.toHaveBeenCalled();
    expect(traceGraph.getDependencySource).not.toHaveBeenCalled();
  });
});

/**
 * Render one cross-rank dependency card into a fresh DOM container for testing.
 */
function renderTraceCrossProcessDependencyCard(params: {
  /** Stitched or canonical cross-process dependency ref supplied by picking. */
  dependencyRef: CrossProcessDependencyRef;
  /** Graph that owns both visible and source endpoint refs. */
  traceGraph: TraceGraph;
  /** Whether to render the narrow endpoint-focused hover presentation. */
  compact?: boolean;
}): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  flushSync(() => {
    root?.render(
      <TraceCrossProcessDependencyCard
        dependencyRef={params.dependencyRef}
        traceGraph={params.traceGraph}
        traceStyle={DEFAULT_TRACE_STYLE}
        traceSettings={defaultTraceVisSettings}
        compact={params.compact}
      />,
    );
  });
}

/**
 * Build one minimal trace span card model entry for the card renderer.
 */
function createSpan(
  spanRef: number,
  name: string,
  spanId: string,
  options: {
    filterMask?: TraceCardSpan['filterMask'];
    durationMs?: number;
    durationMsAsString?: string;
  } = {},
): TraceCardSpan {
  const durationMs = options.durationMs ?? 1;
  return {
    spanRef: spanRef as SpanRef,
    spanId: spanId as never,
    threadId: 'thread-1' as never,
    processName: 'rank-1',
    name,
    keywords: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    primaryTimingKey: 'default',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: 0,
        endTimeMs: durationMs,
        durationMs,
        durationMsAsString: options.durationMsAsString ?? `${durationMs}ms`,
      },
    },
    userData: undefined,
    filterMask: options.filterMask ?? TRACE_SPAN_FILTER_MASK_NONE,
    isFiltered: (options.filterMask ?? TRACE_SPAN_FILTER_MASK_NONE) !== TRACE_SPAN_FILTER_MASK_NONE,
  };
}

/**
 * Build one minimal trace-graph facade that serves the card's data lookups.
 */
function createTraceGraph(params: {
  /** Span metadata addressed by graph-owned visible or raw endpoint refs. */
  spans: TraceCardSpan[];
  /** Filtered parent-chain entries returned by the existing graph helper. */
  dependencyChain: TraceCardSpan[];
  /** Optional explicit filter state for source-versus-rendered endpoint coverage. */
  hasActiveSpanFilter?: boolean;
  /** Canonical cross-process dependency ref owned by this graph. */
  dependencyRef?: CrossProcessDependencyRef;
  /** Raw source start endpoint used for stitched dependency projections. */
  sourceStartSpanRef?: SpanRef;
  /** Raw source end endpoint used for stitched dependency projections. */
  sourceEndSpanRef?: SpanRef;
  /** Dependency keywords returned directly by the owning graph. */
  keywords?: ReadonlySet<string>;
  /** Dependency topology that decides whether parent-chain badges are rendered. */
  topology?: 'parent' | 'cross';
  /** Dependency wait duration returned without a materialized row. */
  waitTimeMs?: number;
  /** Dependency wait mode returned without materializing the Arrow row. */
  waitMode?: 'start-to-start' | 'end-to-start' | 'child-start-to-child-start';
  /** Whether the cross-process dependency is currently waiting. */
  waiting?: boolean;
  /** Whether the dependency wait has not yet finished. */
  waitNotFinished?: boolean;
}): TraceGraph {
  const spanMap = new Map(params.spans.map((span) => [span.spanRef, span]));
  const dependencyRef = params.dependencyRef ?? DEFAULT_CROSS_PROCESS_DEPENDENCY_REF;
  const startSpanRef = params.spans[0]?.spanRef ?? null;
  const endSpanRef = params.spans[1]?.spanRef ?? null;
  const keywords = params.keywords ?? new Set(['PARENT']);
  const process = {
    type: 'trace-process',
    processId: 'rank-1',
    name: 'process-1',
  } as unknown as TraceProcess;
  const thread = {
    type: 'trace-thread',
    processId: 'rank-1',
    threadId: 'thread-1' as never,
    name: 'thread-1',
  } as unknown as TraceThread;

  return {
    getDependencySource: vi.fn(() => {
      throw new Error('Dependency cards must not materialize dependency sources');
    }),
    materializeCrossProcessDependency: vi.fn(() => {
      throw new Error('Dependency cards must not materialize cross-process dependencies');
    }),
    getCrossProcessDependencyTopology: vi.fn((candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.topology ?? 'parent') : null,
    ),
    getDependencyStartSpan: vi.fn((candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? startSpanRef : null,
    ),
    getDependencyEndSpan: vi.fn((candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? endSpanRef : null,
    ),
    getDependencySourceStartSpan: vi.fn((candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.sourceStartSpanRef ?? startSpanRef) : null,
    ),
    getDependencySourceEndSpan: vi.fn((candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.sourceEndSpanRef ?? endSpanRef) : null,
    ),
    getDependencyKeywords: (candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? keywords : null,
    getDependencyWaitTimeMs: (candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.waitTimeMs ?? 12) : null,
    getDependencyWaitMode: (candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.waitMode ?? 'start-to-start') : null,
    getCrossProcessDependencyWaiting: (candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.waiting ?? false) : null,
    getCrossProcessDependencyWaitNotFinished: (candidateRef: CrossProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.waitNotFinished ?? false) : null,
    getSpanName: (spanRef: SpanRef) => spanMap.get(spanRef)?.name ?? null,
    getSpanOwnerRefs: () => ({
      processRef: 1 as never,
      threadRef: 1 as never,
    }),
    getProcessSourceByRef: () => ({ processRef: 1 as never, name: process.name, rankNum: 0 }),
    getThreadSourceByRef: () => ({
      threadRef: 1 as never,
      processRef: 1 as never,
      name: thread.name,
    }),
    hasActiveSpanFilter: () =>
      params.hasActiveSpanFilter ??
      params.spans.some((span) => span.filterMask !== TRACE_SPAN_FILTER_MASK_NONE),
    spanFilterReason: (spanRef: SpanRef) => {
      const filterMask = spanMap.get(spanRef)?.filterMask ?? TRACE_SPAN_FILTER_MASK_NONE;
      return {
        filterMask,
        isFiltered: filterMask !== TRACE_SPAN_FILTER_MASK_NONE,
        state: filterMask !== TRACE_SPAN_FILTER_MASK_NONE ? 'filtered' : 'visible',
      };
    },
    getSpanDurationLabel: (spanRef: SpanRef) =>
      spanMap.get(spanRef)?.timings.default?.durationMsAsString ?? null,
    getSpanDurationMs: (spanRef: SpanRef) =>
      spanMap.get(spanRef)?.timings.default?.durationMs ?? null,
    testDependencyChain: params.dependencyChain,
    spanIsFiltered: (spanRef: SpanRef) =>
      (spanMap.get(spanRef)?.filterMask ?? TRACE_SPAN_FILTER_MASK_NONE) !==
      TRACE_SPAN_FILTER_MASK_NONE,
  } as unknown as TraceGraph;
}

/** Returns one rendered mock badge by its label text. */
function findBadgeByText(label: string): HTMLElement | undefined {
  return [...(container?.querySelectorAll<HTMLElement>('[data-filtered]') ?? [])].find(
    (element) => element.textContent === label,
  );
}
