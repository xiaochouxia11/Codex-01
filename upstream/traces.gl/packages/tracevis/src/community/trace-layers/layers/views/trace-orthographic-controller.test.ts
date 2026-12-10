import { OrthographicViewport, TRANSITION_EVENTS } from '@deck.gl/core';
import { Timeline } from '@luma.gl/engine';
import { describe, expect, it, vi } from 'vitest';

import {
  getTraceDragInteractionMode,
  getTraceDragZoomScale,
  getTraceWheelPanDelta,
  isTraceRubberBandTarget,
  isTraceWheelPanEvent,
  TraceOrthographicController,
} from './trace-orthographic-controller';
import { getBufferedTraceNavigationBounds } from './views';

import type { ControllerProps, InteractionState, ViewStateChangeParameters } from '@deck.gl/core';
import type { MjolnirGestureEvent, MjolnirWheelEvent } from 'mjolnir.js';

describe('trace orthographic controller helpers', () => {
  it('reads both axes from a trackpad wheel event for pan', () => {
    const event = new WheelEvent('wheel', {
      deltaX: 12,
      deltaY: -8,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    });

    expect(getTraceWheelPanDelta(event)).toEqual([12, -8]);
  });

  it('normalizes line-based wheel deltas to viewport pixels', () => {
    const event = new WheelEvent('wheel', {
      deltaX: 2,
      deltaY: -3,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
    });

    expect(getTraceWheelPanDelta(event)).toEqual([80, -120]);
  });

  it('maps pressed upward swipes to temporal zoom-in', () => {
    expect(getTraceDragZoomScale(-180)).toBe(2);
  });

  it('maps pressed downward swipes to temporal zoom-out', () => {
    expect(getTraceDragZoomScale(180)).toBe(0.5);
  });

  it('treats unpressed wheel gestures as trace pans', () => {
    const event = new WheelEvent('wheel');
    Object.defineProperty(event, 'buttons', { value: 0 });

    expect(isTraceWheelPanEvent(event)).toBe(true);
  });

  it('does not treat pressed wheel gestures as trace pans', () => {
    const event = new WheelEvent('wheel');
    Object.defineProperty(event, 'buttons', { value: 1 });

    expect(isTraceWheelPanEvent(event)).toBe(false);
  });

  it('defaults invalid trace drag modes to drag-to-zoom', () => {
    expect(getTraceDragInteractionMode('invalid')).toBe('drag-to-zoom');
  });

  it('accepts drag-to-pan as a trace drag mode', () => {
    expect(getTraceDragInteractionMode('drag-to-pan')).toBe('drag-to-pan');
  });

  it('does not identify ordinary or absent targets as rubber-band gestures', () => {
    expect(isTraceRubberBandTarget(undefined)).toBe(false);
    expect(isTraceRubberBandTarget(null)).toBe(false);
    expect(isTraceRubberBandTarget([25, 50])).toBe(false);
  });
});

