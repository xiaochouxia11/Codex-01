import { getTraceSpanCardModel } from '../trace-graph/build-trace-span-card-data';

import type { TraceSpanCardDependencyEntry } from '../trace-graph/build-trace-span-card-data';
import type { TraceGraph } from '../trace-graph/trace-graph';
import type { SpanRef, TraceDependency, TraceSpanTiming } from '../trace-graph/trace-types';

/** Maximum serialized size of a selected-span context payload. */
export const MAX_TRACE_SPAN_CONTEXT_LENGTH = 64 * 1024;
/** Maximum immediate dependencies retained in each direction. */
export const MAX_TRACE_SPAN_CONTEXT_DEPENDENCIES = 16;

/** JSON-only value accepted by the portable selected-span context contract. */
export type TraceSpanContextJsonValue =
  | null
  | boolean
  | number
  | string
  | TraceSpanContextJsonValue[]
  | { [key: string]: TraceSpanContextJsonValue };

/** Bounded timing entry for a selected span. */
export type TraceSpanContextTiming = {
  /** Source timing key. */
  key: string;
  /** Completion state reported by the trace. */
  status: TraceSpanTiming['status'];
  /** Timing start in trace milliseconds. */
  startTimeMs: number;
  /** Timing end in trace milliseconds. */
  endTimeMs: number;
  /** Timing duration in milliseconds. */
  durationMs: number;
};

/** Stable display identity for the selected span or one immediate peer. */
export type TraceSpanContextIdentity = {
  /** Stable source span id. */
  spanId: string;
  /** Human-readable span name. */
  name: string;
  /** Human-readable process name. */
  processName: string;
  /** Numeric process rank when supplied by the trace. */
  processRank: number | null;
  /** Stable thread or track id. */
  threadId: string;
  /** Human-readable thread or track name. */
  threadName: string | null;
};

/** One immediate dependency retained in a selected-span context. */
export type TraceSpanContextDependency = {
  /** Whether both endpoints belong to the same process. */
  type: 'same-process' | 'cross-process';
  /** Timing relationship used to calculate the wait. */
  waitMode: TraceDependency['waitMode'];
  /** Wait duration in milliseconds when finite. */
  waitTimeMs: number | null;
  /** Whether the dependency synchronizes in both directions. */
  bidirectional: boolean;
  /** Span at the other end of the dependency. */
  peer: TraceSpanContextIdentity;
};

/** Bounded dependency group for one direction around a selected span. */
export type TraceSpanContextDependencyGroup = {
  /** Total direct dependency count before this context limit. */
  totalCount: number;
  /** Whether entries were omitted by an upstream or context limit. */
  truncated: boolean;
  /** Retained direct dependency entries. */
  entries: TraceSpanContextDependency[];
};

/** Selected-span fields exposed to copy and LLM workflows. */
export type TraceSpanContextSpan = TraceSpanContextIdentity & {
  /** Name of the trace dataset that owns the span. */
  traceName: string;
  /** Primary timing source key. */
  primaryTimingKey: string;
  /** Bounded timing projections. */
  timings: TraceSpanContextTiming[];
  /** Bounded semantic labels attached to the span. */
  keywords: string[];
  /** Sanitized, JSON-only application or source metadata. */
  attributes: TraceSpanContextJsonValue | null;
  /** Whether the current view filters this span out. */
  filtered: boolean;
};

/** Records which selected-span fields were bounded or omitted. */
export type TraceSpanContextTruncation = {
  /** Whether timing entries were omitted. */
  timings: boolean;
  /** Whether keyword entries were omitted. */
  keywords: boolean;
  /** Whether attributes were shortened or omitted. */
  attributes: boolean;
};

/** Versioned, portable, bounded selected-span context. */
export type TraceSpanContextV1 = {
  /** Contract version. */
  version: 1;
  /** Selected span and its bounded metadata. */
  span: TraceSpanContextSpan;
  /** Immediate dependency neighborhood only. */
  dependencies: {
    /** Direct dependencies ending at the selected span. */
    incoming: TraceSpanContextDependencyGroup;
    /** Direct dependencies starting at the selected span. */
    outgoing: TraceSpanContextDependencyGroup;
  };
  /** Field-level truncation indicators. */
  truncated: TraceSpanContextTruncation;
};

/** Result of sanitizing application metadata for the selected-span context. */
export type TraceSpanContextSanitizedAttributes = {
  /** JSON-only bounded value, or null when no supported value remains. */
  value: TraceSpanContextJsonValue | null;
  /** Whether unsupported or excess data was removed. */
  truncated: boolean;
};

