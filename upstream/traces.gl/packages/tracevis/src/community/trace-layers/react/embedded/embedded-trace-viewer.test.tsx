import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildTracePreparedTrackState } from '../../trace';
import { EmbeddedTraceViewer } from './embedded-trace-viewer';

import type { TraceEngine, TraceSelectedSpan } from '../../trace';
import type { Root } from 'react-dom/client';

vi.mock('../components/deck-trace-graph/deck-trace-graph', () => ({
  DeckTraceGraph: () => <div data-testid="trace-graph" />,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  container?.remove();
  container = null;
  root = null;
});

describe('EmbeddedTraceViewer', () => {
  it('reads selection from the replacement engine immediately', () => {
    const selectedEngine = buildEngine([buildSelectedSpan('old-trace-span')]);
    const replacementEngine = buildEngine([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={selectedEngine}
          host={{ displayMode: 'inline', sendFollowUpMessage: vi.fn() }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });
    expect(container.textContent).toContain('Explain span');
    expect(container.textContent).toContain('old-trace-span');

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={replacementEngine}
          host={{ displayMode: 'inline', sendFollowUpMessage: vi.fn() }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });

    expect(container.textContent).not.toContain('old-trace-span');
    expect(container.textContent).not.toContain('Explain span');
    expect(container.textContent).toContain('Ask about trace');
    expect(container.textContent).not.toContain('selected');
  });

  it('summarizes prepared trace state and keeps conversation actions available without selection', () => {
    const sendFollowUpMessage = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={buildEngine([], 4, 0, 102)}
          host={{ displayMode: 'inline', sendFollowUpMessage }}
          sourceKind="chrome-trace"
          title="Request trace"
        />,
      );
    });

    expect(container.textContent).toContain('Request trace');
    expect(container.textContent).toContain('4 processes');
    expect(container.textContent).toContain('102 ms');
    expect(container.textContent).toContain('Conversation connected');
    expect(container.textContent).toContain('Ask about trace');

    act(() => container?.querySelector('button')?.click());

    expect(sendFollowUpMessage).toHaveBeenCalledWith(
      'Summarize the visible trace and identify potential bottlenecks.',
    );
  });

  it('describes the primary selected span and adapts conversation actions to selection count', () => {
    const sendFollowUpMessage = vi.fn();
    const primarySpan = buildSelectedSpan('render', 2.5);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={buildEngine([primarySpan])}
          host={{ displayMode: 'inline', sendFollowUpMessage }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });

    expect(container.textContent).toContain('Selected');
    expect(container.textContent).toContain('render');
    expect(container.textContent).toContain('worker');
    expect(container.textContent).toContain('2.5 ms');
    expect(container.textContent).toContain('Explain span');

    act(() => container?.querySelector('button')?.click());

    expect(sendFollowUpMessage).toHaveBeenCalledWith('Explain the selected trace span: "render".');

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={buildEngine([primarySpan, buildSelectedSpan('commit')])}
          host={{ displayMode: 'inline', sendFollowUpMessage }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });

    expect(container.textContent).toContain('2 selected');
    expect(container.textContent).toContain('Compare spans');

    act(() => container?.querySelector('button')?.click());

    expect(sendFollowUpMessage).toHaveBeenLastCalledWith(
      'Compare the selected trace spans: "render", "commit".',
    );
  });

  it('omits invalid trace and selected-span durations', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={buildEngine([buildSelectedSpan('render', Number.POSITIVE_INFINITY)], 1, 10, 5)}
          host={{ displayMode: 'inline' }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });

    expect(container.textContent).toContain('1 process');
    expect(container.textContent).toContain('render');
    expect(container.textContent).not.toContain('Infinity');
    expect(container.textContent).not.toContain('-5 ms');
  });

  it('expands and returns to the conversation through symmetric host controls', () => {
    const requestDisplayMode = vi.fn();
    const sendFollowUpMessage = vi.fn();
    const engine = buildEngine([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={engine}
          host={{ displayMode: 'inline', requestDisplayMode, sendFollowUpMessage }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });

    expect(container.querySelectorAll('button')).toHaveLength(2);
    expect(container.textContent).toContain('Expand');

    act(() => container?.querySelectorAll('button')[1]?.click());

    expect(requestDisplayMode).toHaveBeenLastCalledWith('fullscreen');

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={engine}
          host={{ displayMode: 'fullscreen', requestDisplayMode, sendFollowUpMessage }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });

    expect(container.querySelectorAll('button')).toHaveLength(2);
    expect(container.textContent).toContain('Return to conversation');

    act(() => container?.querySelectorAll('button')[1]?.click());

    expect(requestDisplayMode).toHaveBeenLastCalledWith('inline');
  });

  it('attaches a bounded controller and detaches it on unmount', () => {
    const onControllerChange = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={buildEngine([])}
          host={{ displayMode: 'inline' }}
          sourceKind="chrome-trace"
          title="Trace"
          onControllerChange={onControllerChange}
        />,
      );
    });

    const controller = onControllerChange.mock.calls[0]?.[0];
    expect(controller?.getContext()).toMatchObject({
      version: 1,
      sourceKind: 'chrome-trace',
      engineRevision: 1,
      visibleTimeWindow: { startTimeMs: 10, endTimeMs: 20 },
    });

    act(() => root?.unmount());
    root = null;
    expect(onControllerChange).toHaveBeenLastCalledWith(null);
  });

  it('renders an engine-backed process sidebar with keyboard reordering and visibility', () => {
    const engine = buildTrackManagerEngine();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <EmbeddedTraceViewer
          engine={engine}
          host={{ displayMode: 'inline' }}
          sourceKind="chrome-trace"
          title="Trace"
        />,
      );
    });

    expect(container.textContent).toContain('Processes');
    expect(container.textContent).toContain('Renderer');
    expect(container.textContent).toContain('GPU');

    const reorderRenderer = container.querySelector<HTMLButtonElement>(
      '[aria-label^="Reorder Renderer"]',
    );
    act(() => {
      reorderRenderer?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
    });
    expect(engine.setProcessOrder).toHaveBeenCalledWith(['gpu', 'renderer']);

    act(() => {
      container?.querySelector<HTMLButtonElement>('[aria-label="Hide Renderer"]')?.click();
    });
    expect(engine.setProcessVisible).toHaveBeenCalledWith('renderer', false);
  });
});

