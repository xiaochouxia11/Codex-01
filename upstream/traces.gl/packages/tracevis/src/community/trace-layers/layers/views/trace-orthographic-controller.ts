import { LinearInterpolator, OrthographicController, TRANSITION_EVENTS } from '@deck.gl/core';

import { isTraceRubberBandTarget, markTraceRubberBandTarget } from './trace-rubber-band-target';

import type { ControllerProps } from '@deck.gl/core';
import type { MjolnirEvent, MjolnirGestureEvent, MjolnirWheelEvent } from 'mjolnir.js';

export { isTraceRubberBandTarget } from './trace-rubber-band-target';

const NO_TRANSITION_PROPS = {
  transitionDuration: 0,
} as const;
const DOM_DELTA_PIXEL = 0;
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;
const WHEEL_DELTA_PER_LINE = 40;
const WHEEL_DELTA_PER_PAGE = 800;
const DRAG_ZOOM_PIXELS_PER_OCTAVE = 180;
/** Minimum release speed classified as an intentional flick by mjolnir.js, in pixels/ms. */
const TRACE_RUBBER_BAND_MIN_FLING_VELOCITY = 0.3;
const DEFAULT_TRACE_DRAG_INTERACTION_MODE = 'drag-to-zoom';

/** Trackpad swipe behavior used by the trace orthographic controller. */
export type TraceDragInteractionMode = 'drag-to-zoom' | 'drag-to-pan';

type TraceOrthographicControllerProps = {
  /** Trackpad swipe behavior used for trace navigation. */
  traceDragInteractionMode?: TraceDragInteractionMode;
  /** Enables resisted, spring-backed panning beyond the trace navigation bounds. */
  maxBoundsRubberBand?: boolean;
  /** Main-view bounds used by an interaction-capture controller without native bounds. */
  traceRubberBandBounds?: ControllerProps['maxBounds'];
  /** Legend and header insets used for full-canvas interaction and capture-view dimensions. */
  traceRubberBandViewportInsets?: {
    /** Legend width excluded from the main viewport, in pixels. */
    left?: number;
    /** Header and fixed strips excluded from the main viewport, in pixels. */
    top?: number;
  };
};

type TraceOrthographicControllerStateProps = Parameters<
  InstanceType<OrthographicController['ControllerState']>['applyConstraints']
>[0];

type TraceRubberBandOptions = {
  /** Actual world-space navigation bounds shared by the synchronized main views. */
  bounds: NonNullable<ControllerProps['maxBounds']>;
  /** Actual main viewport width, excluding interaction-capture padding. */
  width: number;
  /** Actual main viewport height, excluding interaction-capture padding. */
  height: number;
};

/**
 * Returns the viewport-pixel pan delta represented by a trackpad or wheel event.
 */
export function getTraceWheelPanDelta(event: WheelEvent): [x: number, y: number] {
  const scale = getWheelDeltaModeScale(event.deltaMode);
  return [event.deltaX * scale, event.deltaY * scale];
}

/**
 * Returns the X-axis zoom scale represented by a pressed vertical swipe distance.
 */
export function getTraceDragZoomScale(deltaY: number): number {
  return 2 ** (-deltaY / DRAG_ZOOM_PIXELS_PER_OCTAVE);
}

/**
 * Returns whether a wheel event should be treated as an unpressed trackpad pan.
 */
export function isTraceWheelPanEvent(event: WheelEvent): boolean {
  return event.buttons == null || event.buttons === 0;
}

/**
 * Returns a supported trace drag interaction mode, defaulting invalid values.
 */
export function getTraceDragInteractionMode(value: unknown): TraceDragInteractionMode {
  return value === 'drag-to-pan' ? 'drag-to-pan' : DEFAULT_TRACE_DRAG_INTERACTION_MODE;
}

/**
 * Orthographic controller tuned for trace navigation on trackpads.
 *
 * By default it uses deck.gl's wheel/swipe zoom and drag-pan behavior. The Perfetto-style
 * alternate mode maps unpressed trackpad swipes to X/Y panning. Opt-in rubber-band
 * panning preserves deck.gl's existing hard-bound behavior for all other interactions.
 */
