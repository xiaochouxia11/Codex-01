import { ColorLegendWidget } from '../../../../widgets/widgets/color-legend-widget';
import { act, createRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitBoundsOrthographic } from 'traces.gl/infovis-layers';

import {
  applyDeckViewAnchorTransition,
  applyManagedMainViewConstraints,
  buildManagedDeckViews,
  buildManagedMainMinZoomX,
  buildManagedOverviewDisplayBounds,
  buildManagedOverviewViewState,
  DeckWithManagedViews,
} from './deck-with-managed-views';

import type { DeckWithManagedViewsRef } from './deck-with-managed-views';
import type { Bounds } from 'traces.gl/infovis-layers';
import type { CSSProperties, RefObject } from 'react';
import type { Root } from 'react-dom/client';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type MockWidgetProps = {
  /** Stable widget id used for lookup assertions. */
  id?: string;
  /** Deck widget placement slot used by the mocked widget. */
  placement?: string;
  /** Deck view id scoped to the mocked widget. */
  viewId?: string | null;
  /** Internal deck widget container override. */
  _container?: HTMLDivElement | string | null;
  /** Inline style overrides forwarded to the mocked widget. */
  style?: CSSProperties;
  /** Minimum widget zoom used by zoom-control mocks. */
  minZoom?: number;
  /** Maximum widget zoom used by zoom-control mocks. */
  maxZoom?: number;
  /** Scrollbar orientation requested by the managed deck wrapper. */
  orientation?: string;
  /** Scrollbar content bounds requested by the managed deck wrapper. */
  contentBounds?: Bounds;
  /** Accessible label for the scrollbar start step button. */
  startButtonAriaLabel?: string;
  /** Accessible label for the scrollbar end step button. */
  endButtonAriaLabel?: string;
  /** Accessible label for custom widget buttons. */
  label?: string;
  /** Custom widget icon data URL. */
  icon?: string;
  /** Callback invoked by custom reset-view widgets. */
  onReset?: () => void;
};

type RenderDeckWithManagedViewsArgs = {
  /** Fixed time-origin reference rendered above the ticks. */
  timeAxisReference?: string;
  /** Estimated legend width used only when initializing the managed view. */
  initialLegendViewWidth?: number;
  /** Horizontal bounds containing every rendered graph after comparison transforms. */
  horizontalBounds?: Bounds;
  /** Whether the fixed run-event strip is rendered below the timeline header. */
  isRunEventViewEnabled?: boolean;
  /** Whether the overview minimap is rendered. */
  isOverviewEnabled?: boolean;
  /** Whether the main timeline vertical scrollbar is requested by the app timeline view. */
  showMainVerticalScrollbar?: boolean;
  /** Whether traces.gl-owned default widgets should render. */
  showDefaultWidgets?: boolean;
  /** Optional bounds used when fitting the overview minimap. */
  overviewBounds?: Bounds;
  /** Trace drag interaction mode passed into synchronized deck views. */
  traceDragInteractionMode?: 'drag-to-zoom' | 'drag-to-pan';
  /** Whether to collect app-owned luma timestamp queries for Deck GPU timing stats. */
  enableDeckGpuTimeStats?: boolean;
  /** Whether Deck should continuously redraw for active layer animations. */
  enableDeckAnimation?: boolean;
  /** Optional one-shot anchor correction applied to the managed main view. */
  viewAnchorTransition?: { key: string; deltaY: number } | null;
  /** Caller-provided widgets rendered alongside managed built-in widgets. */
  widgets?: Array<InstanceType<typeof mockState.MockWidget>>;
  /** Optional imperative ref used by tests that exercise managed view commands. */
  deckRef?: RefObject<DeckWithManagedViewsRef | null>;
};

const mockState = vi.hoisted(() => {
  const controllerInstances: Array<{
    panByCalls: Array<{
      delta: [number, number];
      options?: { transition?: boolean; transitionDurationMs?: number };
    }>;
    zoomXByCalls: Array<{
      delta: number;
      options?: { transition?: boolean; transitionDurationMs?: number };
    }>;
    fitToBoundsCalls: Array<{ bounds: Bounds; transition: boolean }>;
    fitEntireBoundsCalls: Array<{ bounds: Bounds; transition: boolean }>;
    width: number;
    height: number;
  }> = [];

  class HoistedMockWidget {
    props: MockWidgetProps;
    placement: string;
    viewId: string | null;

    constructor(props: MockWidgetProps = {}) {
      this.props = props;
      this.placement = props.placement ?? 'top-left';
      this.viewId = props.viewId ?? null;
    }
  }

  class HoistedMockToastWidget extends HoistedMockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'toast', placement: 'bottom-right', ...props });
    }
  }

  class HoistedMockTraceGraphController {
    panByCalls: Array<{
      delta: [number, number];
      options?: { transition?: boolean; transitionDurationMs?: number };
    }> = [];
    zoomXByCalls: Array<{
      delta: number;
      options?: { transition?: boolean; transitionDurationMs?: number };
    }> = [];
    fitToBoundsCalls: Array<{ bounds: Bounds; transition: boolean }> = [];
    fitEntireBoundsCalls: Array<{ bounds: Bounds; transition: boolean }> = [];
    width = 0;
    height = 0;

    constructor() {
      controllerInstances.push(this);
    }

    fitToBounds(bounds: Bounds, transition: boolean) {
      this.fitToBoundsCalls.push({ bounds, transition });
      return { target: [1, 2], zoomX: -1, zoomY: 1 };
    }

    fitEntireBounds(bounds: Bounds, transition: boolean) {
      this.fitEntireBoundsCalls.push({ bounds, transition });
      return { target: [3, 4], zoomX: -2, zoomY: 2 };
    }

    zoomToSpan() {
      return null;
    }

    centerOnSpan() {
      return null;
    }

    panTo() {
      return null;
    }

    panBy(
      delta: [number, number],
      options?: { transition?: boolean; transitionDurationMs?: number },
    ) {
      this.panByCalls.push({ delta, options });
      return { target: [0, 0], zoomX: 0, zoomY: 0 };
    }

    zoomXBy(delta: number, options?: { transition?: boolean; transitionDurationMs?: number }) {
      this.zoomXByCalls.push({ delta, options });
      return { target: [0, 0], zoomX: delta, zoomY: 0 };
    }
  }

  const deckMetrics = {
    gpuTime: 0,
    gpuTimePerFrame: 0,
  };
  const gpuTimeStat = {
    time: 0,
    samples: 0,
    addTime(timeMs: number) {
      this.time += timeMs;
      this.samples += 1;
    },
    getAverageTime() {
      return this.samples > 0 ? this.time / this.samples : 0;
    },
  };
  const deckStats = {
    get(name: string) {
      return name === 'GPU Time' ? gpuTimeStat : null;
    },
  };

  return {
    MockWidget: HoistedMockWidget,
    MockToastWidget: HoistedMockToastWidget,
    MockTraceGraphController: HoistedMockTraceGraphController,
    controllerInstances,
    deckMetrics,
    deckStats,
    gpuTimeStat,
    getBufferedTraceNavigationBounds: vi.fn(
      ({
        mainBounds,
        horizontalBounds,
      }: {
        mainBounds: Bounds;
        horizontalBounds: Bounds;
      }): Bounds => [
        [horizontalBounds[0][0] - 10, mainBounds[0][1] - 5],
        [horizontalBounds[1][0] + 10, mainBounds[1][1] + 5],
      ],
    ),
    lastDeckProps: null as Record<string, unknown> | null,
    rubberBandTargets: new WeakSet<readonly number[]>(),
    synchronizedViewArgs: [] as Record<string, unknown>[],
  };
});

vi.mock('@deck.gl/react', async () => {
  const ReactModule = await import('react');

  return {
    DeckGL: ReactModule.forwardRef(function MockDeckGL(props: Record<string, any>, ref) {
      ReactModule.useImperativeHandle(ref, () => ({
        deck: {
          isInitialized: true,
          metrics: mockState.deckMetrics,
          stats: mockState.deckStats,
          getViewports: () => [{ id: 'main', width: 960, height: 504 }],
        },
      }));
      ReactModule.useEffect(() => {
        props.onResize?.({ width: 960, height: 540 });
      }, []);
      mockState.lastDeckProps = props;
      return <div data-testid="mock-deck-gl" />;
    }),
  };
});

