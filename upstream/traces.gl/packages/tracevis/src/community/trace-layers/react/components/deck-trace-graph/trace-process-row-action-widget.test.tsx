import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  reserveTraceProcessRowActionLegendWidth,
  TraceProcessRowActionWidget,
} from './trace-process-row-action-widget';

import type { ProcessRef, TracePreparedGraphScene, TraceProcessRowAction } from '../../../trace';
import type { Viewport } from '@deck.gl/core';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('TraceProcessRowActionWidget', () => {
  it('applies an app-owned minimum to the estimated initial legend width', () => {
    expect(reserveTraceProcessRowActionLegendWidth(142, 231)).toBe(231);
    expect(reserveTraceProcessRowActionLegendWidth(260, 231)).toBe(260);
    expect(reserveTraceProcessRowActionLegendWidth(142)).toBe(142);
  });

  it('renders shared graph-scoped prepared actions without reading layouts or other scenes', () => {
    const primaryAction = createPreparedScene({
      processId: 'rank-a',
      processRef: 1 as ProcessRef,
      labelY: 12,
      graphName: 'primary',
    }).processRowActions[0]!;
    const secondaryAction = createPreparedScene({
      processId: 'rank-a',
      processRef: 1 as ProcessRef,
      labelY: 22,
      graphIndex: 1,
      graphName: 'secondary',
      isCollapsed: true,
    }).processRowActions[0]!;
    const preparedActions: readonly TraceProcessRowAction[] = Object.freeze([
      primaryAction,
      secondaryAction,
    ]);
    const firstScene = {
      processRowActions: preparedActions,
      get layout(): never {
        throw new Error('Process actions must not inspect prepared scene layouts');
      },
      get rows(): never {
        throw new Error('Process actions must not inspect prepared scene rows');
      },
    } as unknown as TracePreparedGraphScene;
    const secondScene = {
      get processRowActions(): never {
        throw new Error('Process actions must be consumed only from the first prepared scene');
      },
    } as unknown as TracePreparedGraphScene;
    const onToggleProcess = vi.fn();
    const root = document.createElement('div');
    document.body.appendChild(root);
    const widget = new TraceProcessRowActionWidget({
      scenes: [firstScene, secondScene],
      graphNames: ['primary', 'secondary'],
      onToggleProcess,
    });
    widget.rootElement = root;
    widget.onRenderHTML(root);

    expect(
      Array.from(root.querySelectorAll('.trace-process-row'), (row) =>
        row.getAttribute('data-trace-process-row'),
      ),
    ).toEqual(['0:1', '1:1']);
    expect(
      Array.from(root.querySelectorAll('.trace-process-row-label'), (label) => label.textContent),
    ).toEqual(['rank-a - primary', 'rank-a - secondary']);
    getButton(root, 'Collapse rank-a').click();
    getButton(root, 'Expand rank-a').click();
    expect(onToggleProcess.mock.calls[0]?.[0]).toBe(primaryAction);
    expect(onToggleProcess.mock.calls[1]?.[0]).toBe(secondaryAction);

    widget.onRemove();
  });

  it('projects prepared drop-target boundaries through the next process divider', () => {
    const scene = combinePreparedSceneRows([
      createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
        yHeight: 8,
      }),
      createPreparedScene({
        processId: 'rank-b',
        processRef: 2 as ProcessRef,
        labelY: 32,
      }),
    ]);
    const { root, widget } = renderWidget({
      scene,
      onToggleProcess: vi.fn(),
    });

    widget.onViewportChange({
      width: 180,
      height: 100,
      y: 0,
      project: (position: number[]) => [150, position[1] ?? 0],
    } as unknown as Viewport);
    const rows = root.querySelectorAll('.trace-process-row');

    expect(scene.processRowActions[0]?.bottomY).toBe(30);
    expect(scene.processRowActions[1]?.bottomY).toBe(50);
    expect((rows[0] as HTMLDivElement).style.height).toBe('20px');
    expect((rows[1] as HTMLDivElement).style.height).toBe('20px');

    widget.onRemove();
  });

  it('shows prepared graph-name suffixes only when graph-name labels are enabled', () => {
    const scene = createPreparedScene({
      processId: 'rank-a',
      processRef: 1 as ProcessRef,
      labelY: 12,
      graphName: 'comparison',
    });
    const visibleGraphName = renderWidget({
      scene,
      graphName: 'comparison',
      onToggleProcess: vi.fn(),
    });

    expect(visibleGraphName.root.querySelector('.trace-process-row-label')?.textContent).toBe(
      'rank-a - comparison',
    );
    visibleGraphName.widget.onRemove();

    const hiddenGraphName = renderWidget({
      scene,
      onToggleProcess: vi.fn(),
    });

    expect(hiddenGraphName.root.querySelector('.trace-process-row-label')?.textContent).toBe(
      'rank-a',
    );
    hiddenGraphName.widget.onRemove();
  });

  it('uses the legend resize focus color for insertion indicators', () => {
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
      }),
      onToggleProcess: vi.fn(),
    });

    expect(root.querySelector('style')?.textContent).toContain(
      'background: hsl(var(--ring, 221.2 83.2% 53.3%))',
    );

    widget.onRemove();
  });

  it('renders process visibility controls only when process data is provided', async () => {
    const onShowProcess = vi.fn();
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
      }),
      onToggleProcess: vi.fn(),
      processVisibility: {
        processes: [
          { processId: 'rank-a', name: 'Rank A' },
          { processId: 'rank-b', name: 'Rank B' },
        ],
        hiddenProcessIds: ['rank-b'],
        onShowProcess,
      },
    });

    const header = root.querySelector('[data-testid="trace-process-visibility-header"]');
    expect(header?.textContent).toContain('Process 1 / 2 shown');
    expect(header?.textContent).not.toContain('Unhide processes');
    expect(root.querySelector('.trace-process-visibility-indicator')).not.toBeNull();
    widget.onViewportChange({
      width: 180,
      height: 100,
      y: 36,
      project: (position: number[]) => [150, position[1] ?? 0],
    } as unknown as Viewport);
    expect((header as HTMLDivElement).style.width).toBe('180px');

    const menuAnchor = root.querySelector('.trace-process-visibility-menu-anchor');
    if (!(menuAnchor instanceof HTMLDivElement)) {
      throw new Error('Missing process visibility menu anchor');
    }
    menuAnchor.getBoundingClientRect = () =>
      ({ left: 200, right: 224, top: 36, bottom: 60, width: 24, height: 24 }) as DOMRect;
    getButton(root, 'Show hidden rows (1)').click();
    await vi.waitFor(() =>
      expect(document.body.querySelector('.trace-process-visibility-menu')?.textContent).toContain(
        'Unhide processes',
      ),
    );
    const menu = document.body.querySelector('.trace-process-visibility-menu');
    expect(root.querySelector('.trace-process-visibility-menu')).toBeNull();
    expect((menu as HTMLDivElement).style.left).toBe('100px');
    expect((menu as HTMLDivElement).style.top).toBe('64px');
    const styles = root.querySelector('style')?.textContent;
    const headerStyles = styles?.match(/\.trace-process-visibility-header \{([^}]+)\}/)?.[1];
    expect(headerStyles).toContain('background: transparent');
    expect(headerStyles).toContain('font-size: 11px');
    expect(headerStyles).toContain('color: color-mix(in srgb, var(--menu-text');
    expect(styles).toMatch(/\.trace-process-visibility-count \{[^}]*font-weight: 600;/);
    expect(styles).toContain('background: var(--ui-brand, hsl(var(--ring, 221.2 83.2% 53.3%)))');
    expect(styles).toMatch(/\.trace-process-row-actions \{[\s\S]*?background: transparent;/);
    expect(styles).toContain('background: var(--menu-item-hover, rgba(0, 0, 0, 0.08))');
    expect(styles).toContain('color: var(--button-icon-idle, rgba(97, 97, 102, 1))');
    expect(styles).toContain('position: fixed');
    expect(styles).toContain('z-index: 2147483647');
    expect(styles).toContain('background: var(--menu-background, #fff)');
    getButton(document.body, 'Show Rank B').click();
    expect(onShowProcess).toHaveBeenCalledWith('rank-b');

    widget.onRemove();
  });

  it('shows an empty hidden-process tray when every process is visible', async () => {
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
      }),
      onToggleProcess: vi.fn(),
      processVisibility: {
        processes: [{ processId: 'rank-a', name: 'Rank A' }],
        hiddenProcessIds: [],
        onShowProcess: vi.fn(),
      },
    });

    expect(root.querySelector('.trace-process-visibility-indicator')).toBeNull();
    getButton(root, 'Show hidden rows (0)').click();
    await vi.waitFor(() =>
      expect(
        document.body.querySelector('[data-testid="hidden-processes-empty-state"]')?.textContent,
      ).toBe('No hidden rows'),
    );

    widget.onRemove();
  });

  it('closes the process visibility menu when clicking outside it', async () => {
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
      }),
      onToggleProcess: vi.fn(),
      processVisibility: {
        processes: [{ processId: 'rank-a', name: 'Rank A' }],
        hiddenProcessIds: [],
        onShowProcess: vi.fn(),
      },
    });

    getButton(root, 'Show hidden rows (0)').click();
    await vi.waitFor(() =>
      expect(document.body.querySelector('.trace-process-visibility-menu')).not.toBeNull(),
    );

    document.body.click();
    await vi.waitFor(() =>
      expect(document.body.querySelector('.trace-process-visibility-menu')).toBeNull(),
    );

    widget.onRemove();
  });

  it('keeps the process visibility menu inside the browser viewport', async () => {
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
      }),
      onToggleProcess: vi.fn(),
      processVisibility: {
        processes: [{ processId: 'rank-a', name: 'Rank A' }],
        hiddenProcessIds: [],
        onShowProcess: vi.fn(),
      },
    });
    const menuAnchor = root.querySelector('.trace-process-visibility-menu-anchor');
    if (!(menuAnchor instanceof HTMLDivElement)) {
      throw new Error('Missing process visibility menu anchor');
    }
    menuAnchor.getBoundingClientRect = () =>
      ({
        left: window.innerWidth - 12,
        right: window.innerWidth + 12,
        top: window.innerHeight - 12,
        bottom: window.innerHeight + 12,
        width: 24,
        height: 24,
      }) as DOMRect;

    getButton(root, 'Show hidden rows (0)').click();
    await vi.waitFor(() => {
      const menu = document.body.querySelector('.trace-process-visibility-menu');
      expect((menu as HTMLDivElement).style.left).toBe(`${window.innerWidth - 224 - 8}px`);
      expect((menu as HTMLDivElement).style.top).toBe(`${window.innerHeight - 8}px`);
    });

    widget.onRemove();
  });

  it('renders expansion state and dispatches the selected process row', () => {
    const onToggleProcess = vi.fn();
    const onHideProcess = vi.fn();
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
      }),
      onToggleProcess,
      onHideProcess,
    });

    const collapseButton = getButton(root, 'Collapse rank-a');
    const hideButton = getButton(root, 'Hide rank-a');
    expect(Array.from(root.querySelectorAll('button'))).toEqual([collapseButton, hideButton]);
    expect(collapseButton.querySelector('svg')?.getAttribute('width')).toBe('12');
    expect(collapseButton.querySelector('svg')?.getAttribute('height')).toBe('12');
    expect(collapseButton.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(collapseButton.querySelector('path')?.getAttribute('d')).toBe('m6 9 6 6 6-6');
    expect(hideButton.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(hideButton.querySelector('svg')?.getAttribute('width')).toBe('12');
    expect(hideButton.querySelector('svg')?.getAttribute('height')).toBe('12');
    expect(hideButton.querySelectorAll('path')).toHaveLength(4);
    expect(hideButton.querySelectorAll('path')[3]?.getAttribute('d')).toBe('m2 2 20 20');
    const processLabel = root.querySelector('.trace-process-row-label');
    expect(processLabel?.textContent).toBe('rank-a');
    expect(processLabel?.classList).toContain('text-xs');
    expect(root.querySelector('.trace-process-row-drag-handle svg')).toBeNull();

    collapseButton.click();
    hideButton.click();

    expect(
      hideButton.closest('.deck-widget-tooltip-anchor')?.querySelector('[role="tooltip"]')
        ?.textContent,
    ).toBe('Hide');
    expect(
      hideButton.closest('.deck-widget-tooltip-anchor')?.getAttribute('data-tooltip-placement'),
    ).toBe('top');
    expect(
      collapseButton.closest('.deck-widget-tooltip-anchor')?.querySelector('[role="tooltip"]')
        ?.textContent,
    ).toBe('Collapse');
    const styles = root.querySelector('style')?.textContent;
    expect(styles).toContain('--trace-process-row-action-hover-background');
    expect(styles).toContain('z-index: 2');
    const actionStyles = styles?.match(/\.trace-process-row-actions \{([^}]+)\}/)?.[1];
    expect(actionStyles).toContain('opacity: 0');
    expect(actionStyles).toContain('pointer-events: none');
    expect(styles).toContain('.trace-process-row:has(.trace-process-row-drag-anchor:hover)');
    expect(styles).toMatch(/\.trace-process-visibility-header \{[^}]*background: transparent;/);
    expect(styles).toMatch(/\.trace-process-row-actions \{[\s\S]*?background: transparent;/);
    expect(styles).toContain('color: var(--button-icon-idle, rgba(97, 97, 102, 1))');
    expect(styles).toContain('color: var(--button-icon-hover, rgba(24, 24, 26, 1))');
    expect(onToggleProcess).toHaveBeenCalledWith(
      expect.objectContaining({ graphIndex: 0, processId: 'rank-a', processRef: 1 }),
    );
    expect(onHideProcess).toHaveBeenCalledWith(
      expect.objectContaining({ graphIndex: 0, processId: 'rank-a', processRef: 1 }),
    );

    widget.onRemove();
  });

  it('renders the right chevron for a collapsed process row', () => {
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
        isCollapsed: true,
      }),
      onToggleProcess: vi.fn(),
    });

    expect(root.querySelector('.trace-process-row-band')).toBeNull();
    const expandButton = getButton(root, 'Expand rank-a');
    expect(expandButton.querySelector('path')?.getAttribute('d')).toBe('m9 18 6-6-6-6');

    widget.onRemove();
  });

  it('fails clearly when a JavaScript caller omits the required toggle callback', () => {
    const widget = new TraceProcessRowActionWidget({
      scenes: [],
    } as unknown as ConstructorParameters<typeof TraceProcessRowActionWidget>[0]);

    expect(() =>
      widget.props.onToggleProcess({
        id: '0:1',
      } as Parameters<typeof widget.props.onToggleProcess>[0]),
    ).toThrow('TraceProcessRowActionWidget requires an onToggleProcess callback');
  });

  it('renders native drag handles for visible row reordering', () => {
    const onMoveProcess = vi.fn();
    const { root, widget } = renderWidget({
      scene: combinePreparedSceneRows([
        createPreparedScene({
          processId: 'rank-a',
          processRef: 1 as ProcessRef,
          labelY: 12,
        }),
        createPreparedScene({
          processId: 'rank-b',
          processRef: 2 as ProcessRef,
          labelY: 32,
        }),
      ]),
      onToggleProcess: vi.fn(),
      onMoveProcess,
    });

    const sourceHandle = getDragHandle(root, '0:1');
    const targetRow = getDragHandle(root, '0:2').closest('.trace-process-row');
    if (!(targetRow instanceof HTMLDivElement)) {
      throw new Error('Missing target process row');
    }

    expect(sourceHandle.hasAttribute('draggable')).toBe(true);
    expect(sourceHandle.textContent).toContain('rank-a');
    expect(sourceHandle.closest('.trace-process-row-drag-anchor')).not.toBeNull();
    expect(sourceHandle.closest('.deck-widget-tooltip-anchor')).toBeNull();
    expect(targetRow.dataset.traceProcessRow).toBe('0:2');
    expect(sourceHandle.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 15 15');
    const styles = root.querySelector('style')?.textContent;
    expect(styles).toContain('[data-trace-process-row-dragging="true"]');
    expect(styles).toContain('[data-drop-position="before"]');
    expect(styles).toContain('[data-drop-position="after"]');
    expect(styles).toContain('flex-shrink: 0');

    widget.onRemove();
  });

  it('continuously pans while a dragged row remains near the viewport bottom', () => {
    // Happy DOM omits this browser event property, which Preact uses to normalize event names.
    Object.defineProperty(HTMLElement.prototype, 'ondragstart', {
      configurable: true,
      value: null,
    });
    const animationFrames: FrameRequestCallback[] = [];
    const requestAnimationFrame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        animationFrames.push(callback);
        return animationFrames.length;
      });
    const cancelAnimationFrame = vi.spyOn(window, 'cancelAnimationFrame');
    const onPanBy = vi.fn();
    const { root, widget } = renderWidget({
      scene: combinePreparedSceneRows([
        createPreparedScene({
          processId: 'rank-a',
          processRef: 1 as ProcessRef,
          labelY: 12,
        }),
        createPreparedScene({
          processId: 'rank-b',
          processRef: 2 as ProcessRef,
          labelY: 32,
        }),
      ]),
      onToggleProcess: vi.fn(),
      onMoveProcess: vi.fn(),
      onPanBy,
    });
    Reflect.deleteProperty(HTMLElement.prototype, 'ondragstart');
    root.getBoundingClientRect = () =>
      ({ top: 100, bottom: 336, height: 236, left: 0, right: 180, width: 180 }) as DOMRect;
    widget.onViewportChange({
      width: 180,
      height: 200,
      y: 36,
      project: (position: number[]) => [150, position[1] ?? 0],
    } as unknown as Viewport);

    const sourceHandle = getDragHandle(root, '0:1');
    sourceHandle.dispatchEvent(new MouseEvent('dragstart', { bubbles: true, clientY: 120 }));
    expect(root.dataset.traceProcessRowDragging).toBe('true');
    root.dispatchEvent(new MouseEvent('dragover', { bubbles: true, clientY: 335 }));
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);

    animationFrames.shift()?.(100);
    animationFrames.shift()?.(116);

    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
    expect(onPanBy).toHaveBeenCalledTimes(1);
    expect(onPanBy.mock.calls[0]?.[0]).toBeGreaterThan(0);

    root.dispatchEvent(new MouseEvent('drop', { bubbles: true }));
    expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);

    widget.onRemove();
  });

  it('projects row anchors against the legend label anchor', () => {
    const { root, widget } = renderWidget({
      scene: createPreparedScene({
        processId: 'rank-a',
        processRef: 1 as ProcessRef,
        labelY: 12,
      }),
      onToggleProcess: vi.fn(),
    });
    const actions = root.querySelector('.trace-process-row');
    if (!(actions instanceof HTMLDivElement)) {
      throw new Error('Missing process-row actions');
    }

    widget.onViewportChange({
      height: 100,
      y: 36,
      zoomY: 5.25,
      project: (position: number[]) => [150, (position[1] ?? 0) + 3],
    } as unknown as Viewport);

    expect(widget.viewId).toBe('legend');
    expect(widget.props._container).toBe('root');
    expect(actions.style.transform).toBe('translate3d(0, 49px, 0)');
    expect(actions.style.width).toBe('150px');
    expect(root.style.getPropertyValue('--trace-process-band-width')).toBe('150px');
    expect(actions.style.clipPath).toBe('inset(-13px -100vw -67px 0)');
    expect(actions.style.height).toBe('20px');
    expect(actions.style.getPropertyValue('--trace-process-label-y')).toBe(
      'max(10px, calc(var(--trace-process-label-font-size, 12px) * 0.6))',
    );
    expect(actions.style.getPropertyValue('--trace-process-label-drag-left')).toBe('32px');
    expect(actions.style.getPropertyValue('--trace-process-label-leading-inset')).toBe('8px');
    expect(root.style.getPropertyValue('--trace-process-label-font-size')).toBe('11px');
    expect(actions.style.visibility).toBe('visible');
    expect(root.querySelector('[data-testid="trace-process-visibility-header"]')).toBeNull();

    const setProperty = vi.spyOn(actions.style, 'setProperty');
    widget.onViewportChange({
      height: 100,
      y: 36,
      zoomY: 5.25,
      project: (position: number[]) => [150, (position[1] ?? 0) + 3],
    } as unknown as Viewport);
    expect(setProperty).not.toHaveBeenCalled();

    widget.onRemove();
  });
});

