import {
  decodeChromeTraceArrowSource,
  readChromeTraceArrowSourceMetadata,
} from './loaders/chrome-trace-loader/chrome-trace-arrow-adapter';
import { parseChromeTraceToArrowRecordBatches } from './loaders/chrome-trace-loader/chrome-trace-arrow-parser';
import { createChromeTraceIncrementalParser } from './chrome-trace-incremental-parser';

import type { ChromeTraceArrowSourceItem } from './loaders/chrome-trace-loader/chrome-trace-arrow-adapter';
import type { ChromeTraceArrowParseOptions } from './loaders/chrome-trace-loader/chrome-trace-arrow-parser';
import type { ChromeTraceEventSchema } from './loaders/chrome-trace-loader/chrome-trace-schema';
import type { ChromeTraceParseOptions } from './loaders/chrome-trace-loader/parse-chrome-trace';
import type { BuildChromeTraceRanksOptions } from './trace-chrome/build-trace-graph-from-chrome-trace';
import type {
  TraceStreamChunk,
  TraceStreamPublishedSnapshot,
  TraceStreamSession,
} from './trace-stream-session';
import type {
  ChromeTraceIncrementalParser,
  ChromeTraceIncrementalParserBudgetLimits,
} from './chrome-trace-incremental-parser';

export type { ChromeTraceArrowSourceItem };

/** One item yielded by a parsed Chrome-event async stream. */
export type ChromeTraceEventStreamItem =
  ChromeTraceEventSchema | ReadonlyArray<ChromeTraceEventSchema>;

/** Shared options for Chrome streaming ingestion helpers. */
export type ChromeTraceStreamOptions = ChromeTraceParseOptions &
  BuildChromeTraceRanksOptions &
  ChromeTraceArrowParseOptions & {
    /** Human-readable trace name used in published replacement snapshots. */
    name?: string;
    /** Explicit display time unit for streamed events when top-level metadata is absent. */
    displayTimeUnit?: string;
    /** Explicit top-level metadata for streamed events when file metadata is absent. */
    metadata?: Record<string, unknown>;
    /** Event count threshold that triggers one delta publish while consuming a stream. */
    publishEveryEvents?: number;
    /** Partial retained-state budget passed to the incremental Chrome Trace parser. */
    parserBudget?: Partial<ChromeTraceIncrementalParserBudgetLimits>;
  };

/**
 * Builds normalized delta chunks from a parsed Chrome Trace event stream.
 */
export async function* streamChromeTraceEventChunks(
  source: AsyncIterable<ChromeTraceEventStreamItem>,
  options: ChromeTraceStreamOptions = {},
): AsyncIterable<TraceStreamChunk> {
  const state = createChromeTraceStreamState(options);

  for await (const item of source) {
    const events = Array.isArray(item) ? item : [item];
    state.parser.push(events);
    state.eventsSincePublish += events.length;
    if (state.eventsSincePublish >= state.publishEveryEvents) {
      const chunk = flushChromeTraceStreamState(state);
      if (chunk) {
        yield chunk;
      }
    }
  }

  const finalChunk = flushChromeTraceStreamState(state);
  if (finalChunk) {
    yield finalChunk;
  }
}

/**
 * Builds normalized delta chunks from an Arrow-backed Chrome trace event stream.
 */
export async function* streamChromeTraceArrowChunks(
  source: AsyncIterable<ChromeTraceArrowSourceItem>,
  options: ChromeTraceStreamOptions = {},
): AsyncIterable<TraceStreamChunk> {
  const state = createChromeTraceStreamState(options);

  for await (const item of source) {
    const metadata = readChromeTraceArrowSourceMetadata(item);
    if (metadata.displayTimeUnit) {
      state.parser.setDisplayTimeUnit(metadata.displayTimeUnit);
    }
    const events = decodeChromeTraceArrowSource(item);
    state.parser.push(events);
    state.eventsSincePublish += events.length;

    if (state.eventsSincePublish >= state.publishEveryEvents) {
      const chunk = flushChromeTraceStreamState(state);
      if (chunk) {
        yield chunk;
      }
    }
  }

  const finalChunk = flushChromeTraceStreamState(state);
  if (finalChunk) {
    yield finalChunk;
  }
}

/**
 * Builds replacement chunks from a chunked Chrome Trace JSON file stream.
 */
export async function* streamChromeTraceFileChunks(
  source: AsyncIterable<string | ArrayBufferLike | ArrayBufferView>,
  options: ChromeTraceStreamOptions = {},
): AsyncIterable<TraceStreamChunk> {
  const arrowSource = parseChromeTraceToArrowRecordBatches(source, {
    batchSize: options.batchSize,
    maxLength: options.maxLength,
  });
  if (options.displayTimeUnit) {
    yield* streamChromeTraceArrowChunks(arrowSource, options);
    return;
  }

  yield* streamChromeTraceFileArrowChunksWithDeferredTimeUnit(arrowSource, options);
}

/**
 * Consume a parsed Chrome Trace event stream into one existing live trace session.
 */