export class TraceOrthographicController extends OrthographicController {
  #dragZoomAnchorPos: [number, number] | null = null;
  #isTraceWheelPanning = false;

  /** Creates a trace controller that preserves configured zoom while enforcing trace bounds. */
  constructor(...args: ConstructorParameters<typeof OrthographicController>) {
    super(...args);
    this.ControllerState = createTraceOrthographicControllerState(
      this.ControllerState,
      () => this.#getTraceRubberBandOptions(),
      () => this.#isTraceWheelPanning,
    );
  }

  /** Accepts legend and header gestures without extending into adjacent or minimap views. */
  override isPointInBounds(pos: [number, number], event: MjolnirEvent): boolean {
    const props = this.props as typeof this.props & TraceOrthographicControllerProps;
    const insets = props.traceRubberBandViewportInsets;
    const leftInset =
      typeof insets?.left === 'number' && Number.isFinite(insets.left)
        ? Math.max(0, insets.left)
        : 0;
    const topInset =
      typeof insets?.top === 'number' && Number.isFinite(insets.top) ? Math.max(0, insets.top) : 0;

    if (
      pos[0] < -leftInset ||
      pos[0] > props.width ||
      pos[1] < -topInset ||
      pos[1] > props.height
    ) {
      return super.isPointInBounds(pos, event);
    }

    return super.isPointInBounds(
      [Math.max(0, Math.min(props.width, pos[0])), Math.max(0, Math.min(props.height, pos[1]))],
      event,
    );
  }

