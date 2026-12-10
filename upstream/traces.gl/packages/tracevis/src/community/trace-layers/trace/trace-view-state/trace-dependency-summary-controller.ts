import { buildTraceDependencySummary } from '../trace-graph/trace-dependency-summary';

import type { TraceDependencySummary } from '../trace-graph/trace-dependency-summary';
import type {
  TraceDependencyTraversalController,
  TraceDependencyTraversalControllerSnapshot,
} from './trace-dependency-traversal-controller';

/** Immutable dependency summary published to external-store consumers. */
export type TraceDependencySummaryControllerSnapshot = {
  /** Current summary of the traversal controller's bounded selected-span projection. */
  readonly summary: TraceDependencySummary;
};

/** Construction options for one traversal-backed dependency summary controller. */
export type TraceDependencySummaryControllerOptions = {
  /** Controller that owns bounded dependency traversal and selected-span synchronization. */
  readonly traversalController: TraceDependencyTraversalController;
};

/** Subscriber notified after a dependency summary controller publishes a replacement result. */
export type TraceDependencySummaryControllerListener = () => void;

/** Computes summaries only when the prepared traversal snapshot identity changes. */
export class TraceDependencySummaryController {
  /** Controller that owns the bounded input projection. */
  private readonly traversalController: TraceDependencyTraversalController;
  /** Traversal snapshot identity used by the current summary. */
  private traversalSnapshot: TraceDependencyTraversalControllerSnapshot;
  /** Current immutable external-store snapshot. */
  private snapshot: TraceDependencySummaryControllerSnapshot;
  /** Active snapshot subscribers. */
  private readonly listeners = new Set<TraceDependencySummaryControllerListener>();
  /** Unsubscribes the controller from traversal publications. */
  private unsubscribeTraversal: () => void;
  /** Whether disposal has already completed. */
  private disposed = false;

  /** Creates a controller and summarizes the current bounded projection exactly once. */
  constructor(options: TraceDependencySummaryControllerOptions) {
    this.traversalController = options.traversalController;
    this.traversalSnapshot = options.traversalController.getSnapshot();
    this.snapshot = this.buildSnapshot(this.traversalSnapshot);
    this.unsubscribeTraversal = options.traversalController.subscribe(() =>
      this.syncFromTraversal(),
    );
  }

  /** Returns the current immutable snapshot for external-store consumers. */
  getSnapshot(): TraceDependencySummaryControllerSnapshot {
    return this.snapshot;
  }

  /** Subscribes to snapshot changes and returns an idempotent unsubscribe callback. */
  subscribe(listener: TraceDependencySummaryControllerListener): () => void {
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

  /** Builds one immutable summary snapshot from prepared traversal data. */
  private buildSnapshot(
    traversalSnapshot: TraceDependencyTraversalControllerSnapshot,
  ): TraceDependencySummaryControllerSnapshot {
    return {
      summary: buildTraceDependencySummary({ projection: traversalSnapshot.projection }),
    };
  }
}