/** Renders one process-row action widget into a detached root. */
function renderWidget(params: {
  /** Prepared scene rendered by the widget. */
  readonly scene: TracePreparedGraphScene;
  /** Captures process expansion toggles. */
  readonly onToggleProcess: ConstructorParameters<
    typeof TraceProcessRowActionWidget
  >[0]['onToggleProcess'];
  /** Captures process-row hide actions. */
  readonly onHideProcess?: ConstructorParameters<
    typeof TraceProcessRowActionWidget
  >[0]['onHideProcess'];
  /** Captures process-row move actions. */
  readonly onMoveProcess?: ConstructorParameters<
    typeof TraceProcessRowActionWidget
  >[0]['onMoveProcess'];
  /** Captures drag-driven vertical viewport panning. */
  readonly onPanBy?: ConstructorParameters<typeof TraceProcessRowActionWidget>[0]['onPanBy'];
  /** Optional process visibility state rendered in the legend header. */
  readonly processVisibility?: ConstructorParameters<
    typeof TraceProcessRowActionWidget
  >[0]['processVisibility'];
  /** Optional graph-name suffix aligned with the prepared scene. */
  readonly graphName?: string | undefined;
  /** Whether the fixed process-info node label occupies the legend anchor. */
  readonly hasNodeNameLabels?: boolean | undefined;
}): { readonly root: HTMLDivElement; readonly widget: TraceProcessRowActionWidget } {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const widget = new TraceProcessRowActionWidget({
    scenes: [params.scene],
    graphNames: params.graphName ? [params.graphName] : [],
    hasNodeNameLabels: params.hasNodeNameLabels,
    onToggleProcess: params.onToggleProcess,
    onHideProcess: params.onHideProcess,
    onMoveProcess: params.onMoveProcess,
    onPanBy: params.onPanBy,
    processVisibility: params.processVisibility,
  });
  widget.rootElement = root;
  widget.onRenderHTML(root);
  return { root, widget };
}