  protected override _onWheel(event: MjolnirWheelEvent): boolean {
    if (this.#getTraceDragInteractionMode() !== 'drag-to-pan') {
      return super._onWheel(event);
    }

    if (!this.scrollZoom) {
      return false;
    }

    const pos = this.getCenter(event);
    if (!this.isPointInBounds(pos, event)) {
      return false;
    }

    if (!isTraceWheelPanEvent(event.srcEvent)) {
      event.srcEvent.preventDefault();
      return false;
    }

    const [deltaX, deltaY] = getTraceWheelPanDelta(event.srcEvent);
    if (deltaX === 0 && deltaY === 0) {
      return false;
    }

    event.srcEvent.preventDefault();

    const newControllerState = this.#panTraceWheel({
      pos: [pos[0] - deltaX, pos[1] - deltaY],
      startPosition: this.makeViewport(this.controllerState.getViewportProps()).unproject(pos),
    });
    this.updateViewport(newControllerState, NO_TRANSITION_PROPS, {
      isPanning: true,
    });
    this.updateViewport(newControllerState, NO_TRANSITION_PROPS, {
      isPanning: false,
    });
    if (isTraceRubberBandTarget(newControllerState.getViewportProps().target)) {
      this.#startTraceRubberBandTransition(newControllerState);
    }
    return true;
  }

  protected override _onPanStart(event: MjolnirGestureEvent): boolean {
    if (this.#getTraceDragInteractionMode() !== 'drag-to-pan') {
      const handled = super._onPanStart(event);
      if (handled && this.#getTraceRubberBandOptions()) {
        this.transitionManager.transition.cancel();
      }
      return handled;
    }

    const pos = this.getCenter(event);
    if (!this.isPointInBounds(pos, event)) {
      return false;
    }

    if (this.#getTraceRubberBandOptions()) {
      this.transitionManager.transition.cancel();
    }
    this.#dragZoomAnchorPos = pos;
    const newControllerState = this.controllerState.zoomStart({ pos });
    this.updateViewport(newControllerState, NO_TRANSITION_PROPS, { isDragging: true });
    return true;
  }

  protected override _onPan(event: MjolnirGestureEvent): boolean {
    if (this.#getTraceDragInteractionMode() !== 'drag-to-pan') {
      return super._onPan(event);
    }

    if (!this.isDragging()) {
      return false;
    }
    if (!this.dragPan) {
      return false;
    }

    const scale = getTraceDragZoomScale(event.deltaY);
    const pos = this.#dragZoomAnchorPos ?? this.getCenter(event);
    const newControllerState = this.controllerState.zoom({ pos, scale });
    this.updateViewport(newControllerState, NO_TRANSITION_PROPS, {
      isDragging: true,
      isZooming: true,
    });
    return true;
  }

  protected override _onPanEnd(event: MjolnirGestureEvent): boolean {
    if (this.#getTraceDragInteractionMode() !== 'drag-to-pan') {
      return super._onPanEnd(event);
    }

    if (!this.isDragging()) {
      return false;
    }

    this.#dragZoomAnchorPos = null;
    const newControllerState = this.controllerState.zoomEnd();
    this.updateViewport(newControllerState, null, {
      isDragging: false,
      isZooming: false,
    });
    return true;
  }

  /** Springs an active bounded pan back to the nearest valid main-view target. */
  protected override _onPanMoveEnd(event: MjolnirGestureEvent): boolean {
    if (!this.#getTraceRubberBandOptions() || !this.dragPan) {
      return super._onPanMoveEnd(event);
    }

    const duration = this.inertia || this.transition.transitionDuration;
    let overshotState = this.controllerState;
    const alreadyOvershot = isTraceRubberBandTarget(overshotState.getViewportProps().target);
    const velocityX = Number.isFinite(event.velocityX) ? event.velocityX : 0;
    const velocityY = Number.isFinite(event.velocityY) ? event.velocityY : 0;
    const isIntentionalFling =
      Math.max(Math.abs(velocityX), Math.abs(velocityY)) > TRACE_RUBBER_BAND_MIN_FLING_VELOCITY;

    if (!alreadyOvershot && isIntentionalFling) {
      // Match deck.gl's decelerating fling: distance is velocity * duration / 2.
      const position = this.getCenter(event);
      overshotState = overshotState.pan({
        pos: [position[0] + (velocityX * duration) / 2, position[1] + (velocityY * duration) / 2],
      });
    }

    if (this.#startTraceRubberBandTransition(overshotState)) {
      return true;
    }

    if (!isIntentionalFling && event.velocity) {
      this.updateViewport(this.controllerState.panEnd(), null, {
        isDragging: false,
        isPanning: false,
      });
      return true;
    }

    return super._onPanMoveEnd(event);
  }

  #getTraceDragInteractionMode(): TraceDragInteractionMode {
    return getTraceDragInteractionMode(
      (this.props as typeof this.props & TraceOrthographicControllerProps).traceDragInteractionMode,
    );
  }

  /** Identifies an actual wheel-pan gesture without changing keyboard or programmatic panning. */
  #panTraceWheel(
    options: Parameters<InstanceType<OrthographicController['ControllerState']>['pan']>[0],
  ): InstanceType<OrthographicController['ControllerState']> {
    this.#isTraceWheelPanning = true;
    try {
      return this.controllerState.pan(options);
    } finally {
      this.#isTraceWheelPanning = false;
    }
  }

  /** Resolves main-view bounds and dimensions for bounded and capture-view controllers. */
  #getTraceRubberBandOptions(): TraceRubberBandOptions | null {
    const props = this.props as (typeof this.props & TraceOrthographicControllerProps) | undefined;
    if (!props?.maxBoundsRubberBand) {
      return null;
    }

    const bounds = props.maxBounds ?? props.traceRubberBandBounds;
    if (!bounds) {
      return null;
    }

    const insets = props.maxBounds ? undefined : props.traceRubberBandViewportInsets;
    const width = props.width - (insets?.left ?? 0);
    const height = props.height - (insets?.top ?? 0);
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0 ||
      !Number.isFinite(bounds[0][0]) ||
      !Number.isFinite(bounds[0][1]) ||
      !Number.isFinite(bounds[1][0]) ||
      !Number.isFinite(bounds[1][1]) ||
      bounds[1][0] <= bounds[0][0] ||
      bounds[1][1] <= bounds[0][1]
    ) {
      return null;
    }

    return { bounds, width, height };
  }

  /** Starts a deck.gl-managed spring only when the gesture actually exceeded its bounds. */
  #startTraceRubberBandTransition(
    overshotState: InstanceType<OrthographicController['ControllerState']>,
  ): boolean {
    const overshotTarget = overshotState.getViewportProps().target;
    if (!isTraceRubberBandTarget(overshotTarget)) {
      return false;
    }

    const constrainedState = overshotState.panEnd();
    const constrainedTarget = constrainedState.getViewportProps().target;
    if (overshotTarget[0] === constrainedTarget[0] && overshotTarget[1] === constrainedTarget[1]) {
      return false;
    }

    this.updateViewport(
      constrainedState,
      {
        ...this._getTransitionProps(),
        // Keep the spring responsive without shortening intentional, long-distance flings.
        transitionDuration: this.transition.transitionDuration,
        transitionEasing: (time: number) => 1 - (1 - time) * (1 - time),
        transitionInterruption: TRANSITION_EVENTS.IGNORE,
        transitionInterpolator: new TraceRubberBandInterpolator(),
      },
      { isDragging: false, isPanning: true },
    );
    return true;
  }
}

