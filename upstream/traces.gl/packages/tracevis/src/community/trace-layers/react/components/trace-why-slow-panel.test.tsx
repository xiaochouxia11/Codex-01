import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceWhySlowPanel } from './trace-why-slow-panel';

import type { Root } from 'react-dom/client';
import type { TraceAnalysisSessionSnapshot } from '../../trace';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceWhySlowPanel', () => {
  it('invites an explicit analysis after selection', () => {
    const onStart = vi.fn();
    const rendered = renderPanel({ session: null, canStart: true, onStart });
    const startButton = Array.from(rendered.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Analyze selection'),
    );

    flushSync(() => startButton?.click());
    expect(onStart).toHaveBeenCalledOnce();
    expect(rendered.textContent).toContain('compare peers');
  });

  it('separates observations from hypotheses and dispatches suggested actions', () => {
    const onAction = vi.fn();
    const rendered = renderPanel({ session: createSession(), canStart: true, onAction });

    expect(rendered.textContent).toContain('Observed');
    expect(rendered.textContent).toContain('Hypothesis');
    expect(rendered.textContent).toContain('bounded partial sample');
    const actionButton = Array.from(rendered.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Inspect critical path'),
    );
    flushSync(() => actionButton?.click());
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ commandId: 'tracevis.trace.getCriticalPath' }),
    );
  });
});

/** Mounts one why-slow panel for interaction assertions. */
function renderPanel(props: Parameters<typeof TraceWhySlowPanel>[0]): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root?.render(<TraceWhySlowPanel {...props} />));
  return container;
}

/** Creates one complete renderer-only session fixture. */
function createSession(): TraceAnalysisSessionSnapshot {
  return {
    version: 1,
    sessionId: 'analysis_1',
    generation: 1,
    scope: { sourceKind: 'chrome-trace', engineRevision: 2, selectedSpanId: 'selected' },
    status: 'completed',
    steps: [],
    findings: [
      {
        id: 'observed',
        source: 'peer_comparison',
        kind: 'same_name_peer_slowdown',
        classification: 'observation',
        severity: 'high',
        confidence: 'high',
        summary: 'The selected span is 2.5× the retained peer median.',
        metrics: [{ label: 'slowdown', value: 2.5, unit: '×' }],
      },
      {
        id: 'hypothesis',
        source: 'local_graph',
        kind: 'incoming_dependency_wait',
        classification: 'hypothesis',
        severity: 'medium',
        confidence: 'medium',
        summary: 'Incoming dependency wait may explain part of the duration.',
      },
    ],
    actions: [
      {
        id: 'critical',
        commandId: 'tracevis.trace.getCriticalPath',
        args: { spanId: 'selected' },
        label: 'Inspect critical path',
      },
    ],
    limitations: ['The same-name peer comparison is a bounded partial sample.'],
    truncated: { steps: false, findings: false, actions: false, limitations: false },
  };
}