export async function consumeChromeTraceEventStream(
  session: TraceStreamSession,
  source: AsyncIterable<ChromeTraceEventStreamItem>,
  options: ChromeTraceStreamOptions = {},
): Promise<TraceStreamPublishedSnapshot | null> {
  let latestSnapshot: TraceStreamPublishedSnapshot | null = null;
  for await (const chunk of streamChromeTraceEventChunks(source, options)) {
    session.applyChunk(chunk);
    latestSnapshot = session.publishSnapshot() ?? latestSnapshot;
  }
  return latestSnapshot ?? session.publishSnapshot();
}

/**
 * Consume an Arrow-backed Chrome Trace stream into one existing live trace session.
 */
export async function consumeChromeTraceArrowStream(
  session: TraceStreamSession,
  source: AsyncIterable<ChromeTraceArrowSourceItem>,
  options: ChromeTraceStreamOptions = {},
): Promise<TraceStreamPublishedSnapshot | null> {
  let latestSnapshot: TraceStreamPublishedSnapshot | null = null;
  for await (const chunk of streamChromeTraceArrowChunks(source, options)) {
    session.applyChunk(chunk);
    latestSnapshot = session.publishSnapshot() ?? latestSnapshot;
  }
  return latestSnapshot ?? session.publishSnapshot();
}

/**
 * Consume a chunked Chrome Trace JSON file stream into one existing live trace session.
 */
export async function consumeChromeTraceFileStream(
  session: TraceStreamSession,
  source: AsyncIterable<string | ArrayBufferLike | ArrayBufferView>,
  options: ChromeTraceStreamOptions = {},
): Promise<TraceStreamPublishedSnapshot | null> {
  let latestSnapshot: TraceStreamPublishedSnapshot | null = null;
  for await (const chunk of streamChromeTraceFileChunks(source, options)) {
    session.applyChunk(chunk);
    latestSnapshot = session.publishSnapshot() ?? latestSnapshot;
  }
  return latestSnapshot ?? session.publishSnapshot();
}

type ChromeTraceStreamState = {
  /** Stateful parser that does not retain raw source events. */
  parser: ChromeTraceIncrementalParser;
  /** Event count threshold for delta publishes. */
  publishEveryEvents: number;
  /** Number of events added since the previous delta publish. */
  eventsSincePublish: number;
};

/**
 * Creates one bounded state object used by the Chrome streaming helpers.
 */
function createChromeTraceStreamState(options: ChromeTraceStreamOptions): ChromeTraceStreamState {
  return {
    parser: createChromeTraceIncrementalParser({
      name: options.name,
      displayTimeUnit: options.displayTimeUnit,
      waitMode: options.waitMode,
      processColors: options.processColors,
      budget: options.parserBudget,
    }),
    publishEveryEvents: normalizeChromeTracePublishEveryEvents(options.publishEveryEvents),
    eventsSincePublish: 0,
  };
}

/**
 * Defers file events until their root time unit is known, then resumes incremental publication.
 *
 * Chrome Trace permits `displayTimeUnit` after `traceEvents`. A file without an explicit caller
 * override therefore cannot safely publish timestamped rows until the parser observes that trailing
 * metadata or reaches end-of-file and applies the Chrome default.
 */
async function* streamChromeTraceFileArrowChunksWithDeferredTimeUnit(
  source: AsyncIterable<ChromeTraceArrowSourceItem>,
  options: ChromeTraceStreamOptions,
): AsyncIterable<TraceStreamChunk> {
  let state: ChromeTraceStreamState | null = null;
  let deferredEvents: ChromeTraceEventSchema[] = [];

  for await (const item of source) {
    const metadata = readChromeTraceArrowSourceMetadata(item);
    const events = decodeChromeTraceArrowSource(item);
    if (!state) {
      deferredEvents.push(...events);
      if (!metadata.displayTimeUnit) {
        continue;
      }
      state = createChromeTraceStreamState({
        ...options,
        displayTimeUnit: metadata.displayTimeUnit,
      });
      state.parser.push(deferredEvents);
      state.eventsSincePublish += deferredEvents.length;
      deferredEvents = [];
    } else {
      state.parser.push(events);
      state.eventsSincePublish += events.length;
    }

    if (state.eventsSincePublish >= state.publishEveryEvents) {
      const chunk = flushChromeTraceStreamState(state);
      if (chunk) {
        yield chunk;
      }
    }
  }

  if (!state) {
    state = createChromeTraceStreamState(options);
    state.parser.push(deferredEvents);
    state.eventsSincePublish += deferredEvents.length;
  }
  const finalChunk = flushChromeTraceStreamState(state);
  if (finalChunk) {
    yield finalChunk;
  }
}

/**
 * Flushes one normalized delta chunk from bounded parser state.
 */
function flushChromeTraceStreamState(state: ChromeTraceStreamState): TraceStreamChunk | null {
  const chunk = state.parser.flush();
  state.eventsSincePublish = 0;
  return chunk;
}

/**
 * Normalize the incremental publish threshold for Chrome streaming.
 */
function normalizeChromeTracePublishEveryEvents(publishEveryEvents: number | undefined): number {
  if (
    publishEveryEvents == null ||
    !Number.isFinite(publishEveryEvents) ||
    publishEveryEvents <= 0
  ) {
    return 256;
  }
  return Math.max(1, Math.floor(publishEveryEvents));
}