vi.mock('@deck.gl/widgets', () => ({
  _FpsWidget: class MockFpsWidget extends mockState.MockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'fps', placement: 'top-right', ...props });
    }
  },
  _StatsWidget: class MockStatsWidget extends mockState.MockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'deck-stats', placement: 'top-right', ...props });
    }
  },
  FullscreenWidget: class MockFullscreenWidget extends mockState.MockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'fullscreen', placement: 'top-left', ...props });
    }
  },
  ResetViewWidget: class MockResetViewWidget extends mockState.MockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'reset-view', placement: 'top-left', ...props });
    }
  },
  ScrollbarWidget: class MockScrollbarWidget extends mockState.MockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'scrollbar', placement: 'top-right', ...props });
    }
  },
  ZoomWidget: class MockZoomWidget extends mockState.MockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'zoom', placement: 'top-right', ...props });
    }
  },
  LightTheme: {
    '--button-text': '#111827',
    '--widget-margin': '8px',
  },
}));

vi.mock('traces.gl/infovis-layers', () => ({
  fitBoundsOrthographic: vi.fn(() => ({
    target: [0, 0],
    zoom: [0, 0],
  })),
}));

vi.mock('../../../layers', () => ({
  DeckTraceGraphController: mockState.MockTraceGraphController,
  buildTracevisViewLayout: (args: Record<string, unknown>) => {
    mockState.synchronizedViewArgs.push(args);
    return { type: 'mock-tracevis-layout' };
  },
  getBufferedTraceNavigationBounds: mockState.getBufferedTraceNavigationBounds,
  ToastWidget: mockState.MockToastWidget,
}));

vi.mock('../../../layers/views/trace-rubber-band-target', () => ({
  isTraceRubberBandTarget: (target: readonly number[] | undefined) =>
    target !== undefined && mockState.rubberBandTargets.has(target),
}));

vi.mock('../../../../infovis-layers/views/view-layout', () => ({
  buildViewsFromViewLayout: () => {
    return { views: [], rectsById: {} };
  },
}));

vi.mock('../../../../widgets/widgets/heap-memory-widget', () => ({
  HeapMemoryWidget: class MockHeapMemoryWidget extends mockState.MockWidget {
    constructor(props: MockWidgetProps = {}) {
      super({ id: 'heap-memory', placement: 'top-right', ...props });
    }
  },
}));

class ExternalWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'external-widget', placement: 'bottom-left', ...props });
  }
}

class HelpWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'tracevis-help', placement: 'top-left', ...props });
  }
}

class TraceCatalogWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'tracevis-trace-catalog', placement: 'bottom-left', ...props });
  }
}

class StudioSettingsWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'tracevis-studio-settings', placement: 'top-right', ...props });
  }
}

class TimeMeasureWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'time-measure', placement: 'top-right', ...props });
  }
}

class ThemeWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'tracevis-theme', placement: 'top-right', ...props });
  }
}

class HoverPopupWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'tracevis-hover-popup', placement: 'fill', ...props });
  }
}

class OverviewToggleWidget extends mockState.MockWidget {
  constructor(props: MockWidgetProps = {}) {
    super({ id: 'tracevis-overview-toggle', placement: 'top-right', ...props });
  }
}

/** Stable trace bounds shared by managed-view renders and rerenders in the test harness. */
const DEFAULT_MANAGED_TRACE_BOUNDS: Bounds = [
  [0, 0],
  [100, 100],
];

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderDeckWithManagedViews(args?: RenderDeckWithManagedViewsArgs) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const render = (nextArgs?: RenderDeckWithManagedViewsArgs) => {
    root?.render(
      <DeckWithManagedViews
        bounds={DEFAULT_MANAGED_TRACE_BOUNDS}
        horizontalBounds={
          nextArgs?.horizontalBounds ?? nextArgs?.overviewBounds ?? DEFAULT_MANAGED_TRACE_BOUNDS
        }
        overviewBounds={nextArgs?.overviewBounds}
        layers={[]}
        layerFilter={() => true}
        widgets={(nextArgs?.widgets ?? [new ExternalWidget()]) as any}
        onHover={() => null}
        onClick={() => null}
        initialLegendViewWidth={nextArgs?.initialLegendViewWidth}
        timeAxisReference={nextArgs?.timeAxisReference}
        isOverviewEnabled={nextArgs?.isOverviewEnabled ?? false}
        isRunEventViewEnabled={nextArgs?.isRunEventViewEnabled ?? false}
        showMainVerticalScrollbar={nextArgs?.showMainVerticalScrollbar ?? false}
        showDefaultWidgets={nextArgs?.showDefaultWidgets}
        traceDragInteractionMode={nextArgs?.traceDragInteractionMode}
        enableDeckGpuTimeStats={nextArgs?.enableDeckGpuTimeStats}
        enableDeckAnimation={nextArgs?.enableDeckAnimation}
        viewAnchorTransition={nextArgs?.viewAnchorTransition}
        ref={nextArgs?.deckRef}
      />,
    );
  };

  await act(async () => {
    flushSync(() => {
      render(args);
    });
  });

  return Object.assign(container, {
    rerender: async (nextArgs?: RenderDeckWithManagedViewsArgs) => {
      await act(async () => {
        flushSync(() => {
          render(nextArgs);
        });
      });
    },
  });
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  mockState.deckMetrics.gpuTime = 0;
  mockState.deckMetrics.gpuTimePerFrame = 0;
  mockState.gpuTimeStat.time = 0;
  mockState.gpuTimeStat.samples = 0;
  mockState.lastDeckProps = null;
  mockState.synchronizedViewArgs = [];
  mockState.controllerInstances.length = 0;
  mockState.getBufferedTraceNavigationBounds.mockClear();
  vi.mocked(fitBoundsOrthographic).mockReset();
  vi.mocked(fitBoundsOrthographic).mockImplementation(() => ({
    target: [0, 0],
    zoomX: 0,
    zoomY: 0,
  }));
});

