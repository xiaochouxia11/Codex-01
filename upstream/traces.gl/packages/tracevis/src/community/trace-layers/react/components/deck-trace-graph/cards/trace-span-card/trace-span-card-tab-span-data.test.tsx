import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceSpanSpanDataTab } from './trace-span-card-tab-span-data';

import type { TraceSpanDataRow } from './trace-span-card-types';
import type { Root } from 'react-dom/client';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('TraceSpanSpanDataTab', () => {
  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    root = null;
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it('renders external_span_id rows with a hover copy button', () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    renderTraceSpanSpanDataTab(
      <TraceSpanSpanDataTab
        rows={[
          // Synthetic signed-64-bit identifier beyond Number.MAX_SAFE_INTEGER.
          createSpanDataRow('external_span_id', '1234567890123456789'),
          createSpanDataRow('name', 'trace-span'),
        ]}
      />,
    );

    const copyButton = container?.querySelector('button[aria-label="Copy external_span_id"]');
    expect(copyButton).toBeInstanceOf(HTMLButtonElement);
    expect(container?.textContent).toContain('1234567890123456789');
    const sortButton = container?.querySelector('button[aria-label="Sort by key"]');
    expect(sortButton?.className).toContain('appearance-none');
    expect(sortButton?.className).toContain('bg-transparent');
    expect(sortButton?.className).toContain('border-0');

    act(() => {
      copyButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(writeText).toHaveBeenCalledWith('1234567890123456789');
  });

  it('renders sticky sortable headers and identifies original source fields', () => {
    renderTraceSpanSpanDataTab(
      <TraceSpanSpanDataTab
        rows={[
          createSpanDataRow('name', 'trace-span', true),
          createSpanDataRow('internal_span_id', '42'),
        ]}
      />,
    );

    expect(container?.querySelector('th')?.className).toContain('sticky top-0');
    expect(container?.querySelector('button[aria-label="Sort by key"]')).toBeInstanceOf(
      HTMLButtonElement,
    );
    expect(container?.querySelector('button[aria-label="Sort by source presence"]')).toBeInstanceOf(
      HTMLButtonElement,
    );
    expect(container?.querySelector('button[aria-label="Sort by value"]')).toBeInstanceOf(
      HTMLButtonElement,
    );
    expect(
      container?.querySelector('[aria-label="Present in retained span payload"]'),
    ).not.toBeNull();
    expect(container?.querySelector('[aria-label="Derived span metadata"]')).not.toBeNull();
  });

  it('sorts span fields by key and reverses repeated header selections', () => {
    renderTraceSpanSpanDataTab(
      <TraceSpanSpanDataTab
        rows={[
          createSpanDataRow('name', 'zebra'),
          createSpanDataRow('internal_span_id', '42'),
          createSpanDataRow('component', 'alpha', true),
        ]}
      />,
    );
    const sortButton = container?.querySelector('button[aria-label="Sort by key"]');

    expect(getRenderedSpanDataKeys()).toEqual(['name', 'internal_span_id', 'component']);

    act(() => {
      sortButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(getRenderedSpanDataKeys()).toEqual(['component', 'internal_span_id', 'name']);

    act(() => {
      sortButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(getRenderedSpanDataKeys()).toEqual(['name', 'internal_span_id', 'component']);
  });

  it('sorts source-backed rows ahead of derived metadata', () => {
    renderTraceSpanSpanDataTab(
      <TraceSpanSpanDataTab
        rows={[
          createSpanDataRow('name', 'trace-span'),
          createSpanDataRow('external_span_id', '42', true),
          createSpanDataRow('component', 'scheduler', true),
        ]}
      />,
    );
    const sortButton = container?.querySelector('button[aria-label="Sort by source presence"]');

    act(() => {
      sortButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(getRenderedSpanDataKeys()).toEqual(['component', 'external_span_id', 'name']);
  });
});

/**
 * Create one compact Span Data row for isolated table rendering tests.
 */
function createSpanDataRow(
  key: string,
  value: string,
  isPresentInSourcePayload = false,
): TraceSpanDataRow {
  return { key, value, isPresentInSourcePayload };
}

/**
 * Read visible Span Data field names in their current rendered order.
 */
function getRenderedSpanDataKeys(): string[] {
  return Array.from(container?.querySelectorAll('tbody tr') ?? []).map(
    (row) => row.querySelector('td')?.textContent ?? '',
  );
}

/**
 * Render a Span Data tab into a detached happy-dom root.
 */
function renderTraceSpanSpanDataTab(element: React.ReactElement): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(element);
  });
}