/** Sanitizes one application-owned metadata value without invoking property accessors. */
export function sanitizeTraceSpanContextAttributes(
  value: unknown,
): TraceSpanContextSanitizedAttributes {
  const state = {
    nodes: 0,
    truncated: false,
    seen: new WeakSet<object>(),
  };
  const sanitized = sanitizeJsonValue(value, 0, state);
  return {
    value: sanitized === OMITTED ? null : sanitized,
    truncated: state.truncated,
  };
}

/** Builds bounded JSON-only context for one exact selected span. */
export function buildTraceSpanContext(
  traceGraph: Readonly<TraceGraph>,
  spanRef: SpanRef,
): TraceSpanContextV1 | null {
  const model = getTraceSpanCardModel(traceGraph, spanRef);
  if (!model) {
    return null;
  }

  const timingEntries = Object.entries(model.span.timings);
  const keywordEntries = model.span.keywords ?? [];
  const sanitizedAttributes = sanitizeTraceSpanContextAttributes(model.span.userData);
  const context: TraceSpanContextV1 = {
    version: 1,
    span: {
      ...buildSpanIdentity(traceGraph, model.span),
      traceName: boundString(traceGraph.getName(), MAX_IDENTITY_STRING_LENGTH),
      primaryTimingKey: boundString(model.span.primaryTimingKey, MAX_IDENTITY_STRING_LENGTH),
      timings: timingEntries.slice(0, MAX_TIMING_ENTRIES).map(([key, timing]) => ({
        key: boundString(key, MAX_IDENTITY_STRING_LENGTH),
        status: timing.status,
        startTimeMs: finiteOrZero(timing.startTimeMs),
        endTimeMs: finiteOrZero(timing.endTimeMs),
        durationMs: finiteOrZero(timing.durationMs),
      })),
      keywords: keywordEntries
        .slice(0, MAX_KEYWORD_ENTRIES)
        .map((keyword) => boundString(keyword, MAX_IDENTITY_STRING_LENGTH)),
      attributes: sanitizedAttributes.value,
      filtered: model.span.isFiltered,
    },
    dependencies: {
      incoming: buildDependencyGroup({
        traceGraph,
        entries: model.fullIncomingDependencyEntries,
        totalCount: model.fullIncomingDependencyEntryCount,
        upstreamTruncated: model.fullIncomingDependencyEntriesTruncated,
        direction: 'incoming',
      }),
      outgoing: buildDependencyGroup({
        traceGraph,
        entries: model.fullOutgoingDependencyEntries,
        totalCount: model.fullOutgoingDependencyEntryCount,
        upstreamTruncated: model.fullOutgoingDependencyEntriesTruncated,
        direction: 'outgoing',
      }),
    },
    truncated: {
      timings: timingEntries.length > MAX_TIMING_ENTRIES,
      keywords: keywordEntries.length > MAX_KEYWORD_ENTRIES,
      attributes: sanitizedAttributes.truncated,
    },
  };

  if (serializeTraceSpanContext(context) != null) {
    return context;
  }
  context.span.attributes = null;
  context.truncated.attributes = true;
  return serializeTraceSpanContext(context) == null ? null : context;
}

/** Serializes selected-span context only when it satisfies the public output bound. */
export function serializeTraceSpanContext(context: TraceSpanContextV1): string | null {
  try {
    const serialized = JSON.stringify(context, null, 2);
    return new TextEncoder().encode(serialized).byteLength <= MAX_TRACE_SPAN_CONTEXT_LENGTH
      ? serialized
      : null;
  } catch {
    return null;
  }
}

/** Formats a portable investigation prompt around bounded selected-span context. */
export function formatTraceSpanInvestigationPrompt(context: TraceSpanContextV1): string | null {
  const serialized = serializeTraceSpanContext(context);
  if (!serialized) {
    return null;
  }
  return [
    'Investigate this selected traces.gl span using the structured context below.',
    'If traces.gl WebMCP tools are available, use their direct typed operations; read tracevis_get_snapshot only when source or readiness is unknown.',
    'Distinguish evidence from hypotheses, and do not infer root cause from a span name alone.',
    'Do not request raw trace extraction, page evaluation, credentials, cookies, or browser storage.',
    '',
    '```json',
    serialized,
    '```',
  ].join('\n');
}

const MAX_TIMING_ENTRIES = 16;
const MAX_KEYWORD_ENTRIES = 32;
const MAX_IDENTITY_STRING_LENGTH = 512;
const MAX_ATTRIBUTE_STRING_LENGTH = 2048;
const MAX_ATTRIBUTE_DEPTH = 4;
const MAX_ATTRIBUTE_COLLECTION_SIZE = 32;
const MAX_ATTRIBUTE_NODES = 256;
const OMITTED = Symbol('omitted');