describe('DeckWithManagedViews', () => {
  it('allows deeper horizontal time zoom without increasing vertical zoom', async () => {
    await renderDeckWithManagedViews();

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;

    expect(mainViewState).toMatchObject({
      maxZoomX: 12,
      maxZoomY: 6,
    });
  });

  it.each([
    { description: 'one-minute', maxX: 60_000, expectedMaxZoomX: 8 },
    { description: 'one-hour', maxX: 3_600_000, expectedMaxZoomX: 6 },
  ])(
    'applies a Float32-aware horizontal zoom ceiling for $description traces',
    async ({ maxX, expectedMaxZoomX }) => {
      await renderDeckWithManagedViews({
        horizontalBounds: [
          [0, 0],
          [maxX, 100],
        ],
      });

      const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
        ?.main;

      expect(mainViewState).toMatchObject({
        maxZoomX: expectedMaxZoomX,
        maxZoomY: 6,
      });
    },
  );

  it('updates the horizontal zoom ceiling when the rendered trace bounds change', async () => {
    const rendered = await renderDeckWithManagedViews();

    await rendered.rerender({
      horizontalBounds: [
        [0, 0],
        [3_600_000, 100],
      ],
    });

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;

    expect(mainViewState?.maxZoomX).toBe(6);
    expect(mainViewState?.zoomX).toBeLessThanOrEqual(6);
  });

  it('builds managed deck views from prepared layout inputs', () => {
    buildManagedDeckViews({
      deckDimensions: { width: 640, height: 480 },
      legendViewWidth: 220,
      isRunEventViewEnabled: true,
      isOverviewEnabled: true,
      traceDragInteractionMode: 'drag-to-pan',
    });

    expect(mockState.synchronizedViewArgs.at(-1)).toMatchObject({
      headerViewHeight: 36,
      legendViewWidth: 220,
      legendLabelAnchorX: 150,
      runEventViewHeight: 24,
      minimap: true,
      minimapViewHeight: 120,
      traceDragInteractionMode: 'drag-to-pan',
    });
  });

  it('forwards the same buffered bounds to synchronized main-view controllers', () => {
    const controllerMaxBounds: Bounds = [
      [-20, -10],
      [120, 110],
    ];

    buildManagedDeckViews({
      deckDimensions: { width: 640, height: 480 },
      legendViewWidth: 150,
      isRunEventViewEnabled: false,
      isOverviewEnabled: false,
      traceDragInteractionMode: 'drag-to-zoom',
      controllerMaxBounds,
    });

    expect(mockState.synchronizedViewArgs.at(-1)?.maxBounds).toBe(controllerMaxBounds);
  });

  it('builds capped overview view state from minimap bounds', () => {
    vi.mocked(fitBoundsOrthographic).mockReturnValueOnce({
      target: [0, 0],
      zoomX: -5,
      zoomY: 8,
    });
    const overviewBounds: Bounds = [
      [10, 20],
      [80, 40],
    ];

    const overviewViewState = buildManagedOverviewViewState({
      deckDimensions: { width: 960, height: 540 },
      bounds: [
        [0, 0],
        [100, 100],
      ],
      overviewBounds,
      isOverviewEnabled: true,
    });

    expect(fitBoundsOrthographic).toHaveBeenLastCalledWith(960, 120, overviewBounds, 'per-axis');
    expect(overviewViewState).toMatchObject({
      target: [0, 0],
      zoomX: -5,
      zoomY: 4,
    });
  });

  it('extends short overview bounds below the trace to fill the capped viewport', () => {
    expect(
      buildManagedOverviewDisplayBounds([
        [0, 3],
        [100, 4],
      ]),
    ).toEqual([
      [0, 3],
      [100, 10.5],
    ]);
    expect(
      buildManagedOverviewDisplayBounds([
        [0, 3],
        [100, 23],
      ]),
    ).toEqual([
      [0, 3],
      [100, 23],
    ]);
  });

  it('derives main X zoom floor without mutating view state objects', () => {
    const thirteenHoursMs = 13 * 60 * 60 * 1000;
    const mainMinZoomX = buildManagedMainMinZoomX({
      deckWidth: 960,
      legendViewWidth: 250,
      horizontalBounds: [
        [0, 0],
        [thirteenHoursMs, 100],
      ],
    });
    const viewState = {
      target: [0, 0] as [number, number],
      zoomX: -5,
      zoomY: 5,
      minZoomX: -12,
      maxZoomX: 6,
    };

    const horizontalBounds: Bounds = [
      [0, 0],
      [thirteenHoursMs, 100],
    ];
    const constrainedViewState = applyManagedMainViewConstraints(
      viewState,
      mainMinZoomX,
      horizontalBounds,
      710,
      horizontalBounds,
      0,
    );

    expect(mainMinZoomX).toBeCloseTo(Math.log2((960 - 250) / thirteenHoursMs));
    expect(constrainedViewState).not.toBe(viewState);
    expect(constrainedViewState.minZoomX).toBe(mainMinZoomX);
    expect(constrainedViewState.target?.[0]).toBe(710 / 2 / 2 ** -5);
    expect(viewState.minZoomX).toBe(-12);
    expect(
      applyManagedMainViewConstraints(
        constrainedViewState,
        mainMinZoomX,
        horizontalBounds,
        710,
        horizontalBounds,
        0,
      ),
    ).toBe(constrainedViewState);
  });

  it('clamps the main target to both horizontal data boundaries', () => {
    const bounds: Bounds = [
      [0, 0],
      [1_000, 100],
    ];
    const baseViewState = {
      target: [500, 0] as [number, number],
      zoomX: 0,
      zoomY: 5,
      minZoomX: -12,
      maxZoomX: 6,
    };

    const unchangedViewState = applyManagedMainViewConstraints(
      baseViewState,
      -12,
      bounds,
      100,
      bounds,
      0,
    );
    const leftConstrainedViewState = applyManagedMainViewConstraints(
      { ...baseViewState, target: [-200, 0] },
      -12,
      bounds,
      100,
      bounds,
      0,
    );
    const rightConstrainedViewState = applyManagedMainViewConstraints(
      { ...baseViewState, target: [1_200, 0] },
      -12,
      bounds,
      100,
      bounds,
      0,
    );

    expect(unchangedViewState).toBe(baseViewState);
    expect(leftConstrainedViewState.target?.[0]).toBe(50);
    expect(rightConstrainedViewState.target?.[0]).toBe(950);
  });

  it('clamps zoom before applying horizontal data boundaries', () => {
    const bounds: Bounds = [
      [0, 0],
      [100, 100],
    ];
    const viewState = {
      target: [0, 0] as [number, number],
      zoomX: 0,
      zoomY: 5,
      minZoomX: -12,
      maxZoomX: 6,
    };

    const constrainedViewState = applyManagedMainViewConstraints(
      viewState,
      3,
      bounds,
      800,
      bounds,
      0,
    );

    expect(constrainedViewState.zoomX).toBe(3);
    expect(constrainedViewState.target?.[0]).toBe(50);
  });

  it('clamps main-view zoom to the legacy-preserving horizontal ceiling', () => {
    const bounds: Bounds = [
      [0, 0],
      [3_600_000, 100],
    ];
    const viewState = {
      target: [1_800_000, 0] as [number, number],
      zoomX: 12,
      zoomY: 5,
      minZoomX: -12,
      maxZoomX: 12,
    };

    const constrainedViewState = applyManagedMainViewConstraints(
      viewState,
      -12,
      bounds,
      800,
      bounds,
      0,
      undefined,
      6,
    );

    expect(constrainedViewState.maxZoomX).toBe(6);
    expect(constrainedViewState.zoomX).toBe(6);
  });

  it('clamps to buffered controller bounds while preserving the main X zoom floor', () => {
    const bounds: Bounds = [
      [0, 0],
      [100, 100],
    ];
    const controllerMaxBounds: Bounds = [
      [-100, -50],
      [200, 150],
    ];
    const target: [number, number] = [-200, 1_200];
    const viewState = {
      target,
      zoomX: 0,
      zoomY: 0,
      minZoomX: -12,
      maxZoomX: 6,
    };

    const constrainedViewState = applyManagedMainViewConstraints(
      viewState,
      3,
      bounds,
      100,
      bounds,
      100,
      controllerMaxBounds,
    );

    expect(constrainedViewState.minZoomX).toBe(3);
    expect(constrainedViewState.zoomX).toBe(3);
    expect(constrainedViewState.target).toEqual([-93.75, 100, 0]);
  });

  it('preserves marked rubber-band targets while enforcing the main X zoom floor', () => {
    const bounds: Bounds = [
      [0, 0],
      [100, 100],
    ];
    const controllerMaxBounds: Bounds = [
      [-100, -50],
      [200, 150],
    ];
    const target: [number, number] = [-200, 1_200];
    mockState.rubberBandTargets.add(target);

    const constrainedViewState = applyManagedMainViewConstraints(
      {
        target,
        zoomX: 0,
        zoomY: 0,
        minZoomX: -12,
        maxZoomX: 6,
      },
      3,
      bounds,
      100,
      bounds,
      100,
      controllerMaxBounds,
    );

    expect(constrainedViewState.minZoomX).toBe(3);
    expect(constrainedViewState.zoomX).toBe(3);
    expect(constrainedViewState.target).toBe(target);
  });

  it('clamps vertical navigation using symmetric max-bounds semantics', () => {
    const bounds: Bounds = [
      [0, 0],
      [1_000, 1_000],
    ];
    const baseViewState = {
      target: [500, 500] as [number, number],
      zoomX: 0,
      zoomY: 0,
      minZoomX: -12,
      maxZoomX: 6,
    };

    const topConstrainedViewState = applyManagedMainViewConstraints(
      { ...baseViewState, target: [500, -200] },
      -12,
      bounds,
      100,
      bounds,
      200,
    );
    const bottomConstrainedViewState = applyManagedMainViewConstraints(
      { ...baseViewState, target: [500, 1_200] },
      -12,
      bounds,
      100,
      bounds,
      200,
    );

    expect(topConstrainedViewState.target?.[1]).toBe(100);
    expect(bottomConstrainedViewState.target?.[1]).toBe(900);
  });

  it('centers timelines shorter than the bounded viewport', () => {
    const bounds: Bounds = [
      [0, 0],
      [1_000, 20],
    ];
    const viewState = {
      target: [500, 0] as [number, number],
      zoomX: 0,
      zoomY: 0,
      minZoomX: -12,
      maxZoomX: 6,
    };

    const constrainedViewState = applyManagedMainViewConstraints(
      viewState,
      -12,
      bounds,
      100,
      bounds,
      200,
    );

    expect(constrainedViewState.target?.[1]).toBe(10);
  });

  it('always applies buffered max bounds to the main viewport', async () => {
    const horizontalBounds: Bounds = [
      [-20, 0],
      [220, 100],
    ];
    await renderDeckWithManagedViews({ horizontalBounds });

    expect(mockState.getBufferedTraceNavigationBounds).toHaveBeenLastCalledWith({
      mainBounds: [
        [0, 0],
        [100, 100],
      ],
      horizontalBounds,
      viewportWidth: 810,
      viewportHeight: 504,
    });
    expect(mockState.synchronizedViewArgs.at(-1)?.maxBounds).toEqual([
      [-30, -5],
      [230, 105],
    ]);
  });

  it('keeps the run-event strip compact without covering the first process row', async () => {
    await renderDeckWithManagedViews({ isRunEventViewEnabled: true });

    expect(mockState.synchronizedViewArgs.at(-1)).toMatchObject({
      headerViewHeight: 36,
      runEventViewHeight: 24,
    });
    expect(mockState.getBufferedTraceNavigationBounds).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewportHeight: 480 }),
    );
  });

  it('preserves comparison-expanded overview ranges in buffered navigation bounds', async () => {
    const horizontalBounds: Bounds = [
      [-500, 0],
      [1_500, 100],
    ];
    const overviewBounds: Bounds = [
      [0, 0],
      [1_000, 100],
    ];

    await renderDeckWithManagedViews({
      horizontalBounds,
      isOverviewEnabled: true,
      overviewBounds,
    });

    expect(mockState.getBufferedTraceNavigationBounds).toHaveBeenLastCalledWith({
      mainBounds: [
        [0, 0],
        [100, 100],
      ],
      horizontalBounds,
      viewportWidth: 810,
      viewportHeight: 384,
    });
    expect(mockState.synchronizedViewArgs.at(-1)?.maxBounds).toEqual([
      [-510, -5],
      [1_510, 105],
    ]);
  });

  it('keeps controller bounds stable while the main view state changes', async () => {
    await renderDeckWithManagedViews();
    const controllerMaxBounds = mockState.synchronizedViewArgs.at(-1)?.maxBounds;
    const boundsCallCount = mockState.getBufferedTraceNavigationBounds.mock.calls.length;

    await act(async () => {
      (
        mockState.lastDeckProps?.onViewStateChange as
          ((params: Record<string, unknown>) => void) | undefined
      )?.({
        viewId: 'main',
        viewState: {
          target: [25, 40],
          zoomX: 3,
          zoomY: 5,
          minZoomX: 3,
          maxZoomX: 6,
        },
      });
    });

    expect(mockState.getBufferedTraceNavigationBounds).toHaveBeenCalledTimes(boundsCallCount);
    expect(mockState.synchronizedViewArgs.at(-1)?.maxBounds).toBe(controllerMaxBounds);
  });

  it('clamps full-canvas interaction-capture updates to the main viewport bounds', async () => {
    const horizontalBounds: Bounds = [
      [-1_000, 0],
      [1_000, 100],
    ];
    await renderDeckWithManagedViews({ horizontalBounds });

    await act(async () => {
      (
        mockState.lastDeckProps?.onViewStateChange as
          ((params: Record<string, unknown>) => void) | undefined
      )?.({
        viewId: 'interaction-capture',
        viewState: {
          target: [-10_000, 10_000],
          zoomX: 0,
          zoomY: 5,
          minZoomX: -12,
          maxZoomX: 6,
        },
      });
    });

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.target).toEqual([-605, 97.125, 0]);
    expect(mainViewState?.minZoomX).toBeCloseTo(Math.log2(810 / 2_020));
  });

  it('preserves temporary interaction-capture overscroll and bounds the settled target', async () => {
    const horizontalBounds: Bounds = [
      [-1_000, 0],
      [1_000, 100],
    ];
    await renderDeckWithManagedViews({ horizontalBounds });

    const rubberBandTarget: [number, number] = [-10_000, 10_000];
    mockState.rubberBandTargets.add(rubberBandTarget);
    const onViewStateChange = mockState.lastDeckProps?.onViewStateChange as
      ((params: Record<string, unknown>) => void) | undefined;

    await act(async () => {
      onViewStateChange?.({
        viewId: 'interaction-capture',
        viewState: {
          target: rubberBandTarget,
          zoomX: 0,
          zoomY: 5,
          minZoomX: -12,
          maxZoomX: 6,
        },
        interactionState: { isDragging: true, isPanning: true },
      });
    });

    let mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.target).toBe(rubberBandTarget);

    await act(async () => {
      onViewStateChange?.({
        viewId: 'interaction-capture',
        viewState: {
          target: [-10_000, 10_000],
          zoomX: 0,
          zoomY: 5,
          minZoomX: -12,
          maxZoomX: 6,
        },
        interactionState: { isDragging: false, isPanning: false },
      });
    });

    mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)?.main;
    expect(mainViewState?.target).toEqual([-605, 97.125, 0]);
  });

  it('passes the animation redraw flag to DeckGL only when requested', async () => {
    const rendered = await renderDeckWithManagedViews({ enableDeckAnimation: false });

    expect(mockState.lastDeckProps?._animate).toBe(false);

    await rendered.rerender({ enableDeckAnimation: true });

    expect(mockState.lastDeckProps?._animate).toBe(true);
  });

  it('lets deck widgets participate in the surrounding stacking context', async () => {
    await renderDeckWithManagedViews();

    expect(mockState.lastDeckProps?.style).toMatchObject({ zIndex: 'auto' });
  });

  it('keeps the time reference aligned with the resized timeline without replacing layers', async () => {
    await renderDeckWithManagedViews({ timeAxisReference: 'Origin: 2026-09-08 23:06:36 UTC' });
    const reference = container?.querySelector<HTMLElement>('[aria-label="Time axis reference"]');
    const handle = container?.querySelector('[data-testid="trace-legend-resize-handle"]');
    expect(reference?.textContent).toContain('2026-09-08');
    expect(reference?.style.left).toBe('158px');
    const layers = mockState.lastDeckProps?.layers;
    await act(async () => {
      handle?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });
    expect(reference?.style.left).toBe('174px');
    expect(mockState.lastDeckProps?.layers).toBe(layers);
  });

  it('resizes the legend with an accessible keyboard separator', async () => {
    await renderDeckWithManagedViews();

    const resizeHandle = container?.querySelector<HTMLDivElement>(
      '[data-testid="trace-legend-resize-handle"]',
    );
    expect(resizeHandle).not.toBeNull();
    expect(resizeHandle?.getAttribute('role')).toBe('separator');
    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('150');
    const layersBeforeResize = mockState.lastDeckProps?.layers;

    await act(async () => {
      resizeHandle?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }),
      );
    });

    expect(mockState.synchronizedViewArgs.at(-1)).toMatchObject({
      legendViewWidth: 166,
    });
    expect(resizeHandle?.getAttribute('aria-valuenow')).toBe('166');
    expect(mockState.lastDeckProps?.layers).toBe(layersBeforeResize);
  });

  it('uses the estimated legend width before the initial deck render', async () => {
    await renderDeckWithManagedViews({ initialLegendViewWidth: 238 });

    expect(mockState.synchronizedViewArgs.at(-1)).toMatchObject({
      legendViewWidth: 238,
    });
    expect(
      container
        ?.querySelector('[data-testid="trace-legend-resize-handle"]')
        ?.getAttribute('aria-valuenow'),
    ).toBe('238');
  });

  it('uses loaded label measurements until the user resizes the legend', async () => {
    const view = await renderDeckWithManagedViews({ initialLegendViewWidth: 150 });
    await view.rerender({ initialLegendViewWidth: 280 });
    const handle = view.querySelector('[data-testid="trace-legend-resize-handle"]');
    expect(handle?.getAttribute('aria-valuenow')).toBe('280');
    await act(async () => {
      handle?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });
    await view.rerender({ initialLegendViewWidth: 350 });
    expect(handle?.getAttribute('aria-valuenow')).toBe('296');
  });

  it('extends the legend divider through the header and run-event strip', async () => {
    await renderDeckWithManagedViews({ isRunEventViewEnabled: true });

    const resizeHandle = container?.querySelector<HTMLDivElement>(
      '[data-testid="trace-legend-resize-handle"]',
    );

    expect(resizeHandle?.style.top).toBe('0px');
  });

  it('uses the theme focus color while hovering or dragging the legend divider', async () => {
    await renderDeckWithManagedViews();

    const resizeHandle = container?.querySelector<HTMLDivElement>(
      '[data-testid="trace-legend-resize-handle"]',
    );
    const divider = container?.querySelector<HTMLDivElement>(
      '[data-testid="trace-legend-divider-line"]',
    );
    expect(resizeHandle?.className).toContain('z-10');
    expect(divider?.style.zIndex).toBe('1');
    expect(divider?.parentElement).not.toBe(resizeHandle);
    expect(divider?.className).toContain('peer-hover:bg-ring');
    expect(divider?.className).toContain('peer-hover:w-[3px]');

    if (!resizeHandle) {
      throw new Error('Expected the legend resize handle');
    }
    resizeHandle.setPointerCapture = vi.fn();
    resizeHandle.hasPointerCapture = vi.fn(() => true);
    resizeHandle.releasePointerCapture = vi.fn();
    const pointerDown = new MouseEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX: 150,
    });
    Object.defineProperty(pointerDown, 'pointerId', { value: 1 });

    await act(async () => {
      resizeHandle.dispatchEvent(pointerDown);
    });

    expect(resizeHandle.getAttribute('data-dragging')).toBe('true');
    expect(divider?.className).toContain('bg-ring');
    expect(divider?.className).toContain('w-[3px]');
  });

  it('allows the legend edge to collapse past its default label anchor', async () => {
    await renderDeckWithManagedViews();

    const resizeHandle = container?.querySelector<HTMLDivElement>(
      '[data-testid="trace-legend-resize-handle"]',
    );
    expect(resizeHandle?.getAttribute('aria-valuemin')).toBe('0');

    await act(async () => {
      resizeHandle?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }));
    });

    expect(mockState.synchronizedViewArgs.at(-1)).toMatchObject({
      legendLabelAnchorX: 150,
      legendViewWidth: 0,
    });
    expect(
      container
        ?.querySelector('[data-testid="trace-legend-resize-handle"]')
        ?.getAttribute('aria-valuenow'),
    ).toBe('0');
  });

  it('keeps deck views stable across unrelated rerenders', async () => {
    const rendered = await renderDeckWithManagedViews({ enableDeckAnimation: false });
    const deckViews = mockState.lastDeckProps?.views;

    await rendered.rerender({ enableDeckAnimation: true });

    expect(mockState.lastDeckProps?.views).toBe(deckViews);
  });

  it('disables deck typed-array over-allocation for trace-sized attribute buffers', async () => {
    await renderDeckWithManagedViews();

    expect(mockState.lastDeckProps?._typedArrayManagerProps).toEqual({
      overAlloc: 1,
      poolSize: 0,
    });
  });

  it('passes updated trace interaction mode into synchronized deck views', async () => {
    const rendered = await renderDeckWithManagedViews({
      traceDragInteractionMode: 'drag-to-pan',
    });

    expect(mockState.synchronizedViewArgs.at(-1)?.traceDragInteractionMode).toBe('drag-to-pan');

    await rendered.rerender({ traceDragInteractionMode: 'drag-to-zoom' });

    expect(mockState.synchronizedViewArgs.at(-1)?.traceDragInteractionMode).toBe('drag-to-zoom');
  });

  it('fits the minimap and preserves its separator without default widgets', async () => {
    await renderDeckWithManagedViews({ isOverviewEnabled: true, showDefaultWidgets: false });

    expect(fitBoundsOrthographic).toHaveBeenLastCalledWith(
      960,
      120,
      [
        [0, 0],
        [100, 100],
      ],
      'per-axis',
    );
    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: Record<string, unknown>;
      placement?: string;
      onRenderHTML?: (rootElement: HTMLElement) => void;
    }>;
    const separatorWidget = widgets.find((widget) => widget.props.id === 'overview-separator');

    expect(separatorWidget?.placement).toBe('bottom-left');

    const separatorRoot = document.createElement('div');
    separatorWidget?.onRenderHTML?.(separatorRoot);

    const separator = separatorRoot.querySelector('hr');
    expect(separator).toBeTruthy();
    expect(separator?.getAttribute('aria-hidden')).toBe('true');
    expect(separatorRoot.style.bottom).toBe('0px');
    expect(separatorRoot.style.pointerEvents).toBe('none');
    expect(separator?.style.height).toBe('120px');
    expect(separator?.style.borderTop).toBe('1px solid rgba(148, 163, 184, 0.55)');
  });

  it('only adds the overview separator widget when the minimap is enabled', async () => {
    await renderDeckWithManagedViews({ isOverviewEnabled: false, showDefaultWidgets: true });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: Record<string, unknown>;
    }>;

    expect(widgets.some((widget) => widget.props.id === 'overview-separator')).toBe(false);
  });

  it('uses overview-specific bounds when fitting the minimap', async () => {
    const overviewBounds: Bounds = [
      [10, 20],
      [80, 40],
    ];

    await renderDeckWithManagedViews({ isOverviewEnabled: true, overviewBounds });

    expect(fitBoundsOrthographic).toHaveBeenLastCalledWith(960, 120, overviewBounds, 'per-axis');
  });

  it('caps the minimap Y zoom for tiny overview bounds', async () => {
    vi.mocked(fitBoundsOrthographic)
      .mockReturnValueOnce({
        target: [0, 0],
        zoomX: -5,
        zoomY: 8,
      })
      .mockReturnValueOnce({
        target: [0, 0],
        zoomX: -5,
        zoomY: 8,
      });

    await renderDeckWithManagedViews({
      isOverviewEnabled: true,
      overviewBounds: [
        [0, 0],
        [100, 1],
      ],
    });

    const overviewViewState = (
      mockState.lastDeckProps?.viewState as Record<string, any> | undefined
    )?.minimap;
    expect(fitBoundsOrthographic).toHaveBeenLastCalledWith(
      960,
      120,
      [
        [0, 0],
        [100, 7.5],
      ],
      'per-axis',
    );
    expect(overviewViewState?.zoomX).toBe(-5);
    expect(overviewViewState?.zoomY).toBe(4);
  });

  it('lowers the main X zoom floor enough to fit long overview bounds', async () => {
    const thirteenHoursMs = 13 * 60 * 60 * 1000;
    await renderDeckWithManagedViews({
      isOverviewEnabled: true,
      overviewBounds: [
        [0, 0],
        [thirteenHoursMs, 100],
      ],
    });
    await Promise.resolve();

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.minZoomX).toBeCloseTo(Math.log2((960 - 150) / thirteenHoursMs));
    expect(mainViewState?.minZoomX).toBeLessThan(-12);
  });

  it('lets imperative pan and x-zoom commands disable viewport transitions', async () => {
    const deckRef = createRef<DeckWithManagedViewsRef>();

    await renderDeckWithManagedViews({ deckRef });

    await act(async () => {
      deckRef.current?.panBy(10, 20, { transition: false });
      deckRef.current?.zoomXBy(1, { transition: false });
    });

    const controller = mockState.controllerInstances.at(-1);

    expect(controller?.panByCalls.at(-1)).toEqual({
      delta: [10, 20],
      options: { transition: false },
    });
    expect(controller?.zoomXByCalls.at(-1)).toEqual({
      delta: 1,
      options: { transition: false },
    });
  });

  it('keeps transitions enabled by default for imperative pan and x-zoom commands', async () => {
    const deckRef = createRef<DeckWithManagedViewsRef>();

    await renderDeckWithManagedViews({ deckRef });

    await act(async () => {
      deckRef.current?.panBy(30, 40);
      deckRef.current?.zoomXBy(-1);
    });

    const controller = mockState.controllerInstances.at(-1);

    expect(controller?.panByCalls.at(-1)).toEqual({
      delta: [30, 40],
      options: { transition: true },
    });
    expect(controller?.zoomXByCalls.at(-1)).toEqual({
      delta: -1,
      options: { transition: true },
    });
  });

  it('passes custom transition durations through imperative pan and x-zoom commands', async () => {
    const deckRef = createRef<DeckWithManagedViewsRef>();

    await renderDeckWithManagedViews({ deckRef });

    await act(async () => {
      deckRef.current?.panBy(50, 60, { transition: true, transitionDurationMs: 80 });
      deckRef.current?.zoomXBy(0.5, { transition: true, transitionDurationMs: 80 });
    });

    const controller = mockState.controllerInstances.at(-1);

    expect(controller?.panByCalls.at(-1)).toEqual({
      delta: [50, 60],
      options: { transition: true, transitionDurationMs: 80 },
    });
    expect(controller?.zoomXByCalls.at(-1)).toEqual({
      delta: 0.5,
      options: { transition: true, transitionDurationMs: 80 },
    });
  });

  it('keeps imperative main-view navigation within buffered controller bounds', async () => {
    const deckRef = createRef<DeckWithManagedViewsRef>();
    await renderDeckWithManagedViews({ deckRef });

    await act(async () => {
      deckRef.current?.panBy(50_000, 50_000, { transition: false });
    });

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.target?.[0]).toBeCloseTo(50);
    expect(mainViewState?.target?.[1]).toBe(50);
    expect(mainViewState?.minZoomX).toBeCloseTo(Math.log2(810 / 120));
  });

  it('maps minimap drag-pan state changes to inverted main view x-only panning', async () => {
    await renderDeckWithManagedViews({
      isOverviewEnabled: true,
      overviewBounds: [
        [-20_000, 0],
        [20_000, 100],
      ],
    });
    const onViewStateChange = mockState.lastDeckProps?.onViewStateChange as
      | ((params: {
          viewId: string;
          viewState: Record<string, unknown>;
          oldViewState?: Record<string, unknown>;
          interactionState?: Record<string, unknown>;
        }) => void)
      | undefined;

    await act(async () => {
      flushSync(() => {
        onViewStateChange?.({
          viewId: 'main',
          viewState: {
            target: [12, 34],
            zoomX: -5,
            zoomY: 5,
            minZoomX: -12,
            maxZoomX: 6,
          },
        });
      });
    });
    await act(async () => {
      flushSync(() => {
        onViewStateChange?.({
          viewId: 'minimap',
          oldViewState: {
            target: [50, 0],
          },
          viewState: {
            target: [45, 999],
            zoomX: 0,
            zoomY: 0,
          },
          interactionState: {
            isPanning: true,
          },
        });
      });
    });

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.target).toEqual([17, 34]);
    expect(mainViewState?.zoomX).toEqual(-5);
    expect(mainViewState?.zoomY).toEqual(5);
    expect(mainViewState?.transitionDuration).toBe(0);
  });

  it('clamps minimap drag navigation to buffered controller bounds', async () => {
    const horizontalBounds: Bounds = [
      [-1_000, 0],
      [1_000, 100],
    ];
    await renderDeckWithManagedViews({
      horizontalBounds,
      isOverviewEnabled: true,
      overviewBounds: horizontalBounds,
    });
    const onViewStateChange = mockState.lastDeckProps?.onViewStateChange as
      | ((params: {
          viewId: string;
          viewState: Record<string, unknown>;
          oldViewState?: Record<string, unknown>;
          interactionState?: Record<string, unknown>;
        }) => void)
      | undefined;

    await act(async () => {
      flushSync(() => {
        onViewStateChange?.({
          viewId: 'main',
          viewState: {
            target: [0, 34],
            zoomX: 0,
            zoomY: 5,
            minZoomX: -12,
            maxZoomX: 6,
          },
        });
      });
    });
    await act(async () => {
      flushSync(() => {
        onViewStateChange?.({
          viewId: 'minimap',
          oldViewState: { target: [0, 0] },
          viewState: { target: [2_000, 0], zoomX: 0, zoomY: 0 },
          interactionState: { isPanning: true },
        });
      });
    });

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.target?.[0]).toBe(-605);
    expect(mainViewState?.target?.[1]).toBe(34);
    expect(mainViewState?.transitionDuration).toBe(0);
  });

  it('preserves the main view top edge when hiding the minimap', async () => {
    const rendered = await renderDeckWithManagedViews({ isOverviewEnabled: true });

    await rendered.rerender({ isOverviewEnabled: false });

    const mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.target?.[1]).toBeCloseTo(1.6220592701230023);
    expect(mainViewState?.transitionDuration).toBe(0);
  });

  it('applies each view anchor transition once to the main view target y', async () => {
    const rendered = await renderDeckWithManagedViews({
      viewAnchorTransition: { key: 'enter-focused', deltaY: 20 },
    });

    let mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)
      ?.main;
    expect(mainViewState?.target?.[0]).toBeCloseTo(50);
    expect(mainViewState?.target?.slice(1)).toEqual([20, 0]);
    expect(mainViewState?.zoomX).toBeCloseTo(Math.log2((960 - 150) / 120));
    expect(mainViewState?.zoomY).toEqual(5.25);
    expect(mainViewState?.transitionDuration).toBe(0);

    await rendered.rerender({
      viewAnchorTransition: { key: 'enter-focused', deltaY: 20 },
    });
    mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)?.main;
    expect(mainViewState?.target?.[0]).toBeCloseTo(50);
    expect(mainViewState?.target?.slice(1)).toEqual([20, 0]);

    await rendered.rerender({
      viewAnchorTransition: { key: 'exit-focused', deltaY: -15 },
    });
    mainViewState = (mockState.lastDeckProps?.viewState as Record<string, any> | undefined)?.main;
    expect(mainViewState?.target?.[0]).toBeCloseTo(50);
    expect(mainViewState?.target?.slice(1)).toEqual([5, 0]);
  });

  it('preserves x target and zoom when applying a view anchor transition', () => {
    expect(
      applyDeckViewAnchorTransition(
        {
          target: [12, 34, 7],
          zoomX: -3,
          zoomY: 4,
          minZoomX: -12,
          maxZoomX: 6,
        },
        { key: 'anchor', deltaY: 9 },
      ),
    ).toMatchObject({
      target: [12, 43, 7],
      zoomX: -3,
      zoomY: 4,
      minZoomX: -12,
      maxZoomX: 6,
      transitionDuration: 0,
      transitionInterpolator: undefined,
    });
  });

  it('promotes the traces.gl help widget to the first widget passed to deck', async () => {
    await renderDeckWithManagedViews({
      widgets: [new ExternalWidget(), new HelpWidget()],
    });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as InstanceType<
      typeof mockState.MockWidget
    >[];

    expect(widgets[0]?.props.id).toBe('tracevis-help');
  });

  it('toggles the shared color legend and updates its bottom inset without recreating it', async () => {
    const legend = new ColorLegendWidget({
      payload: { id: 'test', title: 'Activity', sections: [] },
    });
    const overview = new OverviewToggleWidget();
    const args = {
      widgets: [legend, overview] as any,
      showDefaultWidgets: true,
      isOverviewEnabled: true,
    };
    const view = await renderDeckWithManagedViews(args);
    const getWidgets = () =>
      (mockState.lastDeckProps?.widgets ?? []) as Array<{ props: MockWidgetProps }>;
    const toggle = getWidgets().find(
      (widget) => widget.props.id === 'tracevis-legend-toggle',
    ) as unknown as {
      props: { onChange: (visible: boolean) => void };
    };
    const ids = getWidgets().map((widget) => widget.props.id);
    expect(ids.indexOf('tracevis-overview-toggle')).toBeGreaterThan(ids.indexOf('zoom'));
    expect(ids.indexOf('tracevis-legend-toggle')).toBeGreaterThan(
      ids.indexOf('tracevis-overview-toggle'),
    );
    expect(legend.props.style?.marginBottom).toBe(
      'calc(var(--tracevis-main-bottom-inset, 0px) + var(--widget-margin, 12px))',
    );
    expect(view.firstElementChild?.getAttribute('style')).toContain(
      '--tracevis-main-bottom-inset: 120px',
    );
    await act(async () => toggle.props.onChange(false));
    expect(getWidgets().some((widget) => widget.props.id === 'color-legend')).toBe(false);
    await act(async () => toggle.props.onChange(true));
    expect(getWidgets().some((widget) => widget.props.id === 'color-legend')).toBe(true);
    await view.rerender({ ...args, isOverviewEnabled: false });
    expect(view.firstElementChild?.getAttribute('style')).toContain(
      '--tracevis-main-bottom-inset: 0px',
    );
  });

  it('places fullscreen above the custom reset-view widgets in the top-right widget stack', async () => {
    await renderDeckWithManagedViews({ showDefaultWidgets: true });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      placement?: string;
      props: MockWidgetProps;
    }>;
    const topRightWidgets = widgets.filter(
      (widget) => widget.placement === 'top-right' && widget.props._container === 'root',
    );

    expect(topRightWidgets[0]?.props.id).toBe('fullscreen');
    expect(topRightWidgets[1]?.props.id).toBe('tracevis-reset-timeline-view');
    expect(topRightWidgets[2]?.props.id).toBe('tracevis-reset-bounds-view');
  });

  it('places measure-time directly below the top-right zoom controls', async () => {
    await renderDeckWithManagedViews({
      showDefaultWidgets: true,
      widgets: [
        new ExternalWidget(),
        new TimeMeasureWidget(),
        new ThemeWidget(),
        new StudioSettingsWidget(),
        new HelpWidget({ placement: 'top-right' }),
      ],
    });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      placement?: string;
      props: MockWidgetProps;
    }>;
    const topRightWidgetIds = widgets
      .filter((widget) => widget.placement === 'top-right')
      .map((widget) => widget.props.id);

    expect(topRightWidgetIds.slice(0, 8)).toEqual([
      'tracevis-help',
      'tracevis-studio-settings',
      'tracevis-theme',
      'fullscreen',
      'tracevis-reset-timeline-view',
      'tracevis-reset-bounds-view',
      'zoom',
      'time-measure',
    ]);
  });

  it('suppresses managed default widgets by default while preserving caller widgets and explicit scrollbar', async () => {
    await renderDeckWithManagedViews({
      isOverviewEnabled: true,
      showMainVerticalScrollbar: true,
      widgets: [new ExternalWidget()],
    });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: MockWidgetProps;
    }>;
    const widgetIds = widgets.map((widget) => widget.props.id);

    expect(widgetIds).toEqual([
      'tracevis-main-vertical-scrollbar',
      'external-widget',
      'overview-separator',
    ]);
    expect(widgetIds).not.toContain('fullscreen');
    expect(widgetIds).not.toContain('zoom');
    expect(widgetIds).not.toContain('tracevis-reset-timeline-view');
    expect(widgetIds).not.toContain('tracevis-reset-bounds-view');
    expect(widgetIds).not.toContain('heap-memory');
    expect(widgetIds).not.toContain('deck-stats');
  });

  it('renders and wires the custom reset-view widgets', async () => {
    await renderDeckWithManagedViews({ showDefaultWidgets: true });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: MockWidgetProps;
      onRenderHTML?: (rootElement: HTMLElement) => void;
    }>;
    const timelineWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-reset-timeline-view',
    );
    const boundsWidget = widgets.find((widget) => widget.props.id === 'tracevis-reset-bounds-view');
    const timelineRoot = document.createElement('div');
    const boundsRoot = document.createElement('div');

    timelineWidget?.onRenderHTML?.(timelineRoot);
    boundsWidget?.onRenderHTML?.(boundsRoot);

    const timelineButton = timelineRoot.querySelector('button');
    const boundsButton = boundsRoot.querySelector('button');
    expect(timelineButton?.getAttribute('aria-label')).toBe('Show full timeline');
    expect(boundsButton?.getAttribute('aria-label')).toBe('Show Entire Trace');

    await act(async () => {
      timelineButton?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      boundsButton?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    const controller = mockState.controllerInstances.at(-1);
    const expectedBounds: Bounds = [
      [0, 0],
      [100, 100],
    ];

    expect(controller?.width).toBe(960);
    expect(controller?.height).toBe(504);
    expect(controller?.fitToBoundsCalls.at(-1)).toEqual({
      bounds: expectedBounds,
      transition: true,
    });
    expect(controller?.fitEntireBoundsCalls.at(-1)).toEqual({
      bounds: expectedBounds,
      transition: true,
    });
  });

  it('keeps full-canvas and overview widgets out of interaction-capture', async () => {
    const traceCatalogWidget = new TraceCatalogWidget();
    traceCatalogWidget.viewId = 'main';
    const studioSettingsWidget = new StudioSettingsWidget();
    const hoverPopupWidget = new HoverPopupWidget();
    hoverPopupWidget.viewId = 'legend';
    const overviewToggleWidget = new OverviewToggleWidget();
    overviewToggleWidget.viewId = 'minimap';
    const contextMenuWidget = new ExternalWidget({ id: 'tracevis-context-menu' });
    const processRowWidget = new ExternalWidget({
      id: 'tracevis-process-row-actions',
      placement: 'fill',
      _container: 'root',
    });
    processRowWidget.viewId = 'legend';
    const laneFoldToolbarWidget = new ExternalWidget({
      id: 'tracevis-lane-fold-toolbar',
      placement: 'fill',
    });

    await renderDeckWithManagedViews({
      isOverviewEnabled: true,
      showDefaultWidgets: true,
      enableDeckGpuTimeStats: true,
      widgets: [
        new ExternalWidget(),
        new HelpWidget(),
        traceCatalogWidget,
        studioSettingsWidget,
        hoverPopupWidget,
        overviewToggleWidget,
        contextMenuWidget,
        processRowWidget,
        laneFoldToolbarWidget,
      ],
      showMainVerticalScrollbar: true,
    });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as InstanceType<
      typeof mockState.MockWidget
    >[];
    const renderedTraceCatalogWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-trace-catalog',
    );
    const overviewSeparatorWidget = widgets.find(
      (widget) => widget.props.id === 'overview-separator',
    );
    const renderedHoverPopupWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-hover-popup',
    );
    const renderedStudioSettingsWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-studio-settings',
    );
    const scrollbarWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-main-vertical-scrollbar',
    );
    const renderedOverviewToggleWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-overview-toggle',
    );
    const renderedContextMenuWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-context-menu',
    );
    const renderedLaneFoldToolbarWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-lane-fold-toolbar',
    );
    const zoomWidget = widgets.find((widget) => widget.props.id === 'zoom');
    const resetTimelineWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-reset-timeline-view',
    );
    const resetBoundsWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-reset-bounds-view',
    );
    const heapMemoryWidget = widgets.find((widget) => widget.props.id === 'heap-memory');
    const statsWidget = widgets.find((widget) => widget.props.id === 'deck-stats');

    expect(renderedTraceCatalogWidget?.placement).toBe('bottom-left');
    expect(renderedTraceCatalogWidget?.viewId).toBe('main');
    expect(renderedTraceCatalogWidget?.props._container).toBeNull();
    expect(renderedStudioSettingsWidget?.placement).toBe('top-right');
    expect(renderedStudioSettingsWidget?.props._container).toBe('root');
    expect(renderedHoverPopupWidget?.placement).toBe('fill');
    expect(renderedHoverPopupWidget?.viewId).toBe('legend');
    expect(renderedHoverPopupWidget?.props._container).toBeNull();
    expect(renderedOverviewToggleWidget?.placement).toBe('top-right');
    expect(renderedOverviewToggleWidget?.viewId).toBe('minimap');
    expect(renderedOverviewToggleWidget?.props._container).toBe('root');
    expect(renderedContextMenuWidget?.props._container).toBeNull();
    expect(processRowWidget.props._container).toBe('root');
    expect(processRowWidget.viewId).toBe('legend');
    expect(renderedLaneFoldToolbarWidget?.props._container).toBe('main');
    expect(overviewSeparatorWidget?.props._container).toBeNull();
    expect(scrollbarWidget?.props._container).toBe('main');
    expect(resetTimelineWidget?.placement).toBe('top-right');
    expect(resetTimelineWidget?.props._container).toBe('root');
    expect(resetBoundsWidget?.placement).toBe('top-right');
    expect(resetBoundsWidget?.props._container).toBe('root');
    expect(zoomWidget?.props.style).toMatchObject({ marginRight: '20px' });
    expect((zoomWidget?.props as Record<string, unknown> | undefined)?.zoomDelta).toBe(0.25);
    expect(resetTimelineWidget?.props.style).toMatchObject({ marginRight: '20px' });
    expect(resetBoundsWidget?.props.style).toMatchObject({ marginRight: '20px' });
    expect(heapMemoryWidget?.props.style).toMatchObject({ marginRight: '20px' });
    expect(statsWidget?.props.style).toMatchObject({
      marginRight: '20px',
      marginTop: '0px',
    });
    expect(widgets[0]?.props.id).toBe('tracevis-main-vertical-scrollbar');
    expect(widgets[1]?.props.id).toBe('tracevis-help');
  });

  it('adds a vertical scrollbar under the other main timeline widgets', async () => {
    await renderDeckWithManagedViews({
      showDefaultWidgets: true,
      showMainVerticalScrollbar: true,
    });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: MockWidgetProps;
      placement?: string;
      viewId?: string | null;
    }>;
    const scrollbarWidget = widgets.find(
      (widget) => widget.props.id === 'tracevis-main-vertical-scrollbar',
    );

    expect(widgets[0]?.props.id).toBe('tracevis-main-vertical-scrollbar');
    expect(scrollbarWidget?.placement).toBe('top-right');
    expect(scrollbarWidget?.viewId).toBe('main');
    expect(scrollbarWidget?.props).toMatchObject({
      viewId: 'main',
      orientation: 'vertical',
      contentBounds: [
        [0, 0],
        [100, 100],
      ],
      startButtonAriaLabel: 'Scroll timeline rows up',
      endButtonAriaLabel: 'Scroll timeline rows down',
      style: {
        '--range-step-button-size': '0px',
        '--widget-margin': '0px',
      },
      _container: 'main',
    });
  });

  it('does not add the main timeline scrollbar unless requested by the timeline view', async () => {
    await renderDeckWithManagedViews({ showDefaultWidgets: true });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: MockWidgetProps;
    }>;

    expect(widgets.some((widget) => widget.props.id === 'tracevis-main-vertical-scrollbar')).toBe(
      false,
    );
  });

  it('shows performance widgets with compact deck stats spacing when GPU timing is enabled', async () => {
    await renderDeckWithManagedViews({
      showDefaultWidgets: true,
      enableDeckGpuTimeStats: true,
    });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: MockWidgetProps;
      placement?: string;
    }>;
    const statsWidget = widgets.find((widget) => widget.props.id === 'deck-stats');

    expect(widgets.map((widget) => widget.props.id)).toContain('heap-memory');
    expect(statsWidget?.placement).toBe('top-right');
    expect(statsWidget?.props.style).toMatchObject({
      marginTop: '0px',
    });
  });

  it('hides performance widgets by default', async () => {
    await renderDeckWithManagedViews({ showDefaultWidgets: true });

    const widgets = (mockState.lastDeckProps?.widgets ?? []) as Array<{
      props: MockWidgetProps;
    }>;
    const widgetIds = widgets.map((widget) => widget.props.id);

    expect(widgetIds).not.toContain('heap-memory');
    expect(widgetIds).not.toContain('deck-stats');
  });

  it('updates performance widgets when GPU timing changes with stable caller widgets', async () => {
    const widgets = [new ExternalWidget()];
    const rendered = await renderDeckWithManagedViews({
      showDefaultWidgets: true,
      enableDeckGpuTimeStats: false,
      widgets,
    });
    const getWidgetIds = () =>
      ((mockState.lastDeckProps?.widgets ?? []) as Array<{ props: MockWidgetProps }>).map(
        (widget) => widget.props.id,
      );

    expect(getWidgetIds()).not.toContain('deck-stats');

    await rendered.rerender({
      showDefaultWidgets: true,
      enableDeckGpuTimeStats: true,
      widgets,
    });
    expect(getWidgetIds()).toEqual(expect.arrayContaining(['heap-memory', 'deck-stats']));

    await rendered.rerender({
      showDefaultWidgets: true,
      enableDeckGpuTimeStats: false,
      widgets,
    });
    expect(getWidgetIds()).not.toContain('heap-memory');
    expect(getWidgetIds()).not.toContain('deck-stats');
  });

  it('keeps luma device debug disabled by default', async () => {
    await renderDeckWithManagedViews();

    expect(mockState.lastDeckProps?.deviceProps).toMatchObject({
      debug: false,
    });
  });

  it('keeps luma device debug disabled and hooks app-owned GPU timing when requested', async () => {
    await renderDeckWithManagedViews({ enableDeckGpuTimeStats: true });

    expect(mockState.lastDeckProps?.deviceProps).toMatchObject({
      debug: false,
    });
    expect(mockState.lastDeckProps?.onBeforeRender).toEqual(expect.any(Function));
    expect(mockState.lastDeckProps?.onAfterRender).toEqual(expect.any(Function));
  });

  it('keeps deck device props and GPU timing render callbacks stable when toggling GPU timing', async () => {
    const rendered = await renderDeckWithManagedViews({ enableDeckGpuTimeStats: false });
    const deviceProps = mockState.lastDeckProps?.deviceProps;
    const onBeforeRender = mockState.lastDeckProps?.onBeforeRender;
    const onAfterRender = mockState.lastDeckProps?.onAfterRender;

    await rendered.rerender({ enableDeckGpuTimeStats: true });

    expect(mockState.lastDeckProps?.deviceProps).toBe(deviceProps);
    expect(mockState.lastDeckProps?.onBeforeRender).toBe(onBeforeRender);
    expect(mockState.lastDeckProps?.onAfterRender).toBe(onAfterRender);
  });

  it('submits luma timestamp queries and mirrors resolved GPU time into deck stats metrics', async () => {
    await renderDeckWithManagedViews({ enableDeckGpuTimeStats: true });
    const submit = vi.fn();
    const timingDevice = {
      features: new Set(['timestamp-query']),
      commandEncoder: {
        writeTimestamp: vi.fn(),
      },
      createQuerySet: vi.fn(() => ({
        readResults: vi.fn(async () => [0n, 4_000_000n]),
      })),
      submit,
    };
    const deckProps = mockState.lastDeckProps as {
      onBeforeRender?: (params: { device: typeof timingDevice; gl: unknown }) => void;
      onAfterRender?: (params: { device: typeof timingDevice; gl: unknown }) => void;
    };

    deckProps.onBeforeRender?.({ device: timingDevice, gl: {} });
    deckProps.onAfterRender?.({ device: timingDevice, gl: {} });
    await act(async () => {
      await Promise.resolve();
    });

    expect(submit).toHaveBeenCalledTimes(1);
    expect(mockState.gpuTimeStat.time).toBe(4);
    expect(mockState.deckMetrics.gpuTime).toBe(4);
    expect(mockState.deckMetrics.gpuTimePerFrame).toBe(4);
  });
});
