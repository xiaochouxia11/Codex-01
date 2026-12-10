import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceProcessCard } from './trace-process-card';

import type { TraceProcessInfo } from '../../../../trace';
import type { TraceProcessCardProps } from './trace-process-card';
import type { Root } from 'react-dom/client';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

describe('TraceProcessCard', () => {
  afterEach(() => {
    flushSync(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
  });

  it('shows supplied metadata without inferring headings or actions from its fields', () => {
    const processInfo = Object.freeze({
      applicationId: 'app-1',
      category: 'worker',
      location: 'zone-a',
      replicas: 3,
    });
    const onOpenNode = vi.fn();
    const rendered = renderProcessCard({ processInfo, onOpenNode });

    for (const [key, value] of Object.entries(processInfo)) {
      expect(rendered.textContent).toContain(key);
      expect(rendered.textContent).toContain(String(value));
    }
    expect(rendered.querySelector('button')).toBeNull();
    expect(rendered.textContent).not.toContain('NODE');
    expect(rendered.textContent).not.toContain('N/A');
    const heading = rendered.firstElementChild?.firstElementChild?.textContent?.trim();
    expect(heading).toContain('PROCESS 1');
    expect(heading?.endsWith('/')).toBe(false);
    expect(onOpenNode).not.toHaveBeenCalled();
    expect(Object.keys(processInfo)).toEqual(['applicationId', 'category', 'location', 'replicas']);
  });

  it('invokes the node-open callback only for an explicitly supplied node name', () => {
    const onOpenNode = vi.fn();
    const processInfo: TraceProcessInfo = Object.freeze({ category: 'worker' });
    const rendered = renderProcessCard({
      processInfo,
      nodeName: 'node-a',
      onOpenNode,
    });

    const button = rendered.querySelector('button');
    expect(button?.textContent).toBe('node-a');

    flushSync(() => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onOpenNode).toHaveBeenCalledWith('process-1', processInfo);
    expect(onOpenNode.mock.calls[0]![1]).toBe(processInfo);
  });

  it('renders caller-owned header metadata without requiring a node action', () => {
    const rendered = renderProcessCard({
      nodeName: 'node-b',
      headerMetadata: <span>Worker group blue</span>,
    });

    expect(rendered.textContent).toContain('node-b');
    expect(rendered.textContent).toContain('Worker group blue');
    expect(rendered.querySelector('button')).toBeNull();
  });
});

/** Renders one synthetic process card using only the explicitly supplied presentation props. */
function renderProcessCard(props: Partial<TraceProcessCardProps>): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(<TraceProcessCard processId="process-1" rankNum={1} {...props} />);
  });
  return container;
}
