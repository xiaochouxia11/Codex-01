import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  encodeCrossProcessDependencyRef,
  encodeLocalSpanRef,
  encodeSameProcessDependencyRef,
} from '../../../trace';
import { TraceTooltip } from './trace-tooltip';

import type {
  CrossProcessDependencyRef,
  ProcessRef,
  SameProcessDependencyRef,
  SpanRef,
  ThreadRef,
  TraceCrossProcessDependency,
  TraceCrossProcessDependencyRenderSource,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceGraph,
  TracePreparedOwnerHoverStats,
  TraceRenderSpan,
  TraceSameProcessDependency,
  TraceSameProcessDependencyRenderSource,
  TraceSpan,
  TraceSpanId,
  TraceStyle,
  TraceVisSettings,
} from '../../../trace';
import type { Root } from 'react-dom/client';

const traceCrossProcessDependencyCardSpy = vi.hoisted(() => vi.fn());
const traceSameProcessDependencyCardSpy = vi.hoisted(() => vi.fn());
const clipboardWriteTextSpy = vi.hoisted(() => vi.fn());

vi.mock('./cards/trace-cross-process-dependency-card', () => ({
  TraceCrossProcessDependencyCard: (props: {
    /** Canonical cross-process dependency ref picked from the owning graph. */
    dependencyRef: CrossProcessDependencyRef;
    /** Exact graph owning the picked cross-process dependency ref. */
    traceGraph: TraceGraph;
  }) => {
    traceCrossProcessDependencyCardSpy(props);
    return <div data-testid="cross-process-dependency-card">{String(props.dependencyRef)}</div>;
  },
}));

vi.mock('./cards/trace-same-process-dependency-card', () => ({
  TraceSameProcessDependencyCard: (props: {
    /** Canonical same-process dependency ref picked from the owning graph. */
    dependencyRef: SameProcessDependencyRef;
    /** Exact graph owning the picked same-process dependency ref. */
    traceGraph: TraceGraph;
  }) => {
    traceSameProcessDependencyCardSpy(props);
    return <div data-testid="same-process-dependency-card">{String(props.dependencyRef)}</div>;
  },
}));

