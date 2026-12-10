import { buildTraceCriticalPathAnalysis } from '../trace-graph/trace-critical-path-analysis';

import type {
  TraceCriticalPathAnalysis,
  TraceCriticalPathSemantics,
} from '../trace-graph/trace-critical-path-analysis';
import type {
  TraceDependencyTraversalController,
  TraceDependencyTraversalControllerSnapshot,
} from './trace-dependency-traversal-controller';

/** Immutable critical-path analysis published to external-store consumers. */
export type TraceCriticalPathControllerSnapshot = {
  /** Current analysis of the traversal controller's bounded selected-span projection. */
  readonly analysis: TraceCriticalPathAnalysis;
};

/** Construction options for one traversal-backed critical-path controller. */
export type TraceCriticalPathControllerOptions = {
  /** Controller that owns bounded dependency traversal and selected-span synchronization. */
  readonly traversalController: TraceDependencyTraversalController;
  /** Optional fixed adapter-defined eligibility and weighting semantics. */
  readonly semantics?: TraceCriticalPathSemantics;
};

/** Subscriber notified after a critical-path controller publishes replacement analysis. */
export type TraceCriticalPathControllerListener = () => void;

/**
 * Computes critical-path analysis only when its prepared traversal snapshot identity changes.
 */
export class TraceCriticalPathController {
  /** Controller that owns the bounded input projection. */
  private readonly traversalController: TraceDependencyTraversalController;
  /** Fixed adapter semantics retained for the controller lifetime. */
  private readonly semantics: TraceCriticalPathSemantics | undefined;
  /** Traversal snapshot identity used by the current analysis. */
  private traversalSnapshot: TraceDependencyTraversalControllerSnapshot;
  /** Current immutable external-store snapshot. */
  private snapshot: TraceCriticalPathControllerSnapshot;
  /** Active snapshot subscribers. */
  private readonly listeners = new Set<TraceCriticalPathControllerListener>();
  /** Unsubscribes the controller from traversal publications. */
  private unsubscribeTraversal: () => void;
  /** Whether disposal has already completed. */
  private disposed = false;

  /** Creates a controller and analyzes the current bounded projection exactly once. */
  constructor(options: TraceCriticalPathControllerOptions) {
    this.traversalController = options.traversalController;
    this.semantics = options.semantics;
    this.traversalSnapshot = options.traversalController.getSnapshot();
    this.snapshot = this.buildSnapshot(this.traversalSnapshot);
    this.unsubscribeTraversal = options.traversalController.subscribe(() =>
      this.syncFromTraversal(),
    );
  }

  /** Returns the current immutable snapshot for external-store consumers. */
  getSnapshot(): TraceCriticalPathControllerSnapshot {
    return this.snapshot;
  }

  /** Subscribes to snapshot changes and returns an idempotent unsubscribe callback. */
  subscribe(listener: TraceCriticalPathControllerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Releases the traversal subscription and every UI listener. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribeTraversal();
    this.unsubscribeTraversal = () => undefined;
    this.listeners.clear();
  }

  /** Rebuilds only after the traversal controller publishes a replacement snapshot. */
  private syncFromTraversal(): void {
    if (this.disposed) {
      return;
    }
    const traversalSnapshot = this.traversalController.getSnapshot();
    if (traversalSnapshot === this.traversalSnapshot) {
      return;
    }
    this.traversalSnapshot = traversalSnapshot;
    this.snapshot = this.buildSnapshot(traversalSnapshot);
    for (const listener of this.listeners) {
      listener();
    }
  }

  /** Builds one immutable analysis snapshot from prepared traversal data. */
  private buildSnapshot(
    traversalSnapshot: TraceDependencyTraversalControllerSnapshot,
  ): TraceCriticalPathControllerSnapshot {
    return {
      analysis: buildTraceCriticalPathAnalysis({
        projection: traversalSnapshot.projection,
        semantics: this.semantics,
      }),
    };
  }
}