/** Preserves resisted overshoot while interpolating back to the settled trace bounds. */
class TraceRubberBandInterpolator extends LinearInterpolator {
  /** Creates a single, monotonic orthographic transition back to the trace bounds. */
  constructor() {
    super(['target', 'zoomX', 'zoomY']);
  }

  /** Interpolates main-view zoom normally while keeping temporary spring targets identifiable. */
  override interpolateProps(
    startProps: Record<string, any>,
    endProps: Record<string, any>,
    time: number,
  ): Record<string, any> {
    const props = super.interpolateProps(startProps, endProps, time);
    if (time < 1) {
      markTraceRubberBandTarget(props.target as number[]);
    }
    return props;
  }
}

/** Creates an orthographic controller state that honors both axes of trace navigation bounds. */
function createTraceOrthographicControllerState(
  BaseControllerState: OrthographicController['ControllerState'],
  getRubberBandOptions: () => TraceRubberBandOptions | null,
  isRubberBandWheelPan: () => boolean,
): OrthographicController['ControllerState'] {
  return class TraceOrthographicControllerState extends BaseControllerState {
    /** Applies viewport-aware, progressively increasing resistance to bounded trace panning. */
    override pan(
      options: Parameters<InstanceType<OrthographicController['ControllerState']>['pan']>[0],
    ): InstanceType<OrthographicController['ControllerState']> {
      const rubberBandOptions = getRubberBandOptions();
      const startPanPosition = this.getState().startPanPosition || options.startPosition;
      if (
        !rubberBandOptions ||
        !startPanPosition ||
        (!this.getState().startPanPosition && !isRubberBandWheelPan())
      ) {
        return super.pan(options);
      }

      const viewportProps = this.getViewportProps();
      const viewport = this.makeViewport(viewportProps);
      const newProps = viewport.panByPosition(startPanPosition, options.pos);
      const target = newProps.target.slice();
      let isOvershot = false;

      for (const [axis, viewportSize] of [
        rubberBandOptions.width,
        rubberBandOptions.height,
      ].entries()) {
        const zoom = axis === 0 ? viewportProps.zoomX : viewportProps.zoomY;
        const halfSize = viewportSize / 2 / 2 ** zoom;
        const minimum = rubberBandOptions.bounds[0][axis] + halfSize;
        const maximum = rubberBandOptions.bounds[1][axis] - halfSize;
        if (!Number.isFinite(halfSize)) {
          target[axis] =
            (rubberBandOptions.bounds[0][axis] + rubberBandOptions.bounds[1][axis]) / 2;
          continue;
        }

        const constrained =
          minimum <= maximum
            ? Math.min(maximum, Math.max(minimum, target[axis]))
            : (rubberBandOptions.bounds[0][axis] + rubberBandOptions.bounds[1][axis]) / 2;
        const overshoot = target[axis] - constrained;
        if (overshoot !== 0) {
          target[axis] = constrained + (overshoot * halfSize) / (halfSize + Math.abs(overshoot));
          isOvershot = true;
        }
      }

      if (isOvershot) {
        markTraceRubberBandTarget(target);
      }
      return this._getUpdatedState({ ...newProps, target });
    }

    /** Clears gesture-only target identity and settles capture views within the main bounds. */
    override panEnd(): InstanceType<OrthographicController['ControllerState']> {
      const viewportProps = this.getViewportProps();
      const rubberBandOptions = getRubberBandOptions();
      if (!rubberBandOptions || !isTraceRubberBandTarget(viewportProps.target)) {
        return super.panEnd();
      }

      const target = getConstrainedTraceRubberBandTarget(viewportProps, rubberBandOptions);
      return this._getUpdatedState({ startPanPosition: null, target });
    }

    /** Preserves configured zoom and centers content when bounds cannot fill the viewport. */
    override applyConstraints(
      props: TraceOrthographicControllerStateProps,
    ): TraceOrthographicControllerStateProps {
      const maxBounds = props.maxBounds;
      if (!maxBounds) {
        return super.applyConstraints(props);
      }

      const minX = maxBounds[0][0];
      const minY = maxBounds[0][1];
      const maxX = maxBounds[1][0];
      const maxY = maxBounds[1][1];
      if (
        !Number.isFinite(props.width) ||
        !Number.isFinite(props.height) ||
        props.width <= 0 ||
        props.height <= 0 ||
        !Number.isFinite(minX) ||
        !Number.isFinite(minY) ||
        !Number.isFinite(maxX) ||
        !Number.isFinite(maxY) ||
        maxX <= minX ||
        maxY <= minY
      ) {
        return super.applyConstraints({ ...props, maxBounds: null });
      }

      const maxZoomY = Number.isFinite(props.maxZoomY) ? props.maxZoomY : Infinity;
      const configuredMinZoomY = Number.isFinite(props.minZoomY) ? props.minZoomY : -Infinity;
      const minZoomY = Math.min(maxZoomY, configuredMinZoomY);
      const zoomY = Number.isFinite(props.zoomY) ? props.zoomY : minZoomY;
      const constrainedProps = super.applyConstraints({
        ...props,
        zoomY: Math.min(maxZoomY, Math.max(minZoomY, zoomY)),
      });
      if (getRubberBandOptions() && isTraceRubberBandTarget(props.target)) {
        return { ...constrainedProps, target: props.target };
      }

      const visibleWidth = props.width / 2 ** constrainedProps.zoomX;
      const visibleHeight = props.height / 2 ** constrainedProps.zoomY;
      if (visibleWidth <= maxX - minX && visibleHeight <= maxY - minY) {
        return constrainedProps;
      }

      const target = constrainedProps.target.slice();
      if (visibleWidth > maxX - minX) {
        target[0] = (minX + maxX) / 2;
      }
      if (visibleHeight > maxY - minY) {
        target[1] = (minY + maxY) / 2;
      }
      return { ...constrainedProps, target };
    }
  };
}