vi.mock('./cards/trace-span-card', () => ({
  TraceSpanCard: () => <div data-testid="trace-span-card">span-card</div>,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

describe('TraceTooltip', () => {
  afterEach(() => {
    traceCrossProcessDependencyCardSpy.mockClear();
    traceSameProcessDependencyCardSpy.mockClear();
    clipboardWriteTextSpy.mockReset();
    root?.unmount();
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('renders direct cross-process-dependency hover cards when span cards hide cross-process deps', () => {
    const dependency = makeCrossProcessDependency();
    const comparisonTraceGraph = { name: 'comparison-trace' } as TraceGraph;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={dependency}
          traceGraph={comparisonTraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          traceSpanCardOptions={{ showCrossProcessDependencies: false }}
        />,
      );
    });

    expect(container.querySelector('[data-testid="cross-process-dependency-card"]')).not.toBeNull();
    expect(container.textContent).toContain(String(dependency.dependencyRef));
    expect(traceCrossProcessDependencyCardSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        dependencyRef: dependency.dependencyRef,
        traceGraph: comparisonTraceGraph,
        compact: true,
      }),
    );
    expect(traceCrossProcessDependencyCardSpy.mock.lastCall?.[0]).not.toHaveProperty('crossDep');
  });

  it('passes same-process dependency picks and their exact comparison graph to the card', () => {
    const dependencyRef = encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 5));
    const comparisonTraceGraph = { name: 'comparison-trace' } as TraceGraph;
    const dependency = {
      type: 'trace-same-process-dependency',
      dependencyRef,
      processRef: 1 as ProcessRef,
      startSpanRef: 1 as SpanRef,
      endSpanRef: 2 as SpanRef,
      waitMode: 'end-to-start',
      bidirectional: false,
      waitTimeMs: 100,
      isParent: false,
    } satisfies TraceSameProcessDependencyRenderSource;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={dependency}
          traceGraph={comparisonTraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
        />,
      );
    });

    expect(
      container.querySelector('[data-testid="same-process-dependency-card"]')?.textContent,
    ).toBe(String(dependencyRef));
    expect(traceSameProcessDependencyCardSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ dependencyRef, traceGraph: comparisonTraceGraph, compact: true }),
    );
    expect(traceSameProcessDependencyCardSpy.mock.lastCall?.[0]).not.toHaveProperty('dependency');
  });

  it.each([
    {
      description: 'a same-process dependency without a ref',
      createDependency: () => ({ ...makeSameProcessDependency(), dependencyRef: undefined }),
    },
    {
      description: 'a same-process dependency with a cross-process ref',
      createDependency: () => ({
        ...makeSameProcessDependency(),
        dependencyRef: encodeCrossProcessDependencyRef(7),
      }),
    },
    {
      description: 'a cross-process dependency without a ref',
      createDependency: () => ({ ...makeCrossProcessDependency(), dependencyRef: undefined }),
    },
    {
      description: 'a cross-process dependency with a same-process ref',
      createDependency: () => ({
        ...makeCrossProcessDependency(),
        dependencyRef: encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 7)),
      }),
    },
  ])('returns null for $description', ({ createDependency }) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={createDependency()}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
        />,
      );
    });

    expect(container.textContent).toBe('');
    expect(traceSameProcessDependencyCardSpy).not.toHaveBeenCalled();
    expect(traceCrossProcessDependencyCardSpy).not.toHaveBeenCalled();
  });

  it('renders span hover cards through TraceSpanCard', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={makeTraceRenderSpan()}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
        />,
      );
    });

    expect(container.querySelector('[data-testid="trace-span-card"]')?.textContent).toBe(
      'span-card',
    );
  });

  it('forwards a normalized process node name and preserves its navigation callback', () => {
    const processInfo = Object.freeze({ category: 'worker' });
    const onProcessInfoClick = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={{
            type: 'trace-process-info',
            processId: 'process-1',
            rankNum: 1,
            processName: 'worker-1',
            processInfo,
            nodeName: 'node-a',
            copyText: 'worker-1',
          }}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          onProcessInfoClick={onProcessInfoClick}
        />,
      );
    });

    const nodeButton = container.querySelector('button');
    expect(nodeButton?.textContent).toBe('node-a');
    expect(container.textContent).toContain('category');
    flushSync(() => {
      nodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onProcessInfoClick).toHaveBeenCalledExactlyOnceWith('process-1', processInfo);
    expect(onProcessInfoClick.mock.calls[0]![1]).toBe(processInfo);
  });

  it('shows prepared lane, component, and longest-span statistics on process labels', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={{
            type: 'trace-process-info',
            processId: 'rank-1',
            rankNum: 1,
            processName: 'rank-1',
            copyText: 'rank-1',
          }}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          ownerHoverStats={makeOwnerHoverStats()}
        />,
      );
    });

    expect(container.textContent).toContain('Lanes');
    expect(container.textContent).toContain('Spans');
    expect(container.textContent).toContain('Top components');
    expect(container.textContent).toContain('api');
    expect(container.textContent).toContain('cache');
    expect(container.textContent).toContain('queue');
    expect(container.textContent).toContain('Longest span');
    expect(container.textContent).toContain('request-handler');
    expect(container.textContent).toContain('42 ms');
  });

  it('shows prepared owner statistics on thread labels', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={{
            type: 'trace-thread',
            name: 'worker-thread',
            threadId: 'worker-thread' as never,
            processId: 'rank-1',
          }}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          ownerHoverStats={makeOwnerHoverStats()}
        />,
      );
    });

    expect(container.textContent).toContain('worker-thread');
    expect(container.textContent).toContain('Lanes');
    expect(container.textContent).toContain('Top components');
    expect(container.textContent).toContain('request-handler');
  });

  it('copies app-formatted hovered span text without JSON quoting', () => {
    const formatSpanCopyText = vi.fn(() => '*span-1* · 1 ms · rank-1@thread-1 · finished');
    stubClipboard();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={makeTraceRenderSpan()}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          traceSpanCardOptions={{ formatSpanCopyText }}
        />,
      );
    });

    copyHoveredTooltip();

    expect(formatSpanCopyText).toHaveBeenCalledWith(
      expect.objectContaining({ spanRef: 1, spanId: 'span-1', name: 'span-1' }),
    );
    expect(clipboardWriteTextSpy).toHaveBeenCalledWith(
      '*span-1* · 1 ms · rank-1@thread-1 · finished',
    );
  });

  it('applies app-owned span formatting to full trace-span hover payloads as well', () => {
    const formatSpanCopyText = vi.fn(() => '*full span*');
    stubClipboard();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={makeTraceSpan()}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          traceSpanCardOptions={{ formatSpanCopyText }}
        />,
      );
    });

    copyHoveredTooltip();

    expect(formatSpanCopyText).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'trace-span', spanId: 'span-1' }),
    );
    expect(clipboardWriteTextSpy).toHaveBeenCalledWith('*full span*');
  });

  it('preserves the default bounded hovered-span JSON when no app formatter is supplied', () => {
    stubClipboard();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={makeTraceSpan()}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
        />,
      );
    });

    copyHoveredTooltip();

    expect(clipboardWriteTextSpy).toHaveBeenCalledWith(
      JSON.stringify({ spanRef: 1, spanId: 'span-1', name: 'span-1' }, null, 2),
    );
  });

  it('preserves app-owned JSON extraction for non-span hover objects', () => {
    const formatSpanCopyText = vi.fn(() => 'span-only text');
    const getJSON = vi.fn(() => ({ event: 'deployment' }));
    stubClipboard();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={{
            type: 'trace-event',
            eventId: 'event-1' as never,
            name: 'deployment',
            atTimeMs: 1,
          }}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          traceSpanCardOptions={{ formatSpanCopyText }}
          getJSON={getJSON}
          renderTraceEventCard={() => <div data-testid="trace-event-card" />}
        />,
      );
    });

    copyHoveredTooltip();

    expect(getJSON).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'trace-event', name: 'deployment' }),
    );
    expect(formatSpanCopyText).not.toHaveBeenCalled();
    expect(clipboardWriteTextSpy).toHaveBeenCalledWith(
      JSON.stringify({ event: 'deployment' }, null, 2),
    );
  });

  it('passes minimal cross-process picks and their exact comparison graph to the card', () => {
    const dependencyRef = encodeCrossProcessDependencyRef(7);
    const comparisonTraceGraph = { name: 'comparison-trace' } as TraceGraph;
    const dependency = {
      type: 'trace-cross-process-dependency',
      dependencyRef,
      startSpanRef: 1 as SpanRef,
      endSpanRef: 2 as SpanRef,
      waitMode: 'end-to-start',
      bidirectional: false,
      waitTimeMs: 100,
      isParent: false,
      startRankNum: 0,
      endRankNum: 1,
    } satisfies TraceCrossProcessDependencyRenderSource;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={dependency}
          traceGraph={comparisonTraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
        />,
      );
    });

    expect(traceCrossProcessDependencyCardSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ dependencyRef, traceGraph: comparisonTraceGraph }),
    );
    expect(traceCrossProcessDependencyCardSpy.mock.lastCall?.[0]).not.toHaveProperty('crossDep');
  });

  it('renders app-owned trace-event cards when provided', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceTooltip
          object={{
            type: 'trace-event',
            eventId: 'event-1' as never,
            name: 'deployment',
            atTimeMs: 1,
          }}
          traceGraph={{} as TraceGraph}
          traceLabels={{ processLabel: 'Process', spanLabel: 'Span', threadLabel: 'Thread' }}
          traceStyle={{} as TraceStyle}
          traceSettings={{} as TraceVisSettings}
          renderTraceEventCard={(event) => <div data-testid="trace-event-card">{event.name}</div>}
        />,
      );
    });

    expect(container.querySelector('[data-testid="trace-event-card"]')?.textContent).toBe(
      'deployment',
    );
  });
});

