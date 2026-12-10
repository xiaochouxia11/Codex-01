import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_TRACE_STYLE, loadTrace } from '../../../../../trace';
import { TraceSpanCard } from './trace-span-card';

import type { TraceVisSettings } from '../../../../../trace';
import type { TraceSpanCommunicationDetails } from './trace-span-card-types';
import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  flushSync(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

describe('TraceSpanCard communication presentation', () => {
  it('does not infer communication presentation from ordinary event arguments', async () => {
    const rendered = await renderCommunicationCard();

    expect(rendered.textContent).not.toContain('Cross Rank');
    expect(rendered.textContent).not.toContain('COMM OP');
    expect(rendered.textContent).not.toContain('🌐');
  });

  it('renders explicit operation and topology labels without parsing their text', async () => {
    const rendered = await renderCommunicationCard({
      operation: 'copy (verbatim)',
      topology: 'direct',
    });

    expect(rendered.textContent).toContain('Cross Rank');
    expect(rendered.textContent).toContain('COMM OP');
    expect(rendered.textContent).toContain('copy (verbatim)');
    expect(rendered.textContent).toContain('direct');
  });

  it('preserves the communication summary for explicit zero and positive byte counts', async () => {
    const rendered = await renderCommunicationCard({
      operation: 'copy',
      recvBytes: 0,
      sendBytes: 2048,
    });

    expect(rendered.textContent).toContain('🌐');
    expect(rendered.textContent).toContain('copy');
    expect(rendered.textContent).toContain('0.00 B');
    expect(rendered.textContent).toContain('2.00 KB');
  });
});

/** Renders a single synthetic event with optional already-normalized communication details. */
async function renderCommunicationCard(
  details?: TraceSpanCommunicationDetails,
): Promise<HTMLDivElement> {
  const traceGraph = await loadTrace([
    {
      name: 'work',
      ph: 'X',
      pid: 1,
      tid: 1,
      ts: 0,
      dur: 1000,
      args: { 'transfer.label': 'copy', 'transfer.bytes': 4096 },
    },
  ]);
  const [spanRef] = traceGraph.iterateVisibleSpanRefsByProcess(traceGraph.getProcessRefs()[0]!);
  if (spanRef === undefined) {
    throw new Error('Expected one synthetic span.');
  }
  const getSpanCommunicationDetails = vi.fn(() => details);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceSpanCard
        spanRef={spanRef}
        traceGraph={traceGraph}
        traceLabels={DEFAULT_TRACE_STYLE.labels}
        traceStyle={DEFAULT_TRACE_STYLE}
        traceSettings={{} as TraceVisSettings}
        tabOptions={{ getSpanCommunicationDetails }}
        interactive
        selectedTab="cross-rank"
      />,
    );
  });
  expect(getSpanCommunicationDetails).toHaveBeenCalledTimes(1);
  expect(getSpanCommunicationDetails).toHaveBeenCalledWith({ spanRef, traceGraph });
  return container;
}
