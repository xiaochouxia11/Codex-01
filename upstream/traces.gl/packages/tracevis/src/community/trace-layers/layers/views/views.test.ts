import { describe, expect, it } from 'vitest';

import { buildViewsFromViewLayout } from '../../../infovis-layers/views/view-layout';
import { buildTracevisViewLayout, getBufferedTraceNavigationBounds } from './views';

import type { TracevisViewLayoutOptions } from './views';
import type { OrthographicView } from '@deck.gl/core';

function buildTracevisViews(
  args: TracevisViewLayoutOptions & { width: number; height: number },
): OrthographicView[] {
  return buildViewsFromViewLayout({
    layout: buildTracevisViewLayout(args),
    width: args.width,
    height: args.height,
  }).views as OrthographicView[];
}

describe('buildTracevisViewLayout', () => {
  it.each([
    { minimap: false, expectedControllerIds: ['main'] },
    { minimap: true, expectedControllerIds: ['main', 'minimap'] },
  ])(
    'assigns bounded navigation to exactly one main controller with minimap=$minimap',
    ({ minimap, expectedControllerIds }) => {
      const maxBounds: [[number, number], [number, number]] = [
        [-10, -25],
        [110, 125],
      ];
      const views = buildTracevisViews({
        width: 1000,
        height: 600,
        minimap,
        maxBounds,
      });
      const interactionCaptureView = views.find((view) => view.props.id === 'interaction-capture');
      const mainController = views.find((view) => view.props.id === 'main')?.props.controller as
        Record<string, unknown> | undefined;
      const minimapController = views.find((view) => view.props.id === 'minimap')?.props
        .controller as Record<string, unknown> | undefined;
      const rowSeparatorsView = views.find((view) => view.props.id === 'row-separators');

      expect(views.filter((view) => view.props.controller).map((view) => view.props.id)).toEqual(
        expectedControllerIds,
      );
      expect(mainController?.maxBounds).toBe(maxBounds);
      expect(mainController?.inertia).toBe(900);
      expect(mainController?.maxBoundsRubberBand).toBe(true);
      expect(mainController).not.toHaveProperty('rubberBand');
      expect(mainController?.traceRubberBandBounds).toBeUndefined();
      expect(mainController?.traceRubberBandViewportInsets).toEqual({ left: 150, top: 36 });
      expect(interactionCaptureView?.props.controller).toBe(false);
      expect(interactionCaptureView?.props.viewState).toEqual({ id: 'main' });
      expect(minimapController?.maxBounds).toBeUndefined();
      expect(minimapController?.inertia).toBe(minimap ? true : undefined);
      expect(minimapController?.maxBoundsRubberBand).toBeUndefined();
      expect(minimapController?.traceRubberBandBounds).toBeUndefined();
      expect(rowSeparatorsView?.props.padding).toBeUndefined();
      expect(rowSeparatorsView?.props.viewState).toMatchObject({
        id: 'main',
        target: [0, NaN],
        zoomX: 0,
      });
    },
  );

  it('keeps the bounded main controller independent of the passive legend-covering viewport', () => {
    const maxBounds: [[number, number], [number, number]] = [
      [-10, -25],
      [110, 125],
    ];
    const views = buildTracevisViews({
      width: 960,
      height: 540,
      headerViewHeight: 36,
      legendViewWidth: 250,
      runEventViewHeight: 40,
      minimap: true,
      minimapViewHeight: 150,
      maxBounds,
    });
    const mainView = views.find((view) => view.props.id === 'main');
    const interactionCaptureView = views.find((view) => view.props.id === 'interaction-capture');
    const mainController = mainView?.props.controller as Record<string, unknown> | undefined;

    expect(views.filter((view) => view.props.controller).map((view) => view.props.id)).toEqual([
      'main',
      'minimap',
    ]);
    expect(mainView?.props.width).toBe(710);
    expect(mainView?.props.height).toBe(314);
    expect(interactionCaptureView?.props.width).toBe(960);
    expect(interactionCaptureView?.props.height).toBe(390);
    expect(interactionCaptureView?.props.padding).toEqual({ left: 250, top: 76 });
    expect(mainController?.maxBounds).toBe(maxBounds);
    expect(mainController?.inertia).toBe(900);
    expect(mainController?.maxBoundsRubberBand).toBe(true);
    expect(mainController?.traceRubberBandViewportInsets).toEqual({ left: 250, top: 76 });
    expect(interactionCaptureView?.props.controller).toBe(false);
    expect(interactionCaptureView?.props.viewState).toEqual({ id: 'main' });
  });

  it('preserves a single unconstrained main controller when navigation bounds are absent', () => {
    const views = buildTracevisViews({ width: 1000, height: 600 });
    const mainController = views.find((view) => view.props.id === 'main')?.props.controller as
      Record<string, unknown> | undefined;
    const interactionCaptureView = views.find((view) => view.props.id === 'interaction-capture');

    expect(views.filter((view) => view.props.controller).map((view) => view.props.id)).toEqual([
      'main',
    ]);
    expect(mainController).not.toHaveProperty('maxBounds');
    expect(mainController?.inertia).toBe(true);
    expect(mainController).not.toHaveProperty('maxBoundsRubberBand');
    expect(mainController).not.toHaveProperty('rubberBand');
    expect(mainController).not.toHaveProperty('traceRubberBandBounds');
    expect(mainController?.traceRubberBandViewportInsets).toEqual({ left: 150, top: 36 });
    expect(interactionCaptureView?.props.controller).toBe(false);
    expect(interactionCaptureView?.props.viewState).toEqual({ id: 'main' });
  });

  it('keeps the interaction capture view out of the minimap band when minimap is enabled', () => {
    const views = buildTracevisViews({
      width: 1000,
      height: 600,
      headerViewHeight: 36,
      legendViewWidth: 150,
      minimap: true,
      minimapViewHeight: 150,
      traceDragInteractionMode: 'drag-to-pan',
    });
    const interactionCaptureView = views.find((view) => view.props.id === 'interaction-capture');
    const legendBackgroundView = views.find((view) => view.props.id === 'legend-background');
    const mainController = views.find((view) => view.props.id === 'main')?.props.controller as
      Record<string, unknown> | undefined;
    const minimapView = views.find((view) => view.props.id === 'minimap');
    const minimapController = minimapView?.props.controller as Record<string, unknown> | undefined;

    expect(views.filter((view) => view.props.controller).map((view) => view.props.id)).toEqual([
      'main',
      'minimap',
    ]);
    expect(interactionCaptureView?.props.x).toBe(0);
    expect(interactionCaptureView?.props.y).toBe(0);
    expect(interactionCaptureView?.props.width).toBe(1000);
    expect(interactionCaptureView?.props.height).toBe(450);
    expect(interactionCaptureView?.props.padding).toEqual({ left: 150, top: 36 });
    expect(interactionCaptureView?.props.controller).toBe(false);
    expect(mainController?.traceDragInteractionMode).toBe('drag-to-pan');
    expect(mainController?.traceRubberBandViewportInsets).toEqual({ left: 150, top: 36 });
    expect(minimapController?.traceDragInteractionMode).toBe('drag-to-zoom');
    expect(minimapController?.scrollZoom).toBe(false);
    expect(minimapView?.props.x).toBe(0);
    expect(minimapView?.props.width).toBe(1000);
    expect(minimapView?.props.y).toBe(450);
    expect(minimapView?.props.height).toBe(150);
    expect(views.find((view) => view.props.id === 'header')?.props).toMatchObject({
      x: 150,
      y: 0,
      width: 850,
      height: 600,
    });
    expect(views.find((view) => view.props.id === 'header')?.props.padding).toEqual({
      top: 36,
      bottom: 'calc(100% - 36px)',
    });
    expect(legendBackgroundView?.props).toMatchObject({
      clear: false,
      x: 0,
      y: 36,
      width: 150,
      height: 414,
      viewState: {
        id: 'main',
        target: [0, NaN],
        zoomX: 12,
      },
    });
    expect(views.findIndex((view) => view.props.id === 'legend-background')).toBeLessThan(
      views.findIndex((view) => view.props.id === 'main'),
    );
    expect(views.find((view) => view.props.id === 'legend')?.props).toMatchObject({
      x: 0,
      y: 36,
      width: 150,
      height: 414,
    });
    expect(views.find((view) => view.props.id === 'legend')?.props.padding).toEqual({
      left: 0,
      right: '100%',
    });
  });

  it('reserves a fixed run-event strip between the header and main view', () => {
    const views = buildTracevisViews({
      width: 1000,
      height: 600,
      headerViewHeight: 36,
      legendViewWidth: 150,
      runEventViewHeight: 40,
      minimap: true,
      minimapViewHeight: 150,
    });
    const interactionCaptureView = views.find((view) => view.props.id === 'interaction-capture');
    const mainView = views.find((view) => view.props.id === 'main');
    const rowSeparatorsView = views.find((view) => view.props.id === 'row-separators');
    const runEventsView = views.find((view) => view.props.id === 'run-events');
    const runEventsLegendView = views.find((view) => view.props.id === 'run-events-legend');
    const legendBackgroundView = views.find((view) => view.props.id === 'legend-background');
    const legendView = views.find((view) => view.props.id === 'legend');
    const mainTopAxisView = views.find((view) => view.props.id === 'main-top-axis');

    expect(interactionCaptureView?.props.padding).toEqual({ left: 150, top: 76 });
    expect(mainView?.props.y).toBe(76);
    expect(mainView?.props.height).toBe(374);
    expect(rowSeparatorsView?.props).toMatchObject({
      clear: false,
      x: 0,
      y: 76,
      width: 1000,
      height: 374,
      controller: false,
      viewState: {
        id: 'main',
        target: [0, NaN],
        zoomX: 0,
      },
    });
    expect(runEventsView?.props.clear).toBe(false);
    expect(runEventsView?.props.x).toBe(150);
    expect(runEventsView?.props.width).toBe(850);
    expect(runEventsView?.props.y).toBe(36);
    expect(runEventsView?.props.height).toBe(40);
    expect(runEventsView?.props.viewState).toMatchObject({ id: 'main', target: [NaN, 0] });
    expect(runEventsLegendView?.props.x).toBe(0);
    expect(runEventsLegendView?.props.width).toBe(1000);
    expect(runEventsLegendView?.props.y).toBe(36);
    expect(runEventsLegendView?.props.height).toBe(40);
    expect(runEventsLegendView?.props.padding).toEqual({
      left: 150,
      right: 'calc(100% - 150px)',
    });
    expect(legendBackgroundView?.props).toMatchObject({
      clear: false,
      x: 0,
      y: 76,
      width: 150,
      height: 374,
    });
    expect(legendView?.props.y).toBe(76);
    expect(legendView?.props.width).toBe(150);
    expect(legendView?.props.height).toBe(374);
    expect(legendView?.props.padding).toEqual({
      left: 0,
      right: '100%',
    });
    expect(mainTopAxisView?.props).toMatchObject({
      clear: false,
      x: 0,
      y: 75,
      width: 1000,
      height: 2,
      controller: false,
      viewState: {
        id: 'main',
        target: [0, 0],
        zoomX: 0,
        zoomY: 0,
      },
    });
  });

  it('keeps the interaction capture view full-height when minimap is disabled', () => {
    const views = buildTracevisViews({
      width: 1000,
      height: 600,
      headerViewHeight: 36,
      legendViewWidth: 150,
      minimap: false,
      minimapViewHeight: 150,
    });
    const interactionCaptureView = views.find((view) => view.props.id === 'interaction-capture');

    expect(interactionCaptureView?.props.x).toBe(0);
    expect(interactionCaptureView?.props.y).toBe(0);
    expect(interactionCaptureView?.props.width).toBe(1000);
    expect(interactionCaptureView?.props.height).toBe(600);
    expect(interactionCaptureView?.props.padding).toEqual({ left: 150, top: 36 });
    expect(interactionCaptureView?.props.controller).toBe(false);
    expect(views.filter((view) => view.props.controller).map((view) => view.props.id)).toEqual([
      'main',
    ]);
    expect(views.find((view) => view.props.id === 'main')?.props).toMatchObject({
      x: 150,
      y: 36,
      width: 850,
      height: 564,
    });
    expect(views.find((view) => view.props.id === 'row-separators')?.props).toMatchObject({
      x: 0,
      y: 36,
      width: 1000,
      height: 564,
      viewState: {
        id: 'main',
        target: [0, NaN],
        zoomX: 0,
      },
    });
    expect(views.find((view) => view.props.id === 'header')?.props.padding).toEqual({
      top: 36,
      bottom: 'calc(100% - 36px)',
    });
    expect(views.find((view) => view.props.id === 'legend')?.props.padding).toEqual({
      left: 0,
      right: '100%',
    });
    expect(views.find((view) => view.props.id === 'main-top-axis')?.props).toMatchObject({
      x: 0,
      y: 35,
      width: 1000,
      height: 2,
      viewState: {
        id: 'main',
        target: [0, 0],
        zoomX: 0,
        zoomY: 0,
      },
    });
  });

  it('keeps nested labels anchored left when resizing the legend column', () => {
    const views = buildTracevisViews({
      width: 1000,
      height: 600,
      headerViewHeight: 36,
      legendViewWidth: 300,
      legendLabelAnchorX: 150,
      minimap: false,
    });

    expect(views.find((view) => view.props.id === 'legend-background')?.props.width).toBe(300);
    expect(views.find((view) => view.props.id === 'main')?.props).toMatchObject({
      x: 300,
      width: 700,
    });
    expect(views.find((view) => view.props.id === 'legend')?.props.padding).toEqual({
      left: 0,
      right: '100%',
    });
  });
});