function buildEngine(
  selectedSpans: readonly TraceSelectedSpan[],
  processCount = 1,
  minTimeMs = 10,
  maxTimeMs = 20,
): TraceEngine {
  const traceGraph = {
    minTimeMs,
    maxTimeMs,
    stats: { processCount },
    traceDataset: { processes: [{}] },
  };
  const snapshot = {
    revision: 1,
    selectedSpans,
    traceGraphs: [traceGraph],
    primaryTraceGraph: traceGraph,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
  } as unknown as TraceEngine;
}

/** Builds a minimal engine surface with prepared process rows and mutable control spies. */
function buildTrackManagerEngine(): TraceEngine & {
  setProcessOrder: ReturnType<typeof vi.fn>;
  setProcessVisible: ReturnType<typeof vi.fn>;
  setAllProcessesVisible: ReturnType<typeof vi.fn>;
} {
  const trackState = buildTracePreparedTrackState({
    tracks: [
      { id: 'renderer', label: 'Renderer', kind: 'leaf', type: 'process' },
      { id: 'gpu', label: 'GPU', kind: 'leaf', type: 'process' },
    ],
  });
  const traceGraph = {
    minTimeMs: 0,
    maxTimeMs: 10,
    stats: { processCount: 2 },
  };
  const snapshot = {
    revision: 1,
    selectedSpans: [],
    traceGraphs: [traceGraph],
    primaryTraceGraph: traceGraph,
    traceViewState: { preparedTrackStates: [trackState] },
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    setProcessOrder: vi.fn(),
    setProcessVisible: vi.fn(),
    setAllProcessesVisible: vi.fn(),
  } as unknown as TraceEngine & {
    setProcessOrder: ReturnType<typeof vi.fn>;
    setProcessVisible: ReturnType<typeof vi.fn>;
    setAllProcessesVisible: ReturnType<typeof vi.fn>;
  };
}

function buildSelectedSpan(name: string, durationMs?: number): TraceSelectedSpan {
  return {
    spanRef: 1 as TraceSelectedSpan['spanRef'],
    span: {
      spanRef: 1 as TraceSelectedSpan['spanRef'],
      spanId: 'span-1' as TraceSelectedSpan['span']['spanId'],
      threadId: 'thread-1' as TraceSelectedSpan['span']['threadId'],
      processName: 'worker',
      name,
      crossProcessEndpointId: null,
      crossProcessDependencyEndpoints: [],
      primaryTimingKey: 'duration',
      timings:
        durationMs == null
          ? {}
          : {
              duration: {
                status: 'finished',
                startTimeMs: 10,
                endTimeMs: 10 + durationMs,
                durationMs,
                durationMsAsString: `${durationMs} ms`,
              },
            },
      filterMask: 0,
      isFiltered: false,
    },
  };
}
