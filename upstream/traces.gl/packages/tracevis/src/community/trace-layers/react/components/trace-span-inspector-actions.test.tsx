import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildJSONTrace } from '../../trace/ingestion/json-trace';
import { createRuntimeTraceGraph } from '../../trace/trace-graph/trace-graph-test-fixtures';
import { TraceSpanInspectorActions } from './trace-span-inspector-actions';

import type {
  SpanRef,
  TraceProcess,
  TraceProcessId,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from '../../trace';
import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceSpanInspectorActions', () => {
  it('dispatches exact navigation, focus, and Span Tree actions', () => {
    const fixture = createFixture();
    const onNavigateToSpanRef = vi.fn();
    const onFocusSpanRef = vi.fn();
    const onOpenSpanTree = vi.fn();
    const rendered = renderActions({
      ...fixture,
      onNavigateToSpanRef,
      onFocusSpanRef,
      onOpenSpanTree,
    });

    click(rendered, 'Go to selected span');
    click(rendered, 'Focus on selected span');
    click(rendered, 'Open selected span in Span Tree');

    expect(onNavigateToSpanRef).toHaveBeenCalledWith(fixture.spanRef);
    expect(onFocusSpanRef).toHaveBeenCalledWith(fixture.spanRef);
    expect(onOpenSpanTree).toHaveBeenCalledWith(fixture.spanRef);
  });

  it('copies bounded JSON context and an evidence-oriented prompt on explicit clicks', async () => {
    const fixture = createFixture();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const rendered = renderActions({ ...fixture, writeText });

    click(rendered, 'Copy span context');
    await flushPromises();
    const contextText = writeText.mock.calls[0]?.[0] as string;
    expect(JSON.parse(contextText)).toMatchObject({
      version: 1,
      span: { spanId: 'selected', attributes: { frame: 12 } },
    });
    expect(rendered.textContent).toContain('Span context copied.');

    click(rendered, 'Copy investigation prompt');
    await flushPromises();
    const prompt = writeText.mock.calls[1]?.[0] as string;
    expect(prompt).toContain('tracevis_get_snapshot');
    expect(prompt).toContain('Distinguish evidence from hypotheses');
    expect(prompt).toContain('"spanId": "selected"');
    expect(rendered.textContent).toContain('Investigation prompt copied.');
  });

  it('disables viewport mutations for hidden spans and reports clipboard failures safely', async () => {
    const fixture = createFixture();
    const onNavigateToSpanRef = vi.fn();
    const onFocusSpanRef = vi.fn();
    const rendered = renderActions({
      ...fixture,
      isFiltered: true,
      onNavigateToSpanRef,
      onFocusSpanRef,
      writeText: vi.fn().mockRejectedValue(new Error('secret stack details')),
    });

    const goToButton = getButton(rendered, 'Go to selected span');
    const focusButton = getButton(rendered, 'Focus on selected span');
    expect(goToButton.disabled).toBe(true);
    expect(focusButton.disabled).toBe(true);
    click(rendered, 'Copy span context');
    await flushPromises();

    expect(onNavigateToSpanRef).not.toHaveBeenCalled();
    expect(onFocusSpanRef).not.toHaveBeenCalled();
    expect(rendered.textContent).toContain('Unable to copy span context.');
    expect(rendered.textContent).not.toContain('secret stack details');
  });

  it('opens a selected-span Codex task only after an explicit Why slow click', () => {
    const fixture = createFixture();
    const onInvestigateWithCodex = vi.fn();
    const rendered = renderActions({ ...fixture, onInvestigateWithCodex });

    expect(rendered.textContent).toContain('Why slow?');
    expect(onInvestigateWithCodex).not.toHaveBeenCalled();
    click(rendered, 'Ask Codex why the selected span is slow');
    expect(onInvestigateWithCodex).toHaveBeenCalledOnce();
  });
});

function renderActions(params: {
  traceGraph: ReturnType<typeof createFixture>['traceGraph'];
  spanRef: SpanRef;
  isFiltered?: boolean;
  focused?: boolean;
  onNavigateToSpanRef?: (spanRef: SpanRef) => void;
  onFocusSpanRef?: (spanRef: SpanRef) => void;
  onOpenSpanTree?: (spanRef: SpanRef) => void;
  onInvestigateWithCodex?: () => void;
  writeText?: (text: string) => void | Promise<void>;
}): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceSpanInspectorActions
        traceGraph={params.traceGraph}
        spanRef={params.spanRef}
        isFiltered={params.isFiltered ?? false}
        focused={params.focused ?? false}
        onNavigateToSpanRef={params.onNavigateToSpanRef ?? vi.fn()}
        onFocusSpanRef={params.onFocusSpanRef ?? vi.fn()}
        onOpenSpanTree={params.onOpenSpanTree}
        onInvestigateWithCodex={params.onInvestigateWithCodex}
        writeText={params.writeText}
      />,
    );
  });
  return container;
}

function createFixture() {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'Main',
    threadId: 'main' as TraceThreadId,
    processId: 'renderer' as TraceProcessId,
  };
  const span: TraceSpan = {
    type: 'trace-span',
    spanId: 'selected' as TraceSpanId,
    threadId: thread.threadId,
    processName: 'renderer',
    name: 'Render frame',
    keywords: ['gpu'],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
        status: 'finished',
        startTimeMs: 10,
        endTimeMs: 15,
        durationMs: 5,
        durationMsAsString: '5ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    userData: { frame: 12 },
  };
  const process: TraceProcess = {
    type: 'trace-process',
    processId: thread.processId,
    name: 'renderer',
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [span],
    spanMap: { [span.spanId]: span },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };
  const traceGraph = createRuntimeTraceGraph(
    buildJSONTrace([process], [], { name: 'inspector-actions-test' }),
  );
  return { traceGraph, spanRef: traceGraph.getSpanRefById(span.spanId)! };
}

function getButton(rendered: HTMLDivElement, label: string): HTMLButtonElement {
  const button = rendered.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) {
    throw new Error(`Expected action button: ${label}`);
  }
  return button;
}

function click(rendered: HTMLDivElement, label: string): void {
  flushSync(() => getButton(rendered, label).click());
}

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
