import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_TRACE_STYLE,
  encodeLocalSpanRef,
  encodeSameProcessDependencyRef,
  TRACE_SPAN_FILTER_MASK_NONE,
  TRACE_SPAN_FILTER_MASK_REGEXP,
  TRACE_SPAN_FILTER_MASK_SOURCE,
} from '../../../../trace';
import { TraceSameProcessDependencyCard } from './trace-same-process-dependency-card';

import type {
  SameProcessDependencyRef,
  SpanRef,
  TraceCardSpan,
  TraceGraph,
  TraceThread,
  TraceVisSettings,
} from '../../../../trace';
import type { Root } from 'react-dom/client';

vi.mock('./trace-span-name-badge', () => ({
  TraceSpanNameBadge: ({
    className,
    maxLabelLength,
    spanRef,
    traceGraph,
  }: {
    /** Compact badge sizing classes passed by the hovered dependency card. */
    className?: string;
    /** Maximum compact badge label length before middle truncation. */
    maxLabelLength?: number;
    spanRef: SpanRef;
    traceGraph: Pick<TraceGraph, 'getSpanName' | 'spanFilterReason'>;
  }) => {
    const filterReason = traceGraph.spanFilterReason(spanRef);
    return (
      <span
        className={className}
        data-filtered={filterReason.isFiltered ? 'true' : 'false'}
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
const DEFAULT_SAME_PROCESS_DEPENDENCY_REF = encodeSameProcessDependencyRef(
  encodeLocalSpanRef(0, 0),
);

describe('TraceSameProcessDependencyCard', () => {
  afterEach(() => {
    flushSync(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
  });

  it('marks text-filtered endpoint badges as hidden', () => {
    const startSpan = createSpan(
      1,
      'hidden-start-span',
      'hidden-start-span',
      TRACE_SPAN_FILTER_MASK_REGEXP,
    );
    const endSpan = createSpan(
      2,
      'hidden-end-span',
      'hidden-end-span',
      TRACE_SPAN_FILTER_MASK_SOURCE,
    );

    renderTraceSameProcessDependencyCard({
      dependencyRef: DEFAULT_SAME_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [startSpan, endSpan],
      }),
    });

    expect(findBadgeByText('hidden-start-span')?.dataset.filtered).toBe('true');
    expect(findBadgeByText('hidden-end-span')?.dataset.filtered).toBe('true');
  });

  it('reads waits, keywords, and direction from the owning graph without materializing a row', () => {
    const dependencyRef = encodeSameProcessDependencyRef(encodeLocalSpanRef(1, 3));
    const traceGraph = createTraceGraph({
      spans: [createSpan(1, 'start-span', 'start-span'), createSpan(2, 'end-span', 'end-span')],
      dependencyRef,
      keywords: new Set(['SUBMIT', 'COMPUTE']),
      bidirectional: true,
      waitMode: 'end-to-start',
      waitTimeMs: 12,
    });

    renderTraceSameProcessDependencyCard({ dependencyRef, traceGraph });

    expect(container?.textContent).toContain('{SUBMIT, COMPUTE}');
    expect(container?.textContent).toContain('END-TO-START');
    expect(container?.textContent).toContain('BIDIRECTIONAL');
    expect(container?.textContent).toContain('12');
    expect(traceGraph.getDependencyWaitMode).toHaveBeenCalledWith(dependencyRef);
    expect(traceGraph.getDependencyStartSpan).toHaveBeenCalledWith(dependencyRef);
    expect(traceGraph.getDependencyEndSpan).toHaveBeenCalledWith(dependencyRef);
    expect(traceGraph.getDependencySource).not.toHaveBeenCalled();
  });

  it('renders a compact RPC hover card centered on both endpoint spans', () => {
    const traceGraph = createTraceGraph({
      spans: [createSpan(1, 'parent-rpc', 'parent-rpc'), createSpan(2, 'child-rpc', 'child-rpc')],
      keywords: new Set(['PARENT']),
      waitMode: 'child-start-to-child-start',
      waitTimeMs: 4.25,
    });

    renderTraceSameProcessDependencyCard({
      dependencyRef: DEFAULT_SAME_PROCESS_DEPENDENCY_REF,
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
    expect(connector?.textContent).toContain('4.25');
    expect(connector?.querySelector('[data-trace-dependency-compact-label]')?.textContent).toMatch(
      /RPC invocation.*4\.25/,
    );
    expect(connector?.getAttribute('aria-label')).toContain('RPC invocation:');
    expect(connector?.querySelector('[data-trace-dependency-compact-arrow="source"]')).toBeNull();
    expect(
      connector?.querySelector('[data-trace-dependency-compact-arrow="target"]'),
    ).not.toBeNull();
    expect(endpoints).toHaveLength(2);
    expect(endpoints?.[0]?.textContent).toContain('parent-rpc');
    expect(endpoints?.[0]?.textContent).toContain('Thread: thread-1');
    expect(endpoints?.[0]?.className).toContain('items-center');
    expect(endpoints?.[0]?.querySelector('[data-filtered]')?.className).toContain('text-xs');
    expect(
      endpoints?.[0]?.querySelector('[data-filtered]')?.getAttribute('data-max-label-length'),
    ).toBe('32');
    expect(endpoints?.[1]?.textContent).toContain('child-rpc');
    expect(card?.textContent).not.toContain('CHILD-START-TO-CHILD-START');
    expect(traceGraph.getDependencySource).not.toHaveBeenCalled();
  });

  it('keeps warnings and bidirectional state concise in compact hover cards', () => {
    renderTraceSameProcessDependencyCard({
      dependencyRef: DEFAULT_SAME_PROCESS_DEPENDENCY_REF,
      traceGraph: createTraceGraph({
        spans: [createSpan(1, 'submit', 'submit'), createSpan(2, 'compute', 'compute')],
        keywords: new Set(['SUBMIT']),
        bidirectional: true,
        waitTimeMs: 0,
      }),
      compact: true,
    });

    expect(container?.textContent).toContain('Local dependency');
    expect(container?.textContent).toContain('SUBMIT');
    expect(container?.textContent).toContain('Bidirectional');
    expect(container?.textContent).toContain('Possible GPU queue idle');
    const connector = container?.querySelector<HTMLElement>(
      '[data-trace-dependency-compact-connector]',
    );
    expect(connector?.getAttribute('aria-label')).toContain('bidirectional');
    expect(connector?.querySelectorAll('[data-trace-dependency-compact-arrow]')).toHaveLength(2);
    expect(connector?.textContent).toContain('SUBMIT');
  });

  it('rejects a same-process ref owned by a different graph', () => {
    const graphDependencyRef = encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 1));
    const otherGraphDependencyRef = encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 2));
    const traceGraph = createTraceGraph({
      spans: [createSpan(1, 'start-span', 'start-span'), createSpan(2, 'end-span', 'end-span')],
      dependencyRef: graphDependencyRef,
    });

    renderTraceSameProcessDependencyCard({
      dependencyRef: otherGraphDependencyRef,
      traceGraph,
    });

    expect(container?.textContent).toContain('Error: Missing dependency data');
    expect(traceGraph.getDependencySource).not.toHaveBeenCalled();
  });
});

/**
 * Render one same-process dependency card into a fresh DOM container for testing.
 */
function renderTraceSameProcessDependencyCard(params: {
  /** Canonical same-process dependency ref resolved only by the supplied graph. */
  dependencyRef: SameProcessDependencyRef;
  /** Graph that owns the dependency and endpoint span refs. */
  traceGraph: TraceGraph;
  /** Whether to render the narrow endpoint-focused hover presentation. */
  compact?: boolean;
}): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  flushSync(() => {
    root?.render(
      <TraceSameProcessDependencyCard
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
  filterMask = TRACE_SPAN_FILTER_MASK_NONE,
): TraceCardSpan {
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
        endTimeMs: 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    userData: undefined,
    filterMask,
    isFiltered: filterMask !== TRACE_SPAN_FILTER_MASK_NONE,
  };
}

/**
 * Build one minimal trace-graph facade that serves the card's data lookups.
 */
function createTraceGraph(params: {
  /** Span metadata addressed by graph-owned endpoint refs. */
  spans: TraceCardSpan[];
  /** Canonical dependency ref owned by this test graph. */
  dependencyRef?: SameProcessDependencyRef;
  /** Keyword metadata returned by scalar graph accessors. */
  keywords?: ReadonlySet<string>;
  /** Whether the graph-owned dependency is bidirectional. */
  bidirectional?: boolean;
  /** Wait mode returned without materializing a dependency object. */
  waitMode?: 'start-to-start' | 'end-to-start' | 'child-start-to-child-start';
  /** Wait duration returned without materializing a dependency object. */
  waitTimeMs?: number;
}): TraceGraph {
  const spanMap = new Map(params.spans.map((span) => [span.spanRef, span]));
  const dependencyRef = params.dependencyRef ?? DEFAULT_SAME_PROCESS_DEPENDENCY_REF;
  const keywords = params.keywords ?? new Set<string>();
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
    getDependencyWaitMode: vi.fn((candidateRef: SameProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.waitMode ?? 'start-to-start') : null,
    ),
    getDependencyStartSpan: vi.fn((candidateRef: SameProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.spans[0]?.spanRef ?? null) : null,
    ),
    getDependencyEndSpan: vi.fn((candidateRef: SameProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.spans[1]?.spanRef ?? null) : null,
    ),
    getDependencyBidirectional: (candidateRef: SameProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.bidirectional ?? false) : null,
    getDependencyWaitTimeMs: (candidateRef: SameProcessDependencyRef) =>
      candidateRef === dependencyRef ? (params.waitTimeMs ?? 12) : null,
    getDependencyKeywords: (candidateRef: SameProcessDependencyRef) =>
      candidateRef === dependencyRef ? keywords : null,
    getDependencyHasKeyword: (candidateRef: SameProcessDependencyRef, keyword: string) =>
      candidateRef === dependencyRef && keywords.has(keyword),
    getSpanName: (spanRef: SpanRef) => spanMap.get(spanRef)?.name ?? null,
    getSpanOwnerRefs: () => ({
      processRef: 1 as never,
      threadRef: 1 as never,
    }),
    getThreadSourceByRef: () => ({
      threadRef: 1 as never,
      processRef: 1 as never,
      name: thread.name,
    }),
    spanFilterReason: (spanRef: SpanRef) => {
      const filterMask = spanMap.get(spanRef)?.filterMask ?? TRACE_SPAN_FILTER_MASK_NONE;
      return {
        filterMask,
        isFiltered: filterMask !== TRACE_SPAN_FILTER_MASK_NONE,
        state: filterMask !== TRACE_SPAN_FILTER_MASK_NONE ? 'filtered' : 'visible',
      };
    },
  } as unknown as TraceGraph;
}

/** Returns one rendered mock badge by its label text. */
function findBadgeByText(label: string): HTMLElement | undefined {
  return [...(container?.querySelectorAll<HTMLElement>('[data-filtered]') ?? [])].find(
    (element) => element.textContent === label,
  );
}
