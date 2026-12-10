import {
  buildTraceSpanTreeProjection,
  createInitialTraceSpanTreeState,
  pruneTraceSpanTreeState,
  reduceTraceSpanTreeState,
} from './trace-span-tree';

import type { TraceGraph } from './trace-graph';
import type {
  TraceSpanTreeAction,
  TraceSpanTreeCompleteTimeWindow,
  TraceSpanTreeProjection,
  TraceSpanTreeState,
} from './trace-span-tree';
import type { SpanRef } from './trace-types';

/** Immutable state published by one application-independent Span Tree controller. */
export type TraceSpanTreeControllerSnapshot = {
  /** Current graph-independent tree interaction state. */
  readonly state: TraceSpanTreeState;
  /** Current bounded row projection prepared outside React rendering. */
  readonly projection: TraceSpanTreeProjection;
};

/** Construction options for a reusable Span Tree controller. */
export type TraceSpanTreeControllerOptions = {
  /** Loaded trace graph projected by this controller. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Optional initial visible root. */
  readonly rootSpanRef?: SpanRef | null;
  /** Optional independent minimum displayed duration in milliseconds. */
  readonly minDurationMs?: number;
  /** Optional maximum projected row count including the truncation sentinel. */
  readonly maxRows?: number;
  /** Optional complete loaded interval used for conservative untracked rows. */
  readonly completeTimeWindow?: TraceSpanTreeCompleteTimeWindow | null;
};

/** Subscriber notified after a Span Tree controller publishes a new snapshot. */
export type TraceSpanTreeControllerListener = () => void;

/**
 * Owns bounded Span Tree interaction state and prepares immutable projections for UI consumers.
 */
export class TraceSpanTreeController {
  /** Current loaded graph. */
  private traceGraph: Readonly<TraceGraph>;
  /** Maximum rows retained by one projection. */
  private readonly maxRows: number | undefined;
  /** Trusted complete interval used for optional untracked timing rows. */
  private readonly completeTimeWindow: TraceSpanTreeCompleteTimeWindow | null;
  /** Current immutable state and projection. */
  private snapshot: TraceSpanTreeControllerSnapshot;
  /** Active snapshot subscribers. */
  private readonly listeners = new Set<TraceSpanTreeControllerListener>();

  /** Creates one controller and prepares its initial projection exactly once. */
  constructor(options: TraceSpanTreeControllerOptions) {
    this.traceGraph = options.traceGraph;
    this.maxRows = options.maxRows;
    this.completeTimeWindow = options.completeTimeWindow ?? null;
    let state = createInitialTraceSpanTreeState(options.minDurationMs);
    if (options.rootSpanRef != null && options.traceGraph.isSpanVisible(options.rootSpanRef)) {
      state = reduceTraceSpanTreeState(state, {
        type: 'set-root',
        spanRef: options.rootSpanRef,
      });
    }
    this.snapshot = this.buildSnapshot(state);
  }

  /** Returns the current immutable snapshot for external-store consumers. */
  getSnapshot(): TraceSpanTreeControllerSnapshot {
    return this.snapshot;
  }

  /** Subscribes to snapshot changes and returns an idempotent unsubscribe callback. */
  subscribe(listener: TraceSpanTreeControllerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Replaces the loaded graph, prunes stale refs, and prepares one replacement projection.
   */
  syncTraceGraph(traceGraph: Readonly<TraceGraph>): void {
    if (traceGraph === this.traceGraph) {
      return;
    }
    this.traceGraph = traceGraph;
    this.publish(pruneTraceSpanTreeState(traceGraph, this.snapshot.state));
  }

  /** Applies one shared tree action and prepares a replacement projection when state changes. */
  dispatch(action: TraceSpanTreeAction): void {
    const state = reduceTraceSpanTreeState(this.snapshot.state, action);
    if (state !== this.snapshot.state) {
      this.publish(state);
    }
  }

  /** Builds one immutable controller snapshot from the current graph and state. */
  private buildSnapshot(state: TraceSpanTreeState): TraceSpanTreeControllerSnapshot {
    return {
      state,
      projection: buildTraceSpanTreeProjection({
        traceGraph: this.traceGraph,
        state,
        maxRows: this.maxRows,
        completeTimeWindow: this.completeTimeWindow,
      }),
    };
  }

  /** Publishes one prepared snapshot to all current subscribers. */
  private publish(state: TraceSpanTreeState): void {
    this.snapshot = this.buildSnapshot(state);
    for (const listener of this.listeners) {
      listener();
    }
  }
}
