import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { buildTraceSpanInvestigationEvidence } from '../../trace';
import type { SpanRef, TraceGraph } from '../../trace';
import { TraceInspectorDiagnostics } from './trace-inspector-diagnostics';

vi.mock('../../trace', () => ({ buildTraceSpanInvestigationEvidence: vi.fn() }));

describe('TraceInspectorDiagnostics', () => {
  it('renders evidence and honest empty peer states, reusing evidence across unchanged renders', () => {
    const builder = vi.mocked(buildTraceSpanInvestigationEvidence);
    builder.mockReturnValue({
      signals: [
        {
          kind: 'no_clear_local_cause',
          severity: 'low',
          confidence: 'high',
          evidence: 'No dominant local wait.',
        },
      ],
      timing: { durationMs: 8.42 },
      incomingDependencies: [],
      peerComparison: { sampleCount: 0, evaluatedRowCount: 4096, truncated: true },
    } as unknown as NonNullable<ReturnType<typeof buildTraceSpanInvestigationEvidence>>);
    const traceGraph = {} as TraceGraph;
    const spanRef = {} as SpanRef;
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      flushSync(() =>
        root.render(<TraceInspectorDiagnostics traceGraph={traceGraph} spanRef={spanRef} />),
      );
      expect(container.textContent).toContain('8.42 ms');
      expect(container.textContent).toContain('No dominant local wait.');
      expect(container.textContent).toContain('Incomplete sample');
      expect(container.textContent).toContain('No other completed, visible spans');
      expect(container.textContent).toContain('No incoming dependencies.');
      flushSync(() =>
        root.render(<TraceInspectorDiagnostics traceGraph={traceGraph} spanRef={spanRef} />),
      );
      expect(builder).toHaveBeenCalledTimes(1);
      expect(builder).toHaveBeenCalledWith({
        traceGraph,
        spanRef,
        dependencyLimit: 8,
        includePeerComparison: true,
      });
    } finally {
      root.unmount();
      builder.mockReset();
    }
  });
});