/** Returns the nearest valid target for the actual main viewport and independent axis zoom. */
function getConstrainedTraceRubberBandTarget(
  props: TraceOrthographicControllerStateProps,
  options: TraceRubberBandOptions,
): number[] {
  const target = props.target.slice();
  for (const [axis, viewportSize] of [options.width, options.height].entries()) {
    const zoom = axis === 0 ? props.zoomX : props.zoomY;
    const halfSize = viewportSize / 2 / 2 ** zoom;
    const minimum = options.bounds[0][axis] + halfSize;
    const maximum = options.bounds[1][axis] - halfSize;
    target[axis] =
      Number.isFinite(halfSize) && minimum <= maximum
        ? Math.min(maximum, Math.max(minimum, target[axis]))
        : (options.bounds[0][axis] + options.bounds[1][axis]) / 2;
  }
  return target;
}

/** Converts browser wheel delta modes into viewport-pixel multipliers. */
function getWheelDeltaModeScale(deltaMode: number): number {
  switch (deltaMode) {
    case DOM_DELTA_LINE:
      return WHEEL_DELTA_PER_LINE;
    case DOM_DELTA_PAGE:
      return WHEEL_DELTA_PER_PAGE;
    case DOM_DELTA_PIXEL:
    default:
      return 1;
  }
}