/** Creates one bounded, engine-prepared owner summary for process and thread tooltip tests. */
function makeOwnerHoverStats(): TracePreparedOwnerHoverStats {
  return {
    laneCount: 5,
    spanCount: 12,
    topComponents: [
      { name: 'api', spanCount: 7 },
      { name: 'cache', spanCount: 3 },
      { name: 'queue', spanCount: 2 },
    ],
    longestSpan: {
      spanRef: 1 as SpanRef,
      name: 'request-handler',
      durationMs: 42,
    },
  };
}

/**
 * Builds one complete span fixture accepted by both generic and lightweight tooltip paths.
 *
 * @returns Span whose scalar identity, owning process, and timing can be formatted for copying.
 */
function makeTraceSpan(): TraceSpan {
  return {
    type: 'trace-span',
    spanRef: 1 as SpanRef,
    spanId: 'span-1' as TraceSpanId,
    threadId: 'thread-1' as never,
    processName: 'rank-1',
    name: 'span-1',
    keywords: [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: 'finished',
        startTimeMs: 0,
        endTimeMs: 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
}

/**
 * Builds one Arrow-native hover payload without materializing a full trace span object.
 *
 * @returns Lightweight render span carrying the scalar owner, identity, and timing fields.
 */
function makeTraceRenderSpan(): TraceRenderSpan {
  const span = makeTraceSpan();
  return {
    spanRef: span.spanRef!,
    processRef: 1 as ProcessRef,
    threadRef: 2 as ThreadRef,
    spanId: span.spanId,
    threadId: span.threadId,
    primaryTimingKey: span.primaryTimingKey,
    timings: span.timings,
    processName: span.processName,
    name: span.name,
    source: null,
    keywords: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
}

/**
 * Installs a writable clipboard isolated to one mounted-tooltip interaction test.
 */
function stubClipboard(): void {
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: clipboardWriteTextSpy,
    },
  });
}