describe('getBufferedTraceNavigationBounds', () => {
  it('preserves the horizontal fit margin and minimum vertical process clearance', () => {
    const bounds: [[number, number], [number, number]] = [
      [0, 0],
      [100, 100],
    ];

    const navigationBounds = getBufferedTraceNavigationBounds({
      mainBounds: bounds,
      horizontalBounds: bounds,
      viewportWidth: 810,
      viewportHeight: 504,
    });

    expect(navigationBounds[0][0]).toBeCloseTo((-100 / 660) * 75);
    expect(navigationBounds[0][1]).toBe(-1);
    expect(navigationBounds[1][0]).toBeCloseTo(100 + (100 / 660) * 75);
    expect(navigationBounds[1][1]).toBe(101);
  });

  it('uses overview horizontal bounds without changing main vertical bounds', () => {
    const navigationBounds = getBufferedTraceNavigationBounds({
      mainBounds: [
        [0, 0],
        [100, 100],
      ],
      horizontalBounds: [
        [0, 0],
        [1000, 100],
      ],
      viewportWidth: 810,
      viewportHeight: 354,
    });

    expect(navigationBounds[0][0]).toBeCloseTo((-1000 / 660) * 75);
    expect(navigationBounds[0][1]).toBe(-1);
    expect(navigationBounds[1][0]).toBeCloseTo(1000 + (1000 / 660) * 75);
    expect(navigationBounds[1][1]).toBe(101);
  });

  it('keeps vertical trace bounds stable across viewport heights', () => {
    const mainBounds: [[number, number], [number, number]] = [
      [0, 20],
      [100, 120],
    ];
    const shortViewportBounds = getBufferedTraceNavigationBounds({
      mainBounds,
      horizontalBounds: mainBounds,
      viewportWidth: 810,
      viewportHeight: 200,
    });
    const tallViewportBounds = getBufferedTraceNavigationBounds({
      mainBounds,
      horizontalBounds: mainBounds,
      viewportWidth: 810,
      viewportHeight: 2_000,
    });

    expect(shortViewportBounds).toEqual(tallViewportBounds);
    expect(tallViewportBounds[0][1]).toBe(19);
    expect(tallViewportBounds[1][1]).toBe(121);
  });

  it('retains minimum navigation buffers for zero-width traces and tall content', () => {
    expect(
      getBufferedTraceNavigationBounds({
        mainBounds: [
          [10, 0],
          [10, 1000],
        ],
        horizontalBounds: [
          [10, 0],
          [10, 1000],
        ],
        viewportWidth: 810,
        viewportHeight: 100,
      }),
    ).toEqual([
      [9, -1],
      [11, 1001],
    ]);
  });
});
