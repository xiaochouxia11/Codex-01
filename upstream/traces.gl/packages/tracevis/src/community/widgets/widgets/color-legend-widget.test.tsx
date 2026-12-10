// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ColorLegendWidget } from './color-legend-widget';

import type { ColorLegendPayload } from './color-legend-widget';
import type { Deck } from '@deck.gl/core';

type MountedColorLegendWidget = {
  /** Mounted widget instance. */
  readonly widget: ColorLegendWidget;
  /** DOM root created through the deck.gl lifecycle. */
  readonly root: HTMLDivElement;
};

const mountedWidgets: MountedColorLegendWidget[] = [];

afterEach(() => {
  for (const { widget, root } of mountedWidgets.splice(0)) {
    act(() => widget.onRemove());
    root.remove();
  }
});

describe('ColorLegendWidget', () => {
  it('renders a rich JSON round trip with continuous, categorical, and palette sections', () => {
    const payload = JSON.parse(JSON.stringify(RICH_PAYLOAD)) as ColorLegendPayload;
    const { widget, root } = mountWidget({ payload, viewId: 'main' });

    expect(widget.id).toBe('color-legend');
    expect(widget.placement).toBe('bottom-right');
    expect(widget.viewId).toBe('main');
    expect(root.style.pointerEvents).toBe('none');
    expect(root.textContent).toContain('Latency');
    expect(root.textContent).toContain('P95 duration by operation');
    expect(root.textContent).toContain('Slow');
    expect(root.textContent).toContain('Fast');
    expect(root.textContent).toContain('Read');
    expect(root.textContent).toContain('Cached and local');
    expect(root.textContent).toContain('Hash-derived operations');
    expect(root.querySelectorAll('[data-testid="color-legend-gradient"]')).toHaveLength(1);
    expect(root.querySelectorAll('[data-testid="color-legend-swatch"]')).toHaveLength(5);
    expect(
      root.querySelector<HTMLElement>('[data-testid="color-legend-swatch"]')?.style.backgroundColor,
    ).toBe('rgba(33, 150, 243, 1)');
    expect(root.querySelector<HTMLElement>('[title="Fallback"]')?.style.backgroundColor).toBe(
      'rgba(128, 128, 128, 0.5019607843137255)',
    );
  });

  it('bounds categorical DOM while preserving exact overflow through expansion', () => {
    const payload: ColorLegendPayload = {
      id: 'many-categories',
      title: 'Components',
      sections: [
        {
          id: 'components',
          type: 'categorical',
          entries: Array.from({ length: 150 }, (_, index) => ({
            label: `Component ${index}`,
            color: [index, 64, 128, 255],
          })),
          totalCount: 1_000,
        },
      ],
    };
    const { root } = mountWidget({ payload });

    expect(root.querySelectorAll('[data-testid="color-legend-swatch"]')).toHaveLength(10);
    expect(root.textContent).toContain('+990 more');

    act(() =>
      root
        .querySelector<HTMLButtonElement>('button[aria-label="Show all color categories"]')
        ?.click(),
    );

    expect(root.querySelectorAll('[data-testid="color-legend-swatch"]')).toHaveLength(100);
    expect(root.textContent).toContain('Component 99');
    expect(root.textContent).toContain('+900 more');
    expect(root.textContent).not.toContain('Component 100');

    act(() =>
      root
        .querySelector<HTMLButtonElement>('button[aria-label="Collapse color categories"]')
        ?.click(),
    );
    expect(root.querySelectorAll('[data-testid="color-legend-swatch"]')).toHaveLength(10);
  });

  it('updates its payload, placement, view, and close action without replacing the widget', () => {
    const onClose = vi.fn();
    const { widget, root } = mountWidget({ payload: RICH_PAYLOAD, onClose });

    act(() =>
      root.querySelector<HTMLButtonElement>('button[aria-label="Close color legend"]')?.click(),
    );
    expect(onClose).toHaveBeenCalledOnce();

    act(() =>
      widget.setProps({
        placement: 'top-left',
        viewId: 'overview',
        payload: {
          id: 'status',
          title: 'Status',
          sections: [
            {
              id: 'status-values',
              type: 'categorical',
              entries: [{ label: 'Healthy', color: '#22c55e' }],
            },
          ],
        },
      }),
    );

    expect(widget.placement).toBe('top-left');
    expect(widget.viewId).toBe('overview');
    expect(root.textContent).toContain('Healthy');
    expect(root.textContent).not.toContain('Latency');
  });
});

const RICH_PAYLOAD: ColorLegendPayload = {
  id: 'latency',
  title: 'Latency',
  description: 'P95 duration by operation',
  sections: [
    {
      id: 'duration',
      type: 'continuous',
      title: 'Duration',
      stops: [
        { label: 'Fast', color: '#22c55e' },
        { label: 'Slow', color: '#ef4444' },
      ],
    },
    {
      id: 'operation',
      type: 'categorical',
      entries: [
        { label: 'Read', description: 'Cached and local', color: [33, 150, 243] },
        { label: 'Write', color: [156, 39, 176, 255] },
      ],
    },
    {
      id: 'fallback',
      type: 'palette',
      label: 'Hash-derived operations',
      colors: [
        { color: '#ffc107' },
        { color: [128, 128, 128, 128], label: 'Fallback' },
        { color: 'rebeccapurple' },
      ],
    },
  ],
};

/** Mounts one widget through the same lifecycle hooks deck.gl calls. */
function mountWidget(
  props: ConstructorParameters<typeof ColorLegendWidget>[0],
): MountedColorLegendWidget {
  const widget = new ColorLegendWidget(props);
  const root = widget._onAdd({ deck: {} as Deck, viewId: props.viewId ?? null });
  widget.rootElement = root;
  document.body.append(root);
  act(() => widget.updateHTML());
  mountedWidgets.push({ widget, root });
  return { widget, root };
}