/**
 * Dispatches the existing document-scoped copy shortcut consumed by hovered trace tooltips.
 */
function copyHoveredTooltip(): void {
  document.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'c',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/** Builds one graph-owned same-process compatibility dependency with its canonical ref. */
function makeSameProcessDependency(): TraceSameProcessDependency {
  return {
    type: 'trace-same-process-dependency',
    dependencyRef: encodeSameProcessDependencyRef(encodeLocalSpanRef(0, 3)),
    dependencyId: 'same-process-dependency' as TraceDependencyId,
    startSpanId: 'start-span' as TraceSpanId,
    endSpanId: 'end-span' as TraceSpanId,
    waitMode: 'end-to-start',
    bidirectional: false,
    waitTimeMs: 100,
    keywords: new Set<string>(),
  };
}

/** Builds one graph-owned cross-process compatibility dependency with its canonical ref. */
function makeCrossProcessDependency(): TraceCrossProcessDependency {
  return {
    type: 'trace-cross-process-dependency',
    dependencyRef: encodeCrossProcessDependencyRef(3),
    dependencyId: 'cross-process-dependency' as TraceDependencyId,
    endpointId: 'cross-process-dependency:endpoint' as TraceCrossProcessEndpointId,
    startRankNum: 0,
    endRankNum: 1,
    startSpanId: 'start-span' as TraceSpanId,
    endSpanId: 'end-span' as TraceSpanId,
    waitMode: 'end-to-start',
    bidirectional: false,
    topology: 'cross',
    waitTimeMs: 100,
    waiting: false,
    waitNotFinished: false,
    keywords: new Set<string>(),
  };
}
