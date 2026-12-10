import { TraceEngine } from './trace-engine';

import type { TraceEngineInputs } from './trace-engine';
import type { TraceStreamPublishedSnapshot, TraceStreamSession } from '../trace-stream-session';

/** Public immutable snapshot type returned by the mounted trace engine. */
export type TraceStreamEngineSnapshot = ReturnType<TraceEngine['getSnapshot']>;

/** Context passed to the host when a streamed graph is synchronized into its mounted engine. */
export type TraceStreamEngineInputsContext = {
  /** Newly published immutable stream snapshot. */
  readonly streamSnapshot: TraceStreamPublishedSnapshot;
  /** Previous mounted engine snapshot, or `null` before the first stream publication. */
  readonly previousEngineSnapshot: TraceStreamEngineSnapshot | null;
};

/** Options for binding one live stream session to one persistent trace engine. */
export type TraceStreamEngineControllerOptions = {
  /** Stream session whose immutable graph generations should be mounted. */
  readonly session: TraceStreamSession;
  /** Builds durable engine inputs for each published stream generation. */
  readonly getInputs: (context: TraceStreamEngineInputsContext) => TraceEngineInputs;
};

/** Immutable state published by a streamed-engine controller. */
export type TraceStreamEngineControllerSnapshot = {
  /** Monotonic graph generation; zero means that the stream has not published yet. */
  readonly generation: number;
  /** Sequence of the mounted stream snapshot, or `null` before the first publication. */
  readonly streamSequence: number | null;
  /** Persistent mounted engine, or `null` before the first publication. */
  readonly engine: TraceEngine | null;
  /** Current immutable engine snapshot, or `null` before the first publication. */
  readonly engineSnapshot: TraceStreamEngineSnapshot | null;
};

/** Listener notified after a stream generation or mounted-engine interaction changes. */
export type TraceStreamEngineControllerListener = (
  snapshot: TraceStreamEngineControllerSnapshot,
) => void;

/** Persistent engine binding for one incremental trace stream. */
export type TraceStreamEngineController = {
  /** Reads the latest immutable controller snapshot. */
  getSnapshot: () => TraceStreamEngineControllerSnapshot;
  /** Reads the persistent engine instance when the stream has published at least once. */
  getEngine: () => TraceEngine | null;
  /** Rebuilds host-owned engine inputs against the latest stream snapshot. */
  refresh: () => TraceStreamEngineControllerSnapshot;
  /** Subscribes to stream-generation and mounted-engine interaction changes. */
  subscribe: (listener: TraceStreamEngineControllerListener) => () => void;
  /** Detaches the controller from its session. The session remains owned by the caller. */
  close: () => void;
};

/**
 * Binds a live trace session to one persistent {@link TraceEngine}.
 *
 * Published graphs replace only the engine's durable graph input. When the host omits
 * `selectedSpanRefs`, the controller carries the engine-owned selection into the next graph
 * generation so stable streamed refs remain selected while new data arrives.
 */
export function createTraceStreamEngineController(
  options: TraceStreamEngineControllerOptions,
): TraceStreamEngineController {
  let engine: TraceEngine | null = null;
  let generation = 0;
  let streamSnapshot: TraceStreamPublishedSnapshot | null = null;
  let closed = false;
  let isSynchronizingEngine = false;
  let unsubscribeEngine: (() => void) | null = null;
  const listeners = new Set<TraceStreamEngineControllerListener>();
  let controllerSnapshot: TraceStreamEngineControllerSnapshot = {
    generation,
    streamSequence: null,
    engine,
    engineSnapshot: null,
  };

  /** Reads the referentially stable public controller snapshot. */
  const getSnapshot = (): TraceStreamEngineControllerSnapshot => controllerSnapshot;

  /** Publishes the latest mounted engine state to controller listeners. */
  const publishControllerSnapshot = (): void => {
    controllerSnapshot = {
      generation,
      streamSequence: streamSnapshot?.sequence ?? null,
      engine,
      engineSnapshot: engine?.getSnapshot() ?? null,
    };
    listeners.forEach((listener) => listener(controllerSnapshot));
  };

  /** Subscribes once to engine-owned interactions after the engine is created. */
  const subscribeToEngine = (): void => {
    if (!engine || unsubscribeEngine) {
      return;
    }
    unsubscribeEngine = engine.subscribe(() => {
      if (!closed && !isSynchronizingEngine) {
        publishControllerSnapshot();
      }
    });
  };

  /** Synchronizes one published stream graph into the persistent engine. */
  const syncStreamSnapshot = (nextStreamSnapshot: TraceStreamPublishedSnapshot): void => {
    if (closed) {
      return;
    }
    const previousEngineSnapshot = engine?.getSnapshot() ?? null;
    const requestedInputs = options.getInputs({
      streamSnapshot: nextStreamSnapshot,
      previousEngineSnapshot,
    });
    const nextInputs: TraceEngineInputs = {
      ...requestedInputs,
      traceGraph: nextStreamSnapshot.traceGraph,
      selectedSpanRefs:
        requestedInputs.selectedSpanRefs ?? previousEngineSnapshot?.selectedSpanRefs,
    };

    if (engine) {
      isSynchronizingEngine = true;
      try {
        engine.sync(nextInputs);
      } finally {
        isSynchronizingEngine = false;
      }
    } else {
      engine = new TraceEngine(nextInputs);
      subscribeToEngine();
    }
    streamSnapshot = nextStreamSnapshot;
    generation += 1;
    publishControllerSnapshot();
  };

  const unsubscribeSession = options.session.subscribe(syncStreamSnapshot);

  return {
    getSnapshot,
    getEngine: () => engine,
    refresh: () => {
      if (closed) {
        throw new Error('TraceStreamEngineController has already been closed.');
      }
      if (!streamSnapshot) {
        return getSnapshot();
      }
      const previousRevision = engine?.getSnapshot().revision ?? null;
      const requestedInputs = options.getInputs({
        streamSnapshot,
        previousEngineSnapshot: engine?.getSnapshot() ?? null,
      });
      const nextInputs: TraceEngineInputs = {
        ...requestedInputs,
        traceGraph: streamSnapshot.traceGraph,
        selectedSpanRefs: requestedInputs.selectedSpanRefs ?? engine?.getSelectedSpanRefs(),
      };
      if (engine) {
        isSynchronizingEngine = true;
        try {
          engine.sync(nextInputs);
        } finally {
          isSynchronizingEngine = false;
        }
      } else {
        engine = new TraceEngine(nextInputs);
        subscribeToEngine();
      }
      if (engine.getSnapshot().revision !== previousRevision) {
        publishControllerSnapshot();
      }
      return getSnapshot();
    },
    subscribe: (listener) => {
      if (closed) {
        throw new Error('TraceStreamEngineController has already been closed.');
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      unsubscribeSession();
      unsubscribeEngine?.();
      unsubscribeEngine = null;
      listeners.clear();
    },
  };
}
