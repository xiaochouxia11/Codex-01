import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceLaneFoldToolbarWidget } from './trace-lane-fold-toolbar-widget';

import type { ProcessRef, ThreadRef, TracePreparedGraphScene } from '../../../trace';
import type { Viewport } from '@deck.gl/core';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('TraceLaneFoldToolbarWidget', () => {
  it('uses inherited theme variables for the toolbar and its interaction states', () => {
    const { root, widget } = renderWidget({
      visibleLaneCount: 1,
      totalLaneCount: 2,
      onAdjustment: vi.fn(),
    });
    const css = root.querySelector('style')!.textContent!;
    for (const variable of [
      '--button-background',
      '--button-stroke',
      '--button-text',
      '--button-icon-idle',
      '--button-icon-hover',
      '--button-shadow',
      '--menu-item-hover',
    ]) {
      expect(css).toContain(`var(${variable},`);
    }
    widget.onRemove();
  });

  it('renders dynamic lane counts and dispatches the three supported actions', () => {
    const onAdjustment = vi.fn();
    const { root, widget } = renderWidget({
      visibleLaneCount: 27,
      totalLaneCount: 30,
      onAdjustment,
    });

    expect(root.querySelector('.trace-lane-fold-count')?.textContent).toBe('27 of 30 lanes shown');
    expect(root.querySelector('[role="tooltip"]')?.textContent).toBe('Hide 10');
    expect(root.querySelectorAll('button')).toHaveLength(3);
    expect(
      [...root.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Hide 10 lanes', 'Show 3 more lanes', 'Expand all lanes']);
    expect(root.querySelectorAll('style')).toHaveLength(1);
    expect(root.querySelector('style')?.textContent).toContain(
      '.trace-lane-fold-tooltip-anchor:focus-within',
    );
    expect(root.querySelector('style')?.textContent).not.toContain(':has(');

    getButton(root, 'Show 3 more lanes').click();
    getButton(root, 'Hide 10 lanes').click();
    getButton(root, 'Expand all lanes').click();

    expect(onAdjustment.mock.calls.map(([, adjustment]) => adjustment)).toEqual([
      'show-more',
      'hide-more',
      'expand-all',
    ]);
    expect(onAdjustment.mock.calls[0]?.[0]).toMatchObject({
      graphIndex: 0,
      visibleLaneCount: 27,
      totalLaneCount: 30,
    });

    widget.onRemove();
  });

  it('disables reveal actions when all lanes are already visible', () => {
    const { root, widget } = renderWidget({
      visibleLaneCount: 30,
      totalLaneCount: 30,
      onAdjustment: vi.fn(),
    });

    expect(getButton(root, 'All lanes are already shown').disabled).toBe(true);
    expect(getButton(root, 'Expand all lanes').disabled).toBe(true);
    expect(getButton(root, 'Hide 10 lanes').disabled).toBe(false);

    widget.onRemove();
  });

  it('keeps X centered while projecting the row Y anchor on viewport changes', () => {
    const { root, widget } = renderWidget({
      visibleLaneCount: 7,
      totalLaneCount: 30,
      onAdjustment: vi.fn(),
    });
    const toolbar = root.querySelector('.trace-lane-fold-toolbar');
    if (!(toolbar instanceof HTMLDivElement)) {
      throw new Error('Missing lane-fold toolbar');
    }

    widget.onViewportChange({
      height: 100,
      project: (position: number[]) => [999, (position[1] ?? 0) + 2],
    } as unknown as Viewport);

    expect(toolbar.style.left).toBe('');
    expect(toolbar.style.transform).toBe('translate3d(-50%, 38px, 0)');
    expect(toolbar.style.visibility).toBe('visible');

    widget.onRemove();
  });

  it('hides row controls that would overlap vertically', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const widget = new TraceLaneFoldToolbarWidget({
      scenes: [
        createPreparedScene(7, 30, 65, 0),
        createPreparedScene(7, 30, 50, 1),
        createPreparedScene(7, 30, 40, 2),
      ],
      onAdjustment: vi.fn(),
    });
    widget.rootElement = root;
    widget.onRenderHTML(root);

    widget.onViewportChange({
      height: 100,
      project: (position: number[]) => position,
    } as unknown as Viewport);

    const toolbars = root.querySelectorAll<HTMLElement>('.trace-lane-fold-toolbar');
    expect([...toolbars].map((toolbar) => toolbar.style.visibility)).toEqual([
      'visible',
      'hidden',
      'visible',
    ]);

    widget.onRemove();
  });
});

/**
 * Renders one row toolbar into a detached deck widget root.
 */
function renderWidget(params: {
  /** Currently visible lane count. */
  readonly visibleLaneCount: number;
  /** Total assigned lane count. */
  readonly totalLaneCount: number;
  /** Captures supported toolbar adjustments. */
  readonly onAdjustment: ConstructorParameters<
    typeof TraceLaneFoldToolbarWidget
  >[0]['onAdjustment'];
}): { readonly root: HTMLDivElement; readonly widget: TraceLaneFoldToolbarWidget } {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const widget = new TraceLaneFoldToolbarWidget({
    scenes: [createPreparedScene(params.visibleLaneCount, params.totalLaneCount)],
    onAdjustment: params.onAdjustment,
  });
  widget.rootElement = root;
  widget.onRenderHTML(root);
  return { root, widget };
}

/**
 * Creates the minimal prepared scene surface consumed by the toolbar widget.
 */
function createPreparedScene(
  visibleLaneCount: number,
  totalLaneCount: number,
  toolbarY = 42,
  graphIndex = 0,
): TracePreparedGraphScene {
  const processRef = 1 as ProcessRef;
  const threadRef = 2 as ThreadRef;
  return {
    laneFoldToolbarRows: [
      {
        id: `${graphIndex}:${String(processRef)}:${String(threadRef)}`,
        graphIndex,
        processRef,
        threadRef,
        y: toolbarY,
        totalLaneCount,
        visibleLaneCount,
        deepestVisibleLaneIndex: visibleLaneCount - 1,
        hiddenSpanCount: totalLaneCount - visibleLaneCount,
      },
    ],
  } as unknown as TracePreparedGraphScene;
}

/**
 * Returns one required toolbar button by its accessible label.
 */
function getButton(root: HTMLElement, ariaLabel: string): HTMLButtonElement {
  const button = root.querySelector(`button[aria-label="${ariaLabel}"]`);
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Missing button: ${ariaLabel}`);
  }
  return button;
}