describe('TraceOrthographicController', () => {
  it.each([
    { label: 'main viewport', pos: [355, 157] as [number, number], accepted: true },
    { label: 'legend', pos: [-125, 157] as [number, number], accepted: true },
    { label: 'header', pos: [355, -38] as [number, number], accepted: true },
    { label: 'top-left corner', pos: [-250, -76] as [number, number], accepted: true },
    { label: 'right edge', pos: [710, 157] as [number, number], accepted: true },
    { label: 'bottom edge', pos: [355, 314] as [number, number], accepted: true },
    { label: 'outside the legend', pos: [-251, 157] as [number, number], accepted: false },
    { label: 'above the header', pos: [355, -77] as [number, number], accepted: false },
    { label: 'right of the main viewport', pos: [711, 157] as [number, number], accepted: false },
    { label: 'minimap or below', pos: [355, 315] as [number, number], accepted: false },
  ])('limits full-canvas gesture capture to the $label', ({ pos, accepted }) => {
    const { controller } = createTraceRubberBandTestController({
      id: 'main',
      x: 250,
      y: 76,
      width: 710,
      height: 314,
      maxBounds: [
        [0, 0],
        [200, 200],
      ],
      maxBoundsRubberBand: true,
      traceRubberBandViewportInsets: { left: 250, top: 76 },
    });
    const event = makeTracePanEvent('panstart');

    expect(controller.isPointInBounds(pos, event)).toBe(accepted);
    expect(event.stopPropagation).toHaveBeenCalledTimes(accepted ? 1 : 0);
    controller.finalize();
  });

  it('does not recapture a handled gesture from an adjacent controller', () => {
    const { controller } = createTraceRubberBandTestController({
      width: 710,
      height: 314,
      traceRubberBandViewportInsets: { left: 250, top: 76 },
    });
    const event = makeTracePanEvent('panstart');
    event.handled = true;

    expect(controller.isPointInBounds([-125, 157], event)).toBe(false);
    expect(event.stopPropagation).not.toHaveBeenCalled();
    controller.finalize();
  });

  it.each([
    {
      label: 'legend',
      start: { x: 125, y: 233 },
      end: { x: 1_125, y: 233 },
      expectedTarget: [44.375, 100],
    },
    {
      label: 'header',
      start: { x: 605, y: 38 },
      end: { x: 1_605, y: 38 },
      expectedTarget: [44.375, 100],
    },
    {
      label: 'top-left corner',
      start: { x: 0, y: 0 },
      end: { x: 1_000, y: 1_000 },
      expectedTarget: [44.375, 19.625],
    },
  ])(
    'pans the native-bounds main view from a gesture starting over the $label',
    ({ start, end, expectedTarget }) => {
      const { controller, timeline, viewStateChanges } = createTraceRubberBandTestController({
        id: 'main',
        x: 250,
        y: 76,
        width: 710,
        height: 314,
        maxBounds: [
          [0, 0],
          [200, 200],
        ],
        maxBoundsRubberBand: true,
        traceRubberBandViewportInsets: { left: 250, top: 76 },
        inertia: 450,
      });
      const startEvent = makeTracePanEvent('panstart', start);

      expect(controller.handleEvent(startEvent)).toBe(true);
      expect(startEvent.stopPropagation).toHaveBeenCalledOnce();
      expect(controller.handleEvent(makeTracePanEvent('panmove', end))).toBe(true);
      expect(controller.handleEvent(makeTracePanEvent('panend', end))).toBe(true);

      timeline.setTime(timeline.getTime() + 450);
      controller.updateTransition();

      const target = getTraceRubberBandTestViewportProps(controller).target;
      expect(target[0]).toBeCloseTo(expectedTarget[0]);
      expect(target[1]).toBeCloseTo(expectedTarget[1]);
      expect(viewStateChanges.every(({ viewId }) => viewId === 'main')).toBe(true);
      controller.finalize();
    },
  );

  it.each(['drag-to-zoom', 'drag-to-pan'] as const)(
    'preserves bounded Y zoom during %s without changing X-only zoom behavior',
    (traceDragInteractionMode) => {
      const controller = createTraceOrthographicController();
      const props = {
        ...getTraceOrthographicControllerProps(),
        maxBounds: [
          [0, 0],
          [100, 100],
        ] as [[number, number], [number, number]],
        target: [-1_000, 1_000] as [number, number],
        traceDragInteractionMode,
        zoomX: 3,
        zoomY: 0,
      };
      controller.setProps(props);

      const viewState = controller.controllerState.getViewportProps();

      expect(viewState.zoomAxis).toBe('X');
      expect(viewState.zoomX).toBe(3);
      expect(viewState.zoomY).toBe(0);
      expect(viewState.minZoomY).toBe(0);
      expect(viewState.target).toEqual([25, 50]);
      controller.finalize();
    },
  );

  it('preserves bounded Y zoom and centering after viewport resizing', () => {
    const controller = createTraceOrthographicController();
    const props = {
      ...getTraceOrthographicControllerProps(),
      maxBounds: [
        [0, 0],
        [100, 100],
      ] as [[number, number], [number, number]],
      target: [50, 50],
      zoomY: 0,
    };

    controller.setProps(props);
    expect(controller.controllerState.getViewportProps().zoomY).toBe(0);
    expect(controller.controllerState.getViewportProps().target?.[1]).toBe(50);

    controller.setProps({ ...props, height: 800 });
    controller.handleEvent({ type: 'noop' } as Parameters<typeof controller.handleEvent>[0]);

    expect(controller.controllerState.getViewportProps().zoomY).toBe(0);
    expect(controller.controllerState.getViewportProps().target?.[1]).toBe(50);

    controller.setProps({ ...props, height: 400 });
    controller.handleEvent({ type: 'noop' } as Parameters<typeof controller.handleEvent>[0]);

    expect(controller.controllerState.getViewportProps().zoomY).toBe(0);
    expect(controller.controllerState.getViewportProps().target?.[1]).toBe(50);
    controller.finalize();
  });

  it('preserves an existing stricter minimum Y zoom', () => {
    const controller = createTraceOrthographicController();
    controller.setProps({
      ...getTraceOrthographicControllerProps(),
      maxBounds: [
        [0, 0],
        [100, 100],
      ],
      minZoomY: 4,
      zoomY: 1,
    });

    const viewState = controller.controllerState.getViewportProps();

    expect(viewState.minZoomY).toBe(4);
    expect(viewState.zoomY).toBe(4);
    controller.finalize();
  });

  it.each([0, 5.25])('centers short traces without increasing Y zoom %s', (zoomY) => {
    const controller = createTraceOrthographicController();
    controller.setProps({
      ...getTraceOrthographicControllerProps(),
      maxBounds: [
        [0, 10],
        [100, 11],
      ],
      target: [50, 1_000],
      zoomY,
    });

    const viewState = controller.controllerState.getViewportProps();

    expect(viewState.minZoomY).toBe(0);
    expect(viewState.zoomY).toBe(zoomY);
    expect(viewState.target?.[1]).toBe(10.5);
    controller.finalize();
  });

  it('respects the configured maximum Y zoom when centering a short trace', () => {
    const controller = createTraceOrthographicController();
    controller.setProps({
      ...getTraceOrthographicControllerProps(),
      maxBounds: [
        [0, 10],
        [100, 11],
      ],
      maxZoomY: 2,
      target: [50, 1_000],
      zoomY: 4,
    });

    const viewState = controller.controllerState.getViewportProps();

    expect(viewState.maxZoomY).toBe(2);
    expect(viewState.zoomY).toBe(2);
    expect(viewState.target?.[1]).toBe(10.5);
    controller.finalize();
  });

  it('centers narrow traces when the maximum X zoom cannot fill the viewport', () => {
    const controller = createTraceOrthographicController();
    controller.setProps({
      ...getTraceOrthographicControllerProps(),
      maxBounds: [
        [10, 0],
        [11, 100],
      ],
      maxZoomX: 2,
      target: [1_000, 50],
      zoomX: 0,
    });

    const viewState = controller.controllerState.getViewportProps();

    expect(viewState.zoomX).toBe(2);
    expect(viewState.target?.[0]).toBe(10.5);
    controller.finalize();
  });

  it('ignores malformed bounds without producing invalid targets', () => {
    const controller = createTraceOrthographicController();
    controller.setProps({
      ...getTraceOrthographicControllerProps(),
      maxBounds: [
        [0, Number.NaN],
        [100, 100],
      ],
      target: [25, 40],
      zoomY: 1,
    });

    const viewState = controller.controllerState.getViewportProps();

    expect(viewState.maxBounds).toBeNull();
    expect(viewState.target).toEqual([25, 40]);
    expect(viewState.zoomY).toBe(1);
    controller.finalize();
  });

  it('preserves unconstrained vertical zoom when max bounds are disabled', () => {
    const controller = createTraceOrthographicController();
    controller.setProps({
      ...getTraceOrthographicControllerProps(),
      target: [25, 40],
      zoomY: 0,
    });

    const viewState = controller.controllerState.getViewportProps();

    expect(viewState.maxBounds).toBeNull();
    expect(viewState.minZoomY).toBe(0);
    expect(viewState.zoomY).toBe(0);
    expect(viewState.target).toEqual([25, 40]);
    controller.finalize();
  });

  it.each([undefined, false] as const)(
    'keeps existing navigation hard-clamped when maxBoundsRubberBand is %s',
    (maxBoundsRubberBand) => {
      const { controller } = createTraceRubberBandTestController({
        maxBounds: [
          [0, 0],
          [200, 200],
        ],
        maxBoundsRubberBand,
      });

      controller.handleEvent(makeTracePanEvent('panstart'));
      controller.handleEvent(makeTracePanEvent('panmove', { x: 1_000 }));

      const target = getTraceRubberBandTestViewportProps(controller).target;
      expect(target[0]).toBe(25);
      expect(isTraceRubberBandTarget(target)).toBe(false);
      controller.finalize();
    },
  );

  it.each([
    { x: 1_000, y: 200, axes: [0] },
    { x: -600, y: 200, axes: [0] },
    { x: 200, y: 1_000, axes: [1] },
    { x: 200, y: -600, axes: [1] },
    { x: 1_000, y: 1_000, axes: [0, 1] },
  ])('resists finite overscroll at trace boundaries %#', ({ x, y, axes }) => {
    const { controller } = createTraceRubberBandTestController({
      maxBounds: [
        [0, 0],
        [200, 200],
      ],
      maxBoundsRubberBand: true,
    });

    controller.handleEvent(makeTracePanEvent('panstart'));
    controller.handleEvent(makeTracePanEvent('panmove', { x, y }));

    const target = getTraceRubberBandTestViewportProps(controller).target;
    expect(isTraceRubberBandTarget(target)).toBe(true);
    for (const axis of axes) {
      const displacement = Math.abs(target[axis] - 100);
      expect(Number.isFinite(target[axis])).toBe(true);
      expect(displacement).toBeGreaterThan(75);
      expect(displacement).toBeLessThan(100);
    }
    controller.finalize();
  });

  it.each([
    {
      label: 'left',
      pointer: { x: 1_355, y: 157 },
      expectedTarget: [44.375, 100],
    },
    {
      label: 'right',
      pointer: { x: -645, y: 157 },
      expectedTarget: [155.625, 100],
    },
    {
      label: 'top',
      pointer: { x: 355, y: 1_157 },
      expectedTarget: [100, 19.625],
    },
    {
      label: 'bottom',
      pointer: { x: 355, y: -843 },
      expectedTarget: [100, 180.375],
    },
    {
      label: 'top-left',
      pointer: { x: 1_355, y: 1_157 },
      expectedTarget: [44.375, 19.625],
    },
  ])(
    'rebounds the native maxBounds main controller to its visible $label edge',
    ({ pointer, expectedTarget }) => {
      const { controller, timeline, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          id: 'main',
          width: 710,
          height: 314,
          maxBounds: [
            [0, 0],
            [200, 200],
          ],
          maxBoundsRubberBand: true,
          inertia: 450,
        });

      controller.handleEvent(makeTracePanEvent('panstart', { x: 355, y: 157 }));
      controller.handleEvent(makeTracePanEvent('panmove', pointer));

      const overshotTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(isTraceRubberBandTarget(overshotTarget)).toBe(true);

      controller.handleEvent(makeTracePanEvent('panend', pointer));
      expect(
        viewStateChanges.filter(({ viewState }) => viewState.transitionDuration === 300),
      ).toHaveLength(1);
      expect(interactionStates.some(({ inTransition }) => inTransition)).toBe(true);

      let previousDistances = expectedTarget.map((value, axis) =>
        Math.abs(overshotTarget[axis] - value),
      );
      for (const elapsed of [75, 75, 75, 225]) {
        timeline.setTime(timeline.getTime() + elapsed);
        controller.updateTransition();

        const target = getTraceRubberBandTestViewportProps(controller).target;
        const distances = expectedTarget.map((value, axis) => Math.abs(target[axis] - value));
        for (const [axis, distance] of distances.entries()) {
          expect(distance).toBeLessThanOrEqual(previousDistances[axis] + 1e-9);
        }
        previousDistances = distances;
      }

      const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(settledTarget[0]).toBeCloseTo(expectedTarget[0]);
      expect(settledTarget[1]).toBeCloseTo(expectedTarget[1]);
      expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
      expect(viewStateChanges.every(({ viewId }) => viewId === 'main')).toBe(true);
      expect(interactionStates.at(-1)).toMatchObject({
        inTransition: false,
        isPanning: false,
      });
      controller.finalize();
    },
  );

  it.each(
    [
      { fit: 'exact-fit', zoom: 2, maxZoom: 6 },
      { fit: 'oversized', zoom: 1, maxZoom: 1 },
    ].flatMap((viewport) =>
      [
        { direction: 'left', pointer: { x: 1_200, y: 200 }, axes: [0] },
        { direction: 'right', pointer: { x: -800, y: 200 }, axes: [0] },
        { direction: 'top', pointer: { x: 200, y: 1_200 }, axes: [1] },
        { direction: 'bottom', pointer: { x: 200, y: -800 }, axes: [1] },
        { direction: 'top-left', pointer: { x: 1_200, y: 1_200 }, axes: [0, 1] },
      ].map((gesture) => ({ ...viewport, ...gesture })),
    ),
  )(
    'rubber-bands an $fit main viewport toward $direction and springs back to center',
    ({ zoom, maxZoom, pointer, axes }) => {
      const { controller, timeline, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          id: 'main',
          width: 400,
          height: 400,
          target: [50, 50],
          zoomX: zoom,
          zoomY: zoom,
          maxZoomX: maxZoom,
          maxZoomY: maxZoom,
          maxBounds: [
            [0, 0],
            [100, 100],
          ],
          maxBoundsRubberBand: true,
          inertia: 450,
        });

      expect(controller.handleEvent(makeTracePanEvent('panstart'))).toBe(true);
      expect(controller.handleEvent(makeTracePanEvent('panmove', pointer))).toBe(true);

      const overshotTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(isTraceRubberBandTarget(overshotTarget)).toBe(true);
      for (const axis of axes) {
        const displacement = Math.abs(overshotTarget[axis] - 50);
        expect(displacement).toBeGreaterThan(0);
        expect(displacement).toBeLessThan(400 / 2 / 2 ** zoom);
      }

      expect(controller.handleEvent(makeTracePanEvent('panend', pointer))).toBe(true);
      expect(interactionStates.some(({ inTransition }) => inTransition)).toBe(true);

      let previousDistances = overshotTarget.map((value) => Math.abs(value - 50));
      for (const elapsed of [75, 75, 75, 225]) {
        timeline.setTime(timeline.getTime() + elapsed);
        controller.updateTransition();

        const target = getTraceRubberBandTestViewportProps(controller).target;
        for (const axis of axes) {
          const distance = Math.abs(target[axis] - 50);
          expect(distance).toBeLessThanOrEqual(previousDistances[axis] + 1e-9);
        }
        previousDistances = target.map((value) => Math.abs(value - 50));
      }

      const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(settledTarget[0]).toBeCloseTo(50);
      expect(settledTarget[1]).toBeCloseTo(50);
      expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
      expect(viewStateChanges.every(({ viewId }) => viewId === 'main')).toBe(true);
      expect(interactionStates.at(-1)).toMatchObject({
        inTransition: false,
        isPanning: false,
      });
      controller.finalize();
    },
  );

  it.each(
    [
      { label: 'ordinary trace bounds', width: 810, span: 1_000, maxZoomX: 6 },
      { label: 'large trace bounds', width: 710, span: 46_800_000, maxZoomX: 6 },
      { label: 'upstream narrow bounds', width: 1_024, span: 5, maxZoomX: 12 },
    ].flatMap((viewport) =>
      (['pointer', 'trackpad'] as const).map((gesture) => ({ ...viewport, gesture })),
    ),
  )(
    'rubber-bands epsilon-fit $label with a $gesture gesture',
    ({ width, span, maxZoomX, gesture }) => {
      const zoomX = Math.log2(width / span);
      const centerX = span / 2;
      const { controller, timeline, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          id: 'main',
          width,
          height: 400,
          target: [centerX, 500],
          zoomX,
          zoomY: 0,
          minZoomX: -24,
          maxZoomX,
          maxBounds: [
            [0, 0],
            [span, 1_000],
          ],
          maxBoundsRubberBand: true,
          traceDragInteractionMode: gesture === 'trackpad' ? 'drag-to-pan' : 'drag-to-zoom',
          inertia: 450,
        });

      expect(Math.abs(width / 2 ** zoomX - span)).toBeLessThanOrEqual(
        Math.max(1, span) * Number.EPSILON * 2,
      );

      if (gesture === 'trackpad') {
        expect(
          controller.handleEvent(makeTraceWheelEvent({ x: width / 2, y: 200, deltaX: 1_000 })),
        ).toBe(true);
      } else {
        expect(
          controller.handleEvent(makeTracePanEvent('panstart', { x: width / 2, y: 200 })),
        ).toBe(true);
        expect(
          controller.handleEvent(makeTracePanEvent('panmove', { x: width / 2 + 1_000, y: 200 })),
        ).toBe(true);
      }

      const overshotTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(isTraceRubberBandTarget(overshotTarget)).toBe(true);
      expect(Math.abs(overshotTarget[0] - centerX)).toBeGreaterThan(0);

      if (gesture === 'pointer') {
        expect(
          controller.handleEvent(makeTracePanEvent('panend', { x: width / 2 + 1_000, y: 200 })),
        ).toBe(true);
      }
      expect(interactionStates.some(({ inTransition }) => inTransition)).toBe(true);

      timeline.setTime(timeline.getTime() + 450);
      controller.updateTransition();

      const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(settledTarget[0]).toBeCloseTo(centerX);
      expect(settledTarget[1]).toBeCloseTo(500);
      expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
      expect(viewStateChanges.every(({ viewId }) => viewId === 'main')).toBe(true);
      controller.finalize();
    },
  );

  it.each(
    [
      {
        rounding: 'actual production-buffered',
        maxBounds: getBufferedTraceNavigationBounds({
          mainBounds: [
            [0, 0],
            [1_000, 100],
          ],
          horizontalBounds: [
            [0, 0],
            [1_000, 100],
          ],
          viewportWidth: 810,
          viewportHeight: 504,
        }),
      },
      {
        rounding: 'IEEE-inverted production-buffered',
        maxBounds: [
          [-113.63636363636364, -1],
          [1_113.6363636363637, 101],
        ] as [[number, number], [number, number]],
      },
    ].flatMap((viewport) =>
      (['pointer', 'trackpad'] as const).map((gesture) => ({ ...viewport, gesture })),
    ),
  )(
    'springs an $rounding fully zoomed-out fit back to center after a $gesture gesture',
    ({ maxBounds, rounding, gesture }) => {
      const viewportWidth = 810;
      const zoomX = Math.log2(viewportWidth / (maxBounds[1][0] - maxBounds[0][0]));
      const centerX = (maxBounds[0][0] + maxBounds[1][0]) / 2;
      const halfWidth = viewportWidth / 2 / 2 ** zoomX;
      const { controller, timeline, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          id: 'main',
          width: viewportWidth,
          height: 504,
          target: [centerX, 50],
          zoomX,
          zoomY: 5.25,
          minZoomX: zoomX,
          maxBounds,
          maxBoundsRubberBand: true,
          traceDragInteractionMode: gesture === 'trackpad' ? 'drag-to-pan' : 'drag-to-zoom',
          inertia: 900,
        });

      if (rounding === 'IEEE-inverted production-buffered') {
        expect(maxBounds[0][0] + halfWidth).toBeGreaterThan(maxBounds[1][0] - halfWidth);
      } else {
        expect(maxBounds[0][0] + halfWidth).toBeLessThan(maxBounds[1][0] - halfWidth);
      }

      if (gesture === 'trackpad') {
        expect(controller.handleEvent(makeTraceWheelEvent({ x: 405, y: 252, deltaX: 1_000 }))).toBe(
          true,
        );
      } else {
        expect(controller.handleEvent(makeTracePanEvent('panstart', { x: 405, y: 252 }))).toBe(
          true,
        );
        expect(controller.handleEvent(makeTracePanEvent('panmove', { x: 1_405, y: 252 }))).toBe(
          true,
        );
      }

      const overshotTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(isTraceRubberBandTarget(overshotTarget)).toBe(true);
      expect(Math.abs(overshotTarget[0] - centerX)).toBeGreaterThan(0);

      if (gesture === 'pointer') {
        expect(controller.handleEvent(makeTracePanEvent('panend', { x: 1_405, y: 252 }))).toBe(
          true,
        );
      }
      expect(interactionStates.some(({ inTransition }) => inTransition)).toBe(true);

      expect(
        viewStateChanges.filter(({ viewState }) => viewState.transitionDuration === 300),
      ).toHaveLength(1);

      timeline.setTime(timeline.getTime() + 300);
      controller.updateTransition();

      const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(settledTarget[0]).toBeCloseTo(centerX);
      expect(settledTarget[1]).toBeCloseTo(50);
      expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
      expect(viewStateChanges.every(({ viewId }) => viewId === 'main')).toBe(true);
      expect(interactionStates.at(-1)).toMatchObject({
        inTransition: false,
        isPanning: false,
      });
      controller.finalize();
    },
  );

  it.each([{ inertia: false }, { inertia: true }, { inertia: 450 }, { inertia: 900 }])(
    'springs an overscrolled trace back in 300 ms with inertia $inertia',
    ({ inertia }) => {
      const { controller, timeline, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          maxBounds: [
            [0, 0],
            [200, 200],
          ],
          maxBoundsRubberBand: true,
          inertia,
        });

      controller.handleEvent(makeTracePanEvent('panstart'));
      controller.handleEvent(makeTracePanEvent('panmove', { x: 1_000 }));
      expect(isTraceRubberBandTarget(getTraceRubberBandTestViewportProps(controller).target)).toBe(
        true,
      );

      controller.handleEvent(makeTracePanEvent('panend', { x: 1_000 }));
      expect(viewStateChanges.some(({ viewState }) => viewState.transitionDuration === 300)).toBe(
        true,
      );
      const reboundViewState = viewStateChanges.find(
        ({ viewState }) => viewState.transitionDuration === 300,
      )?.viewState;
      expect(reboundViewState?.transitionEasing?.(0.25)).toBeCloseTo(0.4375);
      expect(reboundViewState?.transitionEasing?.(0.75)).toBeCloseTo(0.9375);
      expect(reboundViewState?.transitionInterruption).toBe(TRANSITION_EVENTS.IGNORE);
      expect(interactionStates.some((state) => state.inTransition)).toBe(true);

      timeline.setTime(timeline.getTime() + 300);
      controller.updateTransition();

      const target = getTraceRubberBandTestViewportProps(controller).target;
      expect(target[0]).toBeCloseTo(25);
      expect(target[1]).toBeCloseTo(100);
      expect(isTraceRubberBandTarget(target)).toBe(false);
      expect(interactionStates.at(-1)).toMatchObject({
        inTransition: false,
        isPanning: false,
      });
      controller.finalize();
    },
  );

  it('finishes a main-view rebound when controlled state is republished during its transition', () => {
    const maxBounds: [[number, number], [number, number]] = [
      [0, 0],
      [200, 200],
    ];
    const { controller, timeline, interactionStates } = createTraceRubberBandTestController({
      maxBounds,
      maxBoundsRubberBand: true,
      inertia: 450,
    });

    controller.handleEvent(makeTracePanEvent('panstart'));
    controller.handleEvent(makeTracePanEvent('panmove', { x: 1_000 }));
    controller.handleEvent(makeTracePanEvent('panend', { x: 1_000 }));

    const synchronizedViewProps: TraceRubberBandTestProps = {
      ...getTraceOrthographicControllerProps(),
      target: [40, 100],
      zoomY: 3,
      maxBounds,
      maxBoundsRubberBand: true,
      inertia: 450,
      transitionDuration: 0,
    };
    controller.setProps(synchronizedViewProps);

    expect(interactionStates.at(-1)?.inTransition).toBe(true);

    timeline.setTime(timeline.getTime() + 225);
    controller.updateTransition();
    expect(isTraceRubberBandTarget(getTraceRubberBandTestViewportProps(controller).target)).toBe(
      true,
    );

    timeline.setTime(timeline.getTime() + 225);
    controller.updateTransition();

    const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
    expect(settledTarget[0]).toBeCloseTo(25);
    expect(settledTarget[1]).toBeCloseTo(100);
    expect(interactionStates.at(-1)).toMatchObject({
      inTransition: false,
      isPanning: false,
    });
    controller.finalize();
  });

  it.each([
    { label: 'a stationary release', velocity: 0, velocityX: 0, velocityY: 0 },
    { label: 'slow horizontal velocity noise', velocity: 0.05, velocityX: 0.05, velocityY: 0 },
    { label: 'slow diagonal velocity noise', velocity: 0.22, velocityX: 0.22, velocityY: 0.22 },
    { label: 'velocity at the flick threshold', velocity: 0.3, velocityX: 0.3, velocityY: 0 },
    { label: 'an outward high-velocity release', velocity: 1, velocityX: 1, velocityY: 0 },
    { label: 'an inward high-velocity release', velocity: 1, velocityX: -1, velocityY: 0 },
  ])(
    'immediately and monotonically springs an overshot drag back after $label',
    ({ velocity, velocityX, velocityY }) => {
      const { controller, timeline, viewStateChanges } = createTraceRubberBandTestController({
        maxBounds: [
          [0, 0],
          [200, 200],
        ],
        maxBoundsRubberBand: true,
        inertia: 900,
      });

      controller.handleEvent(makeTracePanEvent('panstart'));
      controller.handleEvent(makeTracePanEvent('panmove', { x: 1_000 }));
      const draggedTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(isTraceRubberBandTarget(draggedTarget)).toBe(true);
      const initialDistance = Math.abs(draggedTarget[0] - 25);

      expect(
        controller.handleEvent(
          makeTracePanEvent('panend', { x: 1_000, velocity, velocityX, velocityY }),
        ),
      ).toBe(true);
      expect(
        viewStateChanges.filter(({ viewState }) => viewState.transitionDuration === 300),
      ).toHaveLength(1);

      let previousDistance = initialDistance;
      for (const elapsed of [75, 150, 225, 300]) {
        timeline.setTime(elapsed);
        controller.updateTransition();

        const target = getTraceRubberBandTestViewportProps(controller).target;
        const distance = Math.abs(target[0] - 25);
        expect(distance).toBeLessThanOrEqual(previousDistance);
        expect(distance).toBeCloseTo(initialDistance * (1 - elapsed / 300) ** 2);
        expect(target[1]).toBeCloseTo(100);
        if (elapsed === 75) {
          expect(distance).toBeLessThan(initialDistance * 0.75);
        }
        previousDistance = distance;
      }

      const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(settledTarget[0]).toBeCloseTo(25);
      expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
      controller.finalize();
    },
  );

  it('preserves a genuine long-distance fling released from inside the trace bounds', () => {
    const { controller, timeline, viewStateChanges } = createTraceRubberBandTestController({
      maxBounds: [
        [0, 0],
        [200, 200],
      ],
      maxBoundsRubberBand: true,
      inertia: 900,
    });

    expect(controller.handleEvent(makeTracePanEvent('panstart'))).toBe(true);
    expect(controller.handleEvent(makeTracePanEvent('panmove', { x: 300 }))).toBe(true);
    const draggedTarget = getTraceRubberBandTestViewportProps(controller).target;
    expect(isTraceRubberBandTarget(draggedTarget)).toBe(false);

    expect(
      controller.handleEvent(
        makeTracePanEvent('panend', { x: 300, velocity: 0.4, velocityX: 0.4 }),
      ),
    ).toBe(true);
    expect(
      viewStateChanges.filter(({ viewState }) => viewState.transitionDuration === 900),
    ).toHaveLength(1);
    expect(
      viewStateChanges.filter(({ viewState }) => viewState.transitionDuration === 300),
    ).toHaveLength(0);

    timeline.setTime(timeline.getTime() + 900);
    controller.updateTransition();

    const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
    expect(settledTarget[0]).toBeLessThan(draggedTarget[0]);
    expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
    controller.finalize();
  });

  it.each([
    { label: 'horizontal noise', velocity: 0.05, velocityX: 0.05, velocityY: 0 },
    { label: 'diagonal noise', velocity: 0.22, velocityX: 0.22, velocityY: 0.22 },
    { label: 'the flick threshold', velocity: 0.3, velocityX: 0.3, velocityY: 0 },
  ])(
    'does not mistake an in-bounds slow release with $label for a fling',
    ({ velocity, velocityX, velocityY }) => {
      const { controller, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          maxBounds: [
            [0, 0],
            [200, 200],
          ],
          maxBoundsRubberBand: true,
          inertia: 900,
        });

      expect(controller.handleEvent(makeTracePanEvent('panstart'))).toBe(true);
      expect(controller.handleEvent(makeTracePanEvent('panmove', { x: 300 }))).toBe(true);
      const draggedTarget = getTraceRubberBandTestViewportProps(controller).target;

      expect(
        controller.handleEvent(
          makeTracePanEvent('panend', { x: 300, velocity, velocityX, velocityY }),
        ),
      ).toBe(true);

      const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(settledTarget[0]).toBeCloseTo(draggedTarget[0]);
      expect(settledTarget[1]).toBeCloseTo(draggedTarget[1]);
      expect(viewStateChanges.some(({ viewState }) => viewState.transitionDuration)).toBe(false);
      expect(interactionStates.at(-1)).toMatchObject({ isDragging: false, isPanning: false });
      controller.finalize();
    },
  );

  it('uses actual main-view dimensions without assigning bounds to the capture viewport', () => {
    const { controller, timeline } = createTraceRubberBandTestController({
      id: 'interaction-capture',
      width: 960,
      height: 390,
      target: [100, 100],
      maxBoundsRubberBand: true,
      traceRubberBandBounds: [
        [0, 0],
        [200, 200],
      ],
      traceRubberBandViewportInsets: { left: 250, top: 76 },
    });

    controller.handleEvent(makeTracePanEvent('panstart', { x: 480, y: 195 }));
    controller.handleEvent(makeTracePanEvent('panmove', { x: 1_480, y: 195 }));

    const overshotProps = getTraceRubberBandTestViewportProps(controller);
    const overshotTarget = overshotProps.target;
    expect(overshotProps.maxBounds).toBeNull();
    expect(isTraceRubberBandTarget(overshotTarget)).toBe(true);
    expect(overshotTarget[0]).toBeLessThan(710 / 2 / 2 ** 3);

    controller.handleEvent(makeTracePanEvent('panend', { x: 1_480, y: 195 }));
    timeline.setTime(timeline.getTime() + 300);
    controller.updateTransition();

    const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
    expect(settledTarget[0]).toBeCloseTo(710 / 2 / 2 ** 3);
    expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
    controller.finalize();
  });

  it('keeps keyboard-style and programmatic pan targets hard-clamped', () => {
    const { controller } = createTraceRubberBandTestController({
      maxBounds: [
        [0, 0],
        [200, 200],
      ],
      maxBoundsRubberBand: true,
    });

    const keyboardTarget = controller.controllerState.moveLeft(1_000).getViewportProps().target;
    const programmaticTarget = controller.controllerState
      .pan({ pos: [1_000, 200], startPosition: [100, 100, 0] })
      .getViewportProps().target;

    expect([25, 175]).toContain(keyboardTarget[0]);
    expect(programmaticTarget[0]).toBe(25);
    expect(isTraceRubberBandTarget(keyboardTarget)).toBe(false);
    expect(isTraceRubberBandTarget(programmaticTarget)).toBe(false);
    controller.finalize();
  });

  it.each([
    { fit: 'exact-fit', zoom: 2, maxZoom: 6 },
    { fit: 'oversized', zoom: 1, maxZoom: 1 },
  ])('keeps non-gesture navigation centered in an $fit viewport', ({ zoom, maxZoom }) => {
    const { controller, interactionStates } = createTraceRubberBandTestController({
      id: 'main',
      width: 400,
      height: 400,
      target: [50, 50],
      zoomX: zoom,
      zoomY: zoom,
      maxZoomX: maxZoom,
      maxZoomY: maxZoom,
      maxBounds: [
        [0, 0],
        [100, 100],
      ],
      maxBoundsRubberBand: true,
    });

    const keyboardTarget = controller.controllerState.moveLeft(1_000).getViewportProps().target;
    const programmaticTarget = controller.controllerState
      .pan({ pos: [1_200, 1_200], startPosition: [50, 50, 0] })
      .getViewportProps().target;

    expect(keyboardTarget).toEqual([50, 50]);
    expect(programmaticTarget).toEqual([50, 50]);
    expect(isTraceRubberBandTarget(keyboardTarget)).toBe(false);
    expect(isTraceRubberBandTarget(programmaticTarget)).toBe(false);
    expect(interactionStates.some(({ inTransition }) => inTransition)).toBe(false);
    controller.finalize();
  });

  it('keeps rubber-band navigation disabled without main-view bounds', () => {
    const { controller, interactionStates } = createTraceRubberBandTestController({
      maxBoundsRubberBand: true,
    });

    controller.handleEvent(makeTracePanEvent('panstart'));
    controller.handleEvent(makeTracePanEvent('panmove', { x: 1_000 }));
    const target = getTraceRubberBandTestViewportProps(controller).target;
    expect(isTraceRubberBandTarget(target)).toBe(false);

    controller.handleEvent(makeTracePanEvent('panend', { x: 1_000 }));
    expect(interactionStates.some((state) => state.inTransition)).toBe(false);
    controller.finalize();
  });

  it('interrupts a spring cleanly when the next drag starts', () => {
    const { controller, timeline, interactionStates } = createTraceRubberBandTestController({
      maxBounds: [
        [0, 0],
        [200, 200],
      ],
      maxBoundsRubberBand: true,
    });

    controller.handleEvent(makeTracePanEvent('panstart'));
    controller.handleEvent(makeTracePanEvent('panmove', { x: 1_000 }));
    controller.handleEvent(makeTracePanEvent('panend', { x: 1_000 }));
    timeline.setTime(timeline.getTime() + 75);
    controller.updateTransition();

    expect(controller.handleEvent(makeTracePanEvent('panstart', { x: 200 }))).toBe(true);
    expect(controller.isDragging()).toBe(true);
    expect(interactionStates.at(-1)).toMatchObject({ inTransition: false, isPanning: false });

    controller.handleEvent(makeTracePanEvent('panend', { x: 200 }));
    timeline.setTime(timeline.getTime() + 300);
    controller.updateTransition();
    expect(controller.isDragging()).toBe(false);
    controller.finalize();
  });

  it.each(
    [
      { fit: 'exact-fit', zoom: 2, maxZoom: 6 },
      { fit: 'oversized', zoom: 1, maxZoom: 1 },
    ].flatMap((viewport) =>
      [
        { direction: 'left', deltaX: -1_000, deltaY: 0, axis: 0 },
        { direction: 'right', deltaX: 1_000, deltaY: 0, axis: 0 },
        { direction: 'top', deltaX: 0, deltaY: -1_000, axis: 1 },
        { direction: 'bottom', deltaX: 0, deltaY: 1_000, axis: 1 },
      ].map((gesture) => ({ ...viewport, ...gesture })),
    ),
  )(
    'springs an $fit main trackpad swipe toward $direction back to center',
    ({ zoom, maxZoom, deltaX, deltaY, axis }) => {
      const { controller, timeline, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          id: 'main',
          width: 400,
          height: 400,
          target: [50, 50],
          zoomX: zoom,
          zoomY: zoom,
          maxZoomX: maxZoom,
          maxZoomY: maxZoom,
          maxBounds: [
            [0, 0],
            [100, 100],
          ],
          maxBoundsRubberBand: true,
          traceDragInteractionMode: 'drag-to-pan',
          inertia: 450,
        });

      expect(controller.handleEvent(makeTraceWheelEvent({ x: 200, y: 200, deltaX, deltaY }))).toBe(
        true,
      );

      const overshotTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(isTraceRubberBandTarget(overshotTarget)).toBe(true);
      expect(Math.abs(overshotTarget[axis] - 50)).toBeGreaterThan(0);
      expect(interactionStates.some(({ inTransition }) => inTransition)).toBe(true);

      timeline.setTime(timeline.getTime() + 450);
      controller.updateTransition();

      const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
      expect(settledTarget[0]).toBeCloseTo(50);
      expect(settledTarget[1]).toBeCloseTo(50);
      expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
      expect(viewStateChanges.every(({ viewId }) => viewId === 'main')).toBe(true);
      expect(interactionStates.at(-1)).toMatchObject({
        inTransition: false,
        isPanning: false,
      });
      controller.finalize();
    },
  );

  it.each([
    {
      label: 'right',
      deltaX: 1_000,
      deltaY: 0,
      expectedTarget: [155.625, 100],
    },
    {
      label: 'left',
      deltaX: -1_000,
      deltaY: 0,
      expectedTarget: [44.375, 100],
    },
    {
      label: 'bottom',
      deltaX: 0,
      deltaY: 1_000,
      expectedTarget: [100, 180.375],
    },
    {
      label: 'top',
      deltaX: 0,
      deltaY: -1_000,
      expectedTarget: [100, 19.625],
    },
  ])(
    'springs a native-bounds main trackpad swipe back to the $label edge',
    ({ deltaX, deltaY, expectedTarget }) => {
      const { controller, timeline, viewStateChanges, interactionStates } =
        createTraceRubberBandTestController({
          id: 'main',
          width: 710,
          height: 314,
          maxBounds: [
            [0, 0],
            [200, 200],
          ],
          maxBoundsRubberBand: true,
          traceDragInteractionMode: 'drag-to-pan',
          inertia: 450,
        });

      expect(controller.handleEvent(makeTraceWheelEvent({ x: 355, y: 157, deltaX, deltaY }))).toBe(
        true,
      );
      expect(interactionStates.some(({ inTransition }) => inTransition)).toBe(true);

      timeline.setTime(timeline.getTime() + 450);
      controller.updateTransition();

      const target = getTraceRubberBandTestViewportProps(controller).target;
      expect(target[0]).toBeCloseTo(expectedTarget[0]);
      expect(target[1]).toBeCloseTo(expectedTarget[1]);
      expect(isTraceRubberBandTarget(target)).toBe(false);
      expect(viewStateChanges.every(({ viewId }) => viewId === 'main')).toBe(true);
      expect(interactionStates.at(-1)).toMatchObject({
        inTransition: false,
        isPanning: false,
      });
      controller.finalize();
    },
  );

  it('springs one-shot trackpad pans back instead of leaving capture views overscrolled', () => {
    const { controller, timeline, interactionStates } = createTraceRubberBandTestController({
      id: 'interaction-capture',
      width: 960,
      height: 390,
      maxBoundsRubberBand: true,
      traceDragInteractionMode: 'drag-to-pan',
      traceRubberBandBounds: [
        [0, 0],
        [200, 200],
      ],
      traceRubberBandViewportInsets: { left: 250, top: 76 },
    });

    controller.handleEvent(makeTraceWheelEvent({ x: 480, y: 195, deltaX: 1_000 }));
    expect(interactionStates.some((state) => state.inTransition)).toBe(true);

    timeline.setTime(timeline.getTime() + 300);
    controller.updateTransition();

    const settledTarget = getTraceRubberBandTestViewportProps(controller).target;
    expect(settledTarget[0]).toBeCloseTo(200 - 710 / 2 / 2 ** 3);
    expect(isTraceRubberBandTarget(settledTarget)).toBe(false);
    controller.finalize();
  });
});

