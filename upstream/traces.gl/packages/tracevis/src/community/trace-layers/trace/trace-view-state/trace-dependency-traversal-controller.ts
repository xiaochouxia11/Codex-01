import {
  buildTraceDependencyTraversalProjection,
  DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_DEPTH,
} from '../trace-graph/trace-dependency-traversal';

import type {
  TraceDependencyTraversalProjection,
  TraceDependencyTraversalProjectionOptions,
} from '../trace-graph/trace-dependency-traversal';
import type { TraceGraph } from '../trace-graph/trace-graph';
import type { SpanRef } from '../trace-graph/trace-types';
import type { TraceEngine } from './trace-engine';

/** User-adjustable state owned by one dependency traversal controller. */
export type TraceDependencyTraversalControllerState = {
  /** Maximum dependency hops retained in each direction. */
  readonly maxDepth: number;
};

/** State transitions accepted by a dependency traversal controller. */
export type TraceDependencyTraversalControllerAction = {
  /** Replaces the maximum traversal depth. */
  readonly type: 'set-max-depth';
  /** Requested positive traversal depth. */
  readonly maxDepth: number;
};

/** Immutable state and prepared projection published to UI consumers. */
export type TraceDependencyTraversalControllerSnapshot = {
  /** Current normalized user-adjustable state. */
  readonly state: TraceDependencyTraversalControllerState;
  /** Bounded projection for the engine's primary selected span. */
  readonly projection: TraceDependencyTraversalProjection;
};

/** Construction options for one engine-backed traversal controller. */
export type TraceDependencyTraversalControllerOptions = {
  /** Mounted engine that owns the graph and primary selection. */
  readonly engine: TraceEngine;
  /** Initial maximum dependency depth. */
  readonly maxDepth?: number;
  /** Fixed maximum related spans retained in each direction. */
  readonly maxSpans?: number;
  /** Fixed maximum dependency edges retained in each direction. */
  readonly maxDependencies?: number;
  /** Optional case-insensitive dependency labels accepted by the traversal. */
  readonly dependencyKeywords?: readonly string[];
};

/** Subscriber notified after a controller publishes a replacement snapshot. */
export type TraceDependencyTraversalControllerListener = () => void;

/**
 * Tracks one engine's primary selection and prepares bounded traversal data outside React renders.
 */
export class TraceDependencyTraversalController {
  /** Mounted engine that owns the current graph and selection. */
  private readonly engine: TraceEngine;
  /** Fixed output and work options retained for every projection. */
  private readonly projectionOptions: Pick<
    TraceDependencyTraversalProjectionOptions,
    'maxSpans' | 'maxDependencies' | 'dependencyKeywords'
  >;
  /** Graph identity used to avoid repeated preparation on unrelated engine updates. */
  private traceGraph: Readonly<TraceGraph>;
  /** Primary selected span used by the current projection. */
  private originSpanRef: SpanRef | null;
  /** Current immutable controller snapshot. */
  private snapshot: TraceDependencyTraversalControllerSnapshot;
  /** Active snapshot subscribers. */
  private readonly listeners = new Set<TraceDependencyTraversalControllerListener>();
  /** Unsubscribes the controller from its mounted engine. */
  private unsubscribeEngine: () => void;
  /** Whether disposal has already completed. */
  private disposed = false;

  /** Creates a controller and prepares its first selected-span projection exactly once. */
  constructor(options: TraceDependencyTraversalControllerOptions) {
    this.engine = options.engine;
    this.projectionOptions = {
      maxSpans: options.maxSpans,
      maxDependencies: options.maxDependencies,
      dependencyKeywords: options.dependencyKeywords,
    };
    const engineSnapshot = options.engine.getSnapshot();
    this.traceGraph = engineSnapshot.primaryTraceGraph;
    this.originSpanRef = engineSnapshot.selectedSpanRefs[0] ?? null;
    this.snapshot = this.buildSnapshot({
      maxDepth: options.maxDepth ?? DEFAULT_TRACE_DEPENDENCY_TRAVERSAL_MAX_DEPTH,
    });
    this.unsubscribeEngine = options.engine.subscribe(() => this.syncFromEngine());
  }

  /** Returns the current immutable snapshot for external-store consumers. */
  getSnapshot(): TraceDependencyTraversalControllerSnapshot {
    return this.snapshot;
  }

  /** Subscribes to snapshot changes and returns an idempotent unsubscribe callback. */
  subscribe(listener: TraceDependencyTraversalControllerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Applies one controller action and prepares a replacement projection when state changes. */
  dispatch(action: TraceDependencyTraversalControllerAction): void {
    if (this.disposed) {
      return;
    }
    const nextSnapshot = this.buildSnapshot({ maxDepth: action.maxDepth });
    if (nextSnapshot.state.maxDepth !== this.snapshot.state.maxDepth) {
      this.publish(nextSnapshot);
    }
  }

  /** Releases the engine subscription and every UI listener. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribeEngine();
    this.unsubscribeEngine = () => undefined;
    this.listeners.clear();
  }

  /** Rebuilds only when the engine changes graph identity or primary selected span. */
  private syncFromEngine(): void {
    if (this.disposed) {
      return;
    }
    const engineSnapshot = this.engine.getSnapshot();
    const traceGraph = engineSnapshot.primaryTraceGraph;
    const originSpanRef = engineSnapshot.selectedSpanRefs[0] ?? null;
    if (traceGraph === this.traceGraph && originSpanRef === this.originSpanRef) {
      return;
    }
    this.traceGraph = traceGraph;
    this.originSpanRef = originSpanRef;
    this.publish(this.buildSnapshot(this.snapshot.state));
  }

  /** Builds one immutable snapshot from current engine identity and controller state. */
  private buildSnapshot(
    state: TraceDependencyTraversalControllerState,
  ): TraceDependencyTraversalControllerSnapshot {
    const projection = buildTraceDependencyTraversalProjection({
      traceGraph: this.traceGraph,
      originSpanRef: this.originSpanRef,
      maxDepth: state.maxDepth,
      ...this.projectionOptions,
    });
    return {
      state: { maxDepth: projection.limits.maxDepth },
      projection,
    };
  }

  /** Publishes one prepared replacement snapshot. */
  private publish(snapshot: TraceDependencyTraversalControllerSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) {
      listener();
    }
  }
}