function buildSpanIdentity(
  traceGraph: Readonly<TraceGraph>,
  span: {
    spanRef: SpanRef;
    spanId: string;
    name: string;
    processName: string;
    threadId: string;
  },
): TraceSpanContextIdentity {
  const threadRef = traceGraph.getThreadRefBySpanRef(span.spanRef);
  const threadName =
    threadRef == null ? null : traceGraph.getThreadSourceByRef(threadRef)?.name?.trim() || null;
  return {
    spanId: boundString(span.spanId, MAX_IDENTITY_STRING_LENGTH),
    name: boundString(span.name, MAX_IDENTITY_STRING_LENGTH),
    processName: boundString(span.processName, MAX_IDENTITY_STRING_LENGTH),
    processRank: finiteOrNull(traceGraph.getRankNumBySpanRef(span.spanRef)),
    threadId: boundString(span.threadId, MAX_IDENTITY_STRING_LENGTH),
    threadName: threadName ? boundString(threadName, MAX_IDENTITY_STRING_LENGTH) : null,
  };
}

function buildDependencyGroup(params: {
  traceGraph: Readonly<TraceGraph>;
  entries: readonly TraceSpanCardDependencyEntry[];
  totalCount: number;
  upstreamTruncated: boolean;
  direction: 'incoming' | 'outgoing';
}): TraceSpanContextDependencyGroup {
  const retainedEntries = params.entries.slice(0, MAX_TRACE_SPAN_CONTEXT_DEPENDENCIES);
  return {
    totalCount: Math.max(0, Math.floor(finiteOrZero(params.totalCount))),
    truncated: params.upstreamTruncated || params.totalCount > MAX_TRACE_SPAN_CONTEXT_DEPENDENCIES,
    entries: retainedEntries.map((entry) => {
      const peer = params.direction === 'incoming' ? entry.startSpan : entry.endSpan;
      return {
        type:
          entry.dependency.type === 'trace-same-process-dependency'
            ? 'same-process'
            : 'cross-process',
        waitMode: entry.dependency.waitMode,
        waitTimeMs: finiteOrNull(entry.dependency.waitTimeMs),
        bidirectional: entry.dependency.bidirectional,
        peer: buildSpanIdentity(params.traceGraph, peer),
      };
    }),
  };
}

function sanitizeJsonValue(
  value: unknown,
  depth: number,
  state: { nodes: number; truncated: boolean; seen: WeakSet<object> },
): TraceSpanContextJsonValue | typeof OMITTED {
  if (state.nodes >= MAX_ATTRIBUTE_NODES || depth > MAX_ATTRIBUTE_DEPTH) {
    state.truncated = true;
    return OMITTED;
  }
  state.nodes += 1;
  if (value == null) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const bounded = boundString(value, MAX_ATTRIBUTE_STRING_LENGTH);
    state.truncated ||= bounded.length !== value.length;
    return bounded;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      state.truncated = true;
      return null;
    }
    return value;
  }
  if (typeof value === 'bigint') {
    state.truncated = true;
    return boundString(value.toString(), MAX_ATTRIBUTE_STRING_LENGTH);
  }
  if (typeof value !== 'object') {
    state.truncated = true;
    return OMITTED;
  }
  if (state.seen.has(value)) {
    state.truncated = true;
    return OMITTED;
  }
  state.seen.add(value);

  if (Array.isArray(value)) {
    state.truncated ||= value.length > MAX_ATTRIBUTE_COLLECTION_SIZE;
    return value.slice(0, MAX_ATTRIBUTE_COLLECTION_SIZE).flatMap((entry) => {
      const sanitized = sanitizeJsonValue(entry, depth + 1, state);
      return sanitized === OMITTED ? [] : [sanitized];
    });
  }

  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      state.truncated = true;
      return OMITTED;
    }
  } catch {
    state.truncated = true;
    return OMITTED;
  }

  let descriptors: PropertyDescriptorMap;
  try {
    descriptors = Object.getOwnPropertyDescriptors(value);
  } catch {
    state.truncated = true;
    return OMITTED;
  }
  const entries = Object.entries(descriptors);
  state.truncated ||= entries.length > MAX_ATTRIBUTE_COLLECTION_SIZE;
  const result: { [key: string]: TraceSpanContextJsonValue } = {};
  for (const [key, descriptor] of entries.slice(0, MAX_ATTRIBUTE_COLLECTION_SIZE)) {
    if (!('value' in descriptor)) {
      state.truncated = true;
      continue;
    }
    const sanitized = sanitizeJsonValue(descriptor.value, depth + 1, state);
    if (sanitized !== OMITTED) {
      result[boundString(key, MAX_IDENTITY_STRING_LENGTH)] = sanitized;
    }
  }
  return result;
}

function boundString(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength);
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}