/** Trace-only options used to exercise bounded main and unbounded capture controllers. */
type TraceRubberBandTestProps = ReturnType<typeof getTraceOrthographicControllerProps> & {
  /** Enables deck.gl-compatible elastic panning beyond the configured maximum bounds. */
  maxBoundsRubberBand?: boolean;
  /** Supplies real main-view bounds without assigning native capture-view bounds. */
  traceRubberBandBounds?: ControllerProps['maxBounds'];
  /** Excludes the capture viewport's legend and header from bound calculations. */
  traceRubberBandViewportInsets?: {
    /** Width of the fixed legend in viewport pixels. */
    left?: number;
    /** Height of fixed header and event strips in viewport pixels. */
    top?: number;
  };
  /** Selects standard mouse-pan or Perfetto-style trackpad pan behavior. */
  traceDragInteractionMode?: 'drag-to-zoom' | 'drag-to-pan';
};

/** Creates a deck.gl controller that synchronizes callback updates like a real managed view. */
function createTraceRubberBandTestController(props: Partial<TraceRubberBandTestProps> = {}): {
  /** Real trace controller under test. */
  controller: TraceOrthographicController;
  /** Deterministic luma transition clock. */
  timeline: Timeline;
  /** Main-view updates emitted during gestures and spring transitions. */
  viewStateChanges: ViewStateChangeParameters[];
  /** Interaction states emitted during drag, spring, and interruption. */
  interactionStates: InteractionState[];
} {
  const timeline = new Timeline();
  const viewStateChanges: ViewStateChangeParameters[] = [];
  const interactionStates: InteractionState[] = [];
  let currentProps: TraceRubberBandTestProps = {
    ...getTraceOrthographicControllerProps(),
    target: [100, 100],
    zoomY: 3,
    ...props,
  };
  const eventManager = {
    on: vi.fn(),
    off: vi.fn(),
  } as unknown as ConstructorParameters<typeof TraceOrthographicController>[0]['eventManager'];

  const controller = new TraceOrthographicController({
    timeline,
    eventManager,
    makeViewport: (viewportProps) => new OrthographicViewport(viewportProps),
    onViewStateChange: (params) => {
      viewStateChanges.push({ ...params, interactionState: { ...params.interactionState } });
      currentProps = { ...currentProps, ...params.viewState };
      controller.setProps(currentProps);
    },
    onStateChange: (state) => interactionStates.push({ ...state }),
  });
  controller.setProps(currentProps);

  return { controller, timeline, viewStateChanges, interactionStates };
}

