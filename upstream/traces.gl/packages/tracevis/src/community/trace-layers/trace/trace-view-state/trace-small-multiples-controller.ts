import { MAX_TRACE_SMALL_MULTIPLES } from './trace-small-multiples-layout';

import type {
  EmbeddedTraceContext,
  EmbeddedTraceController,
  EmbeddedTraceVisibleTimeWindow,
} from './embedded-trace-controller';

/** Time mapping used when synchronizing small-multiple viewports. */
export type TraceSmallMultiplesAlignmentMode = 'absolute' | 'starts' | 'bounds';

/** Bounded trace metadata owned by the small-multiples coordinator. */
export type TraceSmallMultipleInput = {
  /** Unique stable identity for this mounted trace. */
  readonly id: string;
  /** Human-readable trace label. */
  readonly label: string;
  /** Absolute minimum trace timestamp. */
  readonly minTimeMs: number;
  /** Absolute maximum trace timestamp. */
  readonly maxTimeMs: number;
};

/** Immutable state for one trace in a small-multiples snapshot. */
export type TraceSmallMultipleSnapshot = TraceSmallMultipleInput & {
  /** Non-negative trace duration. */
  readonly durationMs: number;
  /** Whether an embedded viewer controller is currently attached. */
  readonly ready: boolean;
  /** Latest observed local visible window. */
  readonly visibleTimeWindow: EmbeddedTraceVisibleTimeWindow;
};

/** Immutable public state of one small-multiples session. */
export type TraceSmallMultiplesControllerSnapshot = {
  /** Stable snapshot schema version. */
  readonly version: 1;
  /** Monotonic controller revision. */
  readonly revision: number;
  /** Input-ordered bounded trace metadata and viewport state. */
  readonly traces: readonly TraceSmallMultipleSnapshot[];
  /** Trace whose local viewport currently drives synchronized updates. */
  readonly activeTraceId: string | null;
  /** Current cross-trace time mapping. */
  readonly alignmentMode: TraceSmallMultiplesAlignmentMode;
  /** Whether attached viewports follow the active trace. */
  readonly synchronizeViewports: boolean;
};

/** Inputs for constructing a small-multiples coordinator. */
export type TraceSmallMultiplesControllerOptions = {
  /** Initial bounded trace set in display order. */
  readonly traces?: readonly TraceSmallMultipleInput[];
  /** Initial cross-trace time mapping. */
  readonly alignmentMode?: TraceSmallMultiplesAlignmentMode;
  /** Whether viewport synchronization starts enabled. */
  readonly synchronizeViewports?: boolean;
};

/** Subscriber invoked after the small-multiples snapshot changes. */
export type TraceSmallMultiplesControllerListener = (
  snapshot: TraceSmallMultiplesControllerSnapshot,
) => void;

/** Inputs for mapping one local visible window into another trace clock. */
export type MapTraceSmallMultiplesTimeWindowOptions = {
  /** Trace that owns the observed source window. */
  readonly source: TraceSmallMultipleInput;
  /** Trace receiving the mapped window. */
  readonly target: TraceSmallMultipleInput;
  /** Source-local visible time window. */
  readonly timeWindow: EmbeddedTraceVisibleTimeWindow;
  /** Cross-trace time mapping to apply. */
  readonly alignmentMode: TraceSmallMultiplesAlignmentMode;
};

/** Maps one finite visible window into another trace clock without reading graph data. */
export function mapTraceSmallMultiplesTimeWindow({
  source,
  target,
  timeWindow,
  alignmentMode,
}: MapTraceSmallMultiplesTimeWindowOptions): EmbeddedTraceVisibleTimeWindow {
  validateTraceInput(source);
  validateTraceInput(target);
  const window = normalizeTimeWindow(timeWindow);
  if (alignmentMode === 'absolute') {
    return window;
  }
  if (alignmentMode === 'starts') {
    const offsetMs = target.minTimeMs - source.minTimeMs;
    return {
      startTimeMs: window.startTimeMs + offsetMs,
      endTimeMs: window.endTimeMs + offsetMs,
    };
  }
  if (alignmentMode !== 'bounds') {
    throw new Error(`Unsupported trace small-multiples alignment mode: ${String(alignmentMode)}.`);
  }

  const sourceDurationMs = source.maxTimeMs - source.minTimeMs;
  const targetDurationMs = target.maxTimeMs - target.minTimeMs;
  if (sourceDurationMs <= 0 || targetDurationMs <= 0) {
    return getFullTraceWindow(target);
  }
  return {
    startTimeMs:
      target.minTimeMs +
      ((window.startTimeMs - source.minTimeMs) / sourceDurationMs) * targetDurationMs,
    endTimeMs:
      target.minTimeMs +
      ((window.endTimeMs - source.minTimeMs) / sourceDurationMs) * targetDurationMs,
  };
}

