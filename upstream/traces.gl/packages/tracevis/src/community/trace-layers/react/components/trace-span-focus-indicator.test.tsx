import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceSpanFocusIndicator } from './trace-span-focus-indicator';

import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
});

describe('TraceSpanFocusIndicator', () => {
  it('shows a passive hint for selection and an exit action while focused', () => {
    const onToggleFocus = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceSpanFocusIndicator selected focused={false} onToggleFocus={onToggleFocus} />,
      );
    });
    expect(container.querySelector('[data-testid="span-focus-hint"]')?.className).toContain(
      'top-12',
    );
    expect(container.querySelector('[data-testid="span-focus-hint"]')?.textContent).toContain(
      'focus on span',
    );

    flushSync(() => {
      root?.render(
        <TraceSpanFocusIndicator
          selected
          focused
          focusedSpanContent={<strong>task.execute</strong>}
          onToggleFocus={onToggleFocus}
        />,
      );
    });
    const exitButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Exit focused span mode"]',
    );
    expect(container.textContent).toContain('Focused on');
    expect(container.textContent).toContain('task.execute');

    flushSync(() => exitButton?.click());
    expect(onToggleFocus).toHaveBeenCalledOnce();
  });
});