/** Recreates a real controller state from the latest managed deck.gl callback props. */
function getTraceRubberBandTestViewportProps(
  controller: TraceOrthographicController,
): ReturnType<TraceOrthographicController['controllerState']['getViewportProps']> {
  controller.handleEvent({ type: 'trace-rubber-band-test-sync' } as MjolnirGestureEvent);
  return controller.controllerState.getViewportProps();
}

/** Creates a deterministic mjolnir pointer-pan gesture for a real trace controller. */
function makeTracePanEvent(
  type: 'panstart' | 'panmove' | 'panend',
  {
    x = 200,
    y = 200,
    velocity = 0,
    velocityX = 0,
    velocityY = 0,
  }: {
    /** Pointer X coordinate in viewport pixels. */
    x?: number;
    /** Pointer Y coordinate in viewport pixels. */
    y?: number;
    /** Magnitude of the pointer-release velocity. */
    velocity?: number;
    /** Horizontal pointer-release velocity. */
    velocityX?: number;
    /** Vertical pointer-release velocity. */
    velocityY?: number;
  } = {},
): MjolnirGestureEvent {
  return {
    type,
    offsetCenter: { x, y },
    velocity,
    velocityX,
    velocityY,
    srcEvent: new MouseEvent(type),
    stopPropagation: vi.fn(),
  } as unknown as MjolnirGestureEvent;
}