/** Coordinates bounded viewport state across independently rendered trace viewers. */
export class TraceSmallMultiplesController {
  private traces: readonly TraceSmallMultipleInput[];
  private alignmentMode: TraceSmallMultiplesAlignmentMode;
  private synchronizeViewports: boolean;
  private activeTraceId: string | null;
  private revision = 0;
  private snapshot: TraceSmallMultiplesControllerSnapshot;
  private readonly listeners = new Set<TraceSmallMultiplesControllerListener>();
  private readonly controllersByTraceId = new Map<string, EmbeddedTraceController>();
  private readonly unsubscribeByTraceId = new Map<string, () => void>();
  private readonly visibleWindowsByTraceId = new Map<string, EmbeddedTraceVisibleTimeWindow>();
  private readonly pendingAppliedWindowsByTraceId = new Map<
    string,
    EmbeddedTraceVisibleTimeWindow
  >();
  private disposed = false;

  /** Creates a bounded coordinator without retaining trace graphs or render data. */
  constructor(options: TraceSmallMultiplesControllerOptions = {}) {
    this.traces = normalizeTraceInputs(options.traces ?? []);
    this.alignmentMode = options.alignmentMode ?? 'starts';
    validateAlignmentMode(this.alignmentMode);
    this.synchronizeViewports = options.synchronizeViewports ?? true;
    this.activeTraceId = this.traces[0]?.id ?? null;
    for (const trace of this.traces) {
      this.visibleWindowsByTraceId.set(trace.id, getFullTraceWindow(trace));
    }
    this.snapshot = this.buildSnapshot();
  }

  /** Returns the latest immutable small-multiples state. */
  getSnapshot(): TraceSmallMultiplesControllerSnapshot {
    return this.snapshot;
  }