/** Creates the minimal prepared scene consumed by process-row actions. */
function createPreparedScene(params: {
  /** Stable source process id. */
  readonly processId: string;
  /** Canonical runtime process ref. */
  readonly processRef: ProcessRef;
  /** Process label anchor in trace coordinates. */
  readonly labelY: number;
  /** Index of the foreground graph that owns the prepared action. */
  readonly graphIndex?: number;
  /** Optional graph-name suffix already prepared with the process label. */
  readonly graphName?: string;
  /** Whether the process row is collapsed. */
  readonly isCollapsed?: boolean;
  /** Process content height before inter-process separation. */
  readonly yHeight?: number;
}): TracePreparedGraphScene {
  const processLayout = {
    processRef: params.processRef,
    yOffset: params.labelY - 2,
    yHeight: params.yHeight ?? 20,
    labelY: params.labelY,
    isCollapsed: params.isCollapsed ?? false,
    backgroundPolygonInfinite: new Float32Array(),
    threadLayouts: [],
  };
  const graphIndex = params.graphIndex ?? 0;
  const processRowAction: TraceProcessRowAction = {
    id: `${graphIndex}:${String(params.processRef)}`,
    graphIndex,
    processId: params.processId,
    processName: params.processId,
    processLabel: params.graphName ? `${params.processId} - ${params.graphName}` : params.processId,
    processRef: params.processRef,
    y: processLayout.labelY,
    topY: processLayout.yOffset,
    bottomY: processLayout.yOffset + processLayout.yHeight,
    isCollapsed: processLayout.isCollapsed,
  };
  return {
    layout: {
      processLayouts: [processLayout],
      processLayoutMapByRef: new Map([[params.processRef, processLayout]]),
    },
    rows: [
      {
        row: {
          processId: params.processId,
          processRef: params.processRef,
          name: params.processId,
          rankIndex: 0,
        },
      },
    ],
    processRowActions: [processRowAction],
  } as unknown as TracePreparedGraphScene;
}