/** Creates an unpressed mjolnir trackpad event in viewport-pixel delta mode. */
function makeTraceWheelEvent({
  x,
  y,
  deltaX = 0,
  deltaY = 0,
}: {
  /** Pointer X coordinate in viewport pixels. */
  x: number;
  /** Pointer Y coordinate in viewport pixels. */
  y: number;
  /** Horizontal swipe distance in viewport pixels. */
  deltaX?: number;
  /** Vertical swipe distance in viewport pixels. */
  deltaY?: number;
}): MjolnirWheelEvent {
  return {
    type: 'wheel',
    offsetCenter: { x, y },
    srcEvent: new WheelEvent('wheel', { deltaX, deltaY, deltaMode: WheelEvent.DOM_DELTA_PIXEL }),
    stopPropagation: vi.fn(),
  } as unknown as MjolnirWheelEvent;
}

/** Creates a real deck.gl-backed trace controller with inert event-manager callbacks. */
function createTraceOrthographicController(): TraceOrthographicController {
  const eventManager = {
    on: vi.fn(),
    off: vi.fn(),
  } as unknown as ConstructorParameters<typeof TraceOrthographicController>[0]['eventManager'];

  return new TraceOrthographicController({
    timeline: new Timeline(),
    eventManager,
    makeViewport: (props) => new OrthographicViewport(props),
    onViewStateChange: vi.fn(),
    onStateChange: vi.fn(),
  });
}

/** Returns baseline controller props for a square 400-pixel orthographic viewport. */
function getTraceOrthographicControllerProps(): ControllerProps & {
  /** Current independent X-axis zoom. */
  zoomX: number;
  /** Current independent Y-axis zoom. */
  zoomY: number;
  /** Minimum allowed X-axis zoom. */
  minZoomX: number;
  /** Maximum allowed X-axis zoom. */
  maxZoomX: number;
  /** Minimum allowed Y-axis zoom. */
  minZoomY: number;
  /** Maximum allowed Y-axis zoom. */
  maxZoomY: number;
  /** World-space viewport center. */
  target: [number, number];
  /** Interaction axis controlled by gestures. */
  zoomAxis: 'X';
} {
  return {
    id: 'main',
    x: 0,
    y: 0,
    width: 400,
    height: 400,
    keyboard: false,
    inertia: false,
    zoomX: 3,
    zoomY: 5,
    minZoomX: -12,
    maxZoomX: 6,
    minZoomY: 0,
    maxZoomY: 6,
    target: [50, 50],
    zoomAxis: 'X',
  };
}