  /** Subscribes to bounded trace, readiness, and viewport-state changes. */
  subscribe(listener: TraceSmallMultiplesControllerListener): () => void {
    this.assertActive();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Synchronizes a bounded trace set while preserving attached viewers with stable identities. */
  syncTraces(traces: readonly TraceSmallMultipleInput[]): TraceSmallMultiplesControllerSnapshot {
    this.assertActive();
    const nextTraces = normalizeTraceInputs(traces);
    if (areTraceInputsEqual(this.traces, nextTraces)) {
      return this.snapshot;
    }
    const nextTraceIds = new Set(nextTraces.map(({ id }) => id));
    for (const traceId of this.controllersByTraceId.keys()) {
      if (!nextTraceIds.has(traceId)) {
        this.detachController(traceId);
      }
    }
    for (const trace of nextTraces) {
      if (!this.visibleWindowsByTraceId.has(trace.id)) {
        this.visibleWindowsByTraceId.set(trace.id, getFullTraceWindow(trace));
      }
    }
    for (const traceId of this.visibleWindowsByTraceId.keys()) {
      if (!nextTraceIds.has(traceId)) {
        this.visibleWindowsByTraceId.delete(traceId);
        this.pendingAppliedWindowsByTraceId.delete(traceId);
      }
    }
    this.traces = nextTraces;
    if (this.activeTraceId == null || !nextTraceIds.has(this.activeTraceId)) {
      this.activeTraceId = nextTraces[0]?.id ?? null;
    }
    return this.publish();
  }

  /** Updates one mounted trace's immutable time bounds without replacing its controller. */
  syncTraceBounds(
    traceId: string,
    minTimeMs: number,
    maxTimeMs: number,
  ): TraceSmallMultiplesControllerSnapshot {
    this.assertActive();
    const trace = this.requireTrace(traceId);
    const nextTrace = { ...trace, minTimeMs, maxTimeMs };
    validateTraceInput(nextTrace);
    if (trace.minTimeMs === minTimeMs && trace.maxTimeMs === maxTimeMs) {
      return this.snapshot;
    }
    this.traces = this.traces.map((candidate) =>
      candidate.id === traceId ? nextTrace : candidate,
    );
    this.propagateActiveTimeWindow();
    return this.publish();
  }

  /** Attaches one mounted viewer controller and returns an idempotent detach function. */
  attachController(traceId: string, controller: EmbeddedTraceController): () => void {
    this.assertActive();
    this.requireTrace(traceId);
    if (this.controllersByTraceId.get(traceId) !== controller) {
      this.detachController(traceId);
      this.controllersByTraceId.set(traceId, controller);
      this.visibleWindowsByTraceId.set(
        traceId,
        normalizeTimeWindow(controller.getContext().visibleTimeWindow),
      );
      this.unsubscribeByTraceId.set(
        traceId,
        controller.subscribe((context) => this.observeControllerContext(traceId, context)),
      );
      this.propagateActiveTimeWindow();
      this.publish();
    }
    let detached = false;
    return () => {
      if (detached) {
        return;
      }
      detached = true;
      if (this.controllersByTraceId.get(traceId) === controller) {
        this.detachController(traceId);
        if (!this.disposed) {
          this.publish();
        }
      }
    };
  }

  /** Selects the trace whose subsequent local viewport changes drive synchronization. */
  setActiveTrace(traceId: string): TraceSmallMultiplesControllerSnapshot {
    this.assertActive();
    this.requireTrace(traceId);
    this.pendingAppliedWindowsByTraceId.delete(traceId);
    if (this.activeTraceId === traceId) {
      return this.snapshot;
    }
    this.activeTraceId = traceId;
    return this.publish();
  }

  /** Changes the time mapping used by subsequent synchronized viewport updates. */
  setAlignmentMode(
    alignmentMode: TraceSmallMultiplesAlignmentMode,
  ): TraceSmallMultiplesControllerSnapshot {
    this.assertActive();
    validateAlignmentMode(alignmentMode);
    if (alignmentMode === this.alignmentMode) {
      return this.snapshot;
    }
    this.alignmentMode = alignmentMode;
    this.propagateActiveTimeWindow();
    return this.publish();
  }

  /** Enables or disables propagation of viewport changes between attached viewers. */
  setViewportSynchronizationEnabled(enabled: boolean): TraceSmallMultiplesControllerSnapshot {
    this.assertActive();
    if (enabled === this.synchronizeViewports) {
      return this.snapshot;
    }
    this.synchronizeViewports = enabled;
    this.pendingAppliedWindowsByTraceId.clear();
    this.propagateActiveTimeWindow();
    return this.publish();
  }

  /** Fits every ready viewer to its own complete local trace bounds. */
  fitAllToTraceBounds(): TraceSmallMultiplesControllerSnapshot {
    this.assertActive();
    for (const trace of this.traces) {
      const controller = this.controllersByTraceId.get(trace.id);
      if (!controller) {
        continue;
      }
      const timeWindow = getFullTraceWindow(trace);
      this.pendingAppliedWindowsByTraceId.set(trace.id, timeWindow);
      const result = controller.fitTimeWindow(timeWindow.startTimeMs, timeWindow.endTimeMs);
      if (!result.ok) {
        this.pendingAppliedWindowsByTraceId.delete(trace.id);
      }
    }
    return this.snapshot;
  }

  /** Releases every attached viewer subscription. Disposal is idempotent. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const unsubscribe of this.unsubscribeByTraceId.values()) {
      unsubscribe();
    }
    this.unsubscribeByTraceId.clear();
    this.controllersByTraceId.clear();
    this.pendingAppliedWindowsByTraceId.clear();
    this.listeners.clear();
  }

  /** Records one attached viewer publication and propagates user-originated viewport changes. */
  private observeControllerContext(traceId: string, context: EmbeddedTraceContext): void {
    if (this.disposed || !this.controllersByTraceId.has(traceId)) {
      return;
    }
    const timeWindow = normalizeTimeWindow(context.visibleTimeWindow);
    const previousWindow = this.visibleWindowsByTraceId.get(traceId);
    this.visibleWindowsByTraceId.set(traceId, timeWindow);
    const pendingWindow = this.pendingAppliedWindowsByTraceId.get(traceId);
    const windowChanged = !areTimeWindowsEqual(previousWindow, timeWindow);
    const acknowledgedPendingWindow =
      pendingWindow != null && areTimeWindowsEqual(pendingWindow, timeWindow);
    if (acknowledgedPendingWindow) {
      this.pendingAppliedWindowsByTraceId.delete(traceId);
    }
    const originatedViewportChange =
      pendingWindow == null && windowChanged && this.activeTraceId === traceId;
    if (originatedViewportChange) {
      if (this.synchronizeViewports) {
        this.propagateTimeWindow(traceId, timeWindow);
      }
    }
    if (windowChanged) {
      this.publish();
    }
  }

  /** Reapplies the active trace window after synchronization settings change. */
  private propagateActiveTimeWindow(): void {
    if (!this.synchronizeViewports || this.activeTraceId == null) {
      return;
    }
    const timeWindow = this.visibleWindowsByTraceId.get(this.activeTraceId);
    if (timeWindow) {
      this.propagateTimeWindow(this.activeTraceId, timeWindow);
    }
  }

  /** Maps one source window into every other attached trace clock. */
  private propagateTimeWindow(
    sourceTraceId: string,
    sourceWindow: EmbeddedTraceVisibleTimeWindow,
  ): void {
    const source = this.requireTrace(sourceTraceId);
    for (const target of this.traces) {
      if (target.id === sourceTraceId) {
        continue;
      }
      const targetController = this.controllersByTraceId.get(target.id);
      if (!targetController) {
        continue;
      }
      const targetWindow = mapTraceSmallMultiplesTimeWindow({
        source,
        target,
        timeWindow: sourceWindow,
        alignmentMode: this.alignmentMode,
      });
      if (
        areTimeWindowsEqual(
          normalizeTimeWindow(targetController.getContext().visibleTimeWindow),
          targetWindow,
        )
      ) {
        continue;
      }
      this.pendingAppliedWindowsByTraceId.set(target.id, targetWindow);
      const result = targetController.fitTimeWindow(
        targetWindow.startTimeMs,
        targetWindow.endTimeMs,
      );
      if (!result.ok) {
        this.pendingAppliedWindowsByTraceId.delete(target.id);
      }
    }
  }

  /** Detaches one viewer subscription without publishing intermediate state. */
  private detachController(traceId: string): void {
    this.unsubscribeByTraceId.get(traceId)?.();
    this.unsubscribeByTraceId.delete(traceId);
    this.controllersByTraceId.delete(traceId);
    this.pendingAppliedWindowsByTraceId.delete(traceId);
  }

  /** Resolves one bounded trace input or rejects an unknown identity. */
  private requireTrace(traceId: string): TraceSmallMultipleInput {
    const trace = this.traces.find(({ id }) => id === traceId);
    if (!trace) {
      throw new Error(`Unknown trace small-multiple id: ${traceId}.`);
    }
    return trace;
  }

  /** Builds the immutable bounded snapshot from scalar coordinator state. */
  private buildSnapshot(): TraceSmallMultiplesControllerSnapshot {
    return {
      version: 1,
      revision: this.revision,
      traces: this.traces.map((trace) => ({
        ...trace,
        durationMs: trace.maxTimeMs - trace.minTimeMs,
        ready: this.controllersByTraceId.has(trace.id),
        visibleTimeWindow: this.visibleWindowsByTraceId.get(trace.id) ?? getFullTraceWindow(trace),
      })),
      activeTraceId: this.activeTraceId,
      alignmentMode: this.alignmentMode,
      synchronizeViewports: this.synchronizeViewports,
    };
  }

  /** Publishes the next immutable snapshot to current subscribers. */
  private publish(): TraceSmallMultiplesControllerSnapshot {
    this.revision += 1;
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
    return this.snapshot;
  }

  /** Rejects commands issued after disposal. */
  private assertActive(): void {
    if (this.disposed) {
      throw new Error('TraceSmallMultiplesController has been disposed.');
    }
  }
}

/** Validates, bounds, and defensively copies trace metadata. */
function normalizeTraceInputs(
  traces: readonly TraceSmallMultipleInput[],
): readonly TraceSmallMultipleInput[] {
  if (traces.length > MAX_TRACE_SMALL_MULTIPLES) {
    throw new Error(
      `Trace small multiples support at most ${MAX_TRACE_SMALL_MULTIPLES} traces, received ${traces.length}.`,
    );
  }
  const ids = new Set<string>();
  return traces.map((trace) => {
    validateTraceInput(trace);
    if (ids.has(trace.id)) {
      throw new Error(`Duplicate trace small-multiple id: ${trace.id}.`);
    }
    ids.add(trace.id);
    return { ...trace, label: trace.label.trim() };
  });
}

/** Validates one bounded trace metadata record. */
function validateTraceInput(trace: TraceSmallMultipleInput): void {
  if (typeof trace.id !== 'string' || trace.id.trim().length === 0) {
    throw new Error('Trace small-multiple ids must be non-empty strings.');
  }
  if (trace.id !== trace.id.trim()) {
    throw new Error('Trace small-multiple ids cannot have leading or trailing whitespace.');
  }
  if (typeof trace.label !== 'string' || trace.label.trim().length === 0) {
    throw new Error(`Trace small-multiple ${trace.id} must have a non-empty label.`);
  }
  if (!Number.isFinite(trace.minTimeMs) || !Number.isFinite(trace.maxTimeMs)) {
    throw new Error(`Trace small-multiple ${trace.id} bounds must be finite.`);
  }
  if (trace.maxTimeMs < trace.minTimeMs) {
    throw new Error(`Trace small-multiple ${trace.id} bounds must be ordered.`);
  }
}

/** Validates one supported cross-trace time mapping. */
function validateAlignmentMode(alignmentMode: TraceSmallMultiplesAlignmentMode): void {
  if (alignmentMode !== 'absolute' && alignmentMode !== 'starts' && alignmentMode !== 'bounds') {
    throw new Error(`Unsupported trace small-multiples alignment mode: ${String(alignmentMode)}.`);
  }
}

/** Returns a finite positive-width window covering one trace. */
function getFullTraceWindow(trace: TraceSmallMultipleInput): EmbeddedTraceVisibleTimeWindow {
  return trace.maxTimeMs > trace.minTimeMs
    ? { startTimeMs: trace.minTimeMs, endTimeMs: trace.maxTimeMs }
    : { startTimeMs: trace.minTimeMs, endTimeMs: trace.minTimeMs + 1 };
}

/** Normalizes a finite window into ascending positive-width bounds. */
function normalizeTimeWindow(
  timeWindow: EmbeddedTraceVisibleTimeWindow,
): EmbeddedTraceVisibleTimeWindow {
  if (!Number.isFinite(timeWindow.startTimeMs) || !Number.isFinite(timeWindow.endTimeMs)) {
    throw new Error('Trace small-multiples visible windows must be finite.');
  }
  const startTimeMs = Math.min(timeWindow.startTimeMs, timeWindow.endTimeMs);
  const endTimeMs = Math.max(timeWindow.startTimeMs, timeWindow.endTimeMs);
  return endTimeMs > startTimeMs
    ? { startTimeMs, endTimeMs }
    : { startTimeMs, endTimeMs: startTimeMs + 1 };
}

/** Compares two bounded trace lists without creating a serialized reuse key. */
function areTraceInputsEqual(
  left: readonly TraceSmallMultipleInput[],
  right: readonly TraceSmallMultipleInput[],
): boolean {
  return (
    left.length === right.length &&
    left.every((trace, index) => {
      const candidate = right[index];
      return (
        candidate != null &&
        trace.id === candidate.id &&
        trace.label === candidate.label &&
        trace.minTimeMs === candidate.minTimeMs &&
        trace.maxTimeMs === candidate.maxTimeMs
      );
    })
  );
}

/** Compares viewport bounds with tolerance for renderer round trips. */
function areTimeWindowsEqual(
  left: EmbeddedTraceVisibleTimeWindow | undefined,
  right: EmbeddedTraceVisibleTimeWindow,
): boolean {
  return (
    left != null &&
    Math.abs(left.startTimeMs - right.startTimeMs) <= 1e-6 &&
    Math.abs(left.endTimeMs - right.endTimeMs) <= 1e-6
  );
}