/** Combines minimal one-row scenes into one multi-row prepared scene. */
function combinePreparedSceneRows(
  scenes: readonly TracePreparedGraphScene[],
): TracePreparedGraphScene {
  const processRowActions = scenes.map((scene, rowIndex) => {
    const action = scene.processRowActions[0]!;
    const nextAction = scenes[rowIndex + 1]?.processRowActions[0];
    return {
      ...action,
      graphIndex: 0,
      id: `0:${String(action.processRef)}`,
      bottomY: nextAction?.topY ?? action.bottomY,
    } satisfies TraceProcessRowAction;
  });

  return {
    ...scenes[0],
    layout: {
      ...scenes[0]!.layout,
      processLayouts: scenes.flatMap((scene) => scene.layout.processLayouts),
      processLayoutMapByRef: new Map(
        scenes.flatMap((scene) => [...scene.layout.processLayoutMapByRef]),
      ),
    },
    rows: scenes.flatMap((scene, rankIndex) =>
      scene.rows.map(({ row }) => ({ row: { ...row, rankIndex } })),
    ),
    processRowActions,
  } as unknown as TracePreparedGraphScene;
}

/** Returns one required action button by accessible label. */
function getButton(root: HTMLElement, label: string): HTMLButtonElement {
  const button = root.querySelector(`button[aria-label="${label}"]`);
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Missing button: ${label}`);
  }
  return button;
}

/** Returns the native drag handle rendered for one graph-scoped process row. */
function getDragHandle(root: HTMLElement, rowId: string): HTMLElement {
  const handle = root.querySelector(
    `[data-trace-process-row="${rowId}"] .trace-process-row-drag-handle`,
  );
  if (!(handle instanceof HTMLElement)) {
    throw new Error(`Missing drag handle: ${rowId}`);
  }
  return handle;
}
