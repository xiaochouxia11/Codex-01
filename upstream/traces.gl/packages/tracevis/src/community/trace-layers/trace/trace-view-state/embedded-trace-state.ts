import type { TraceSpanId } from '../trace-graph/trace-types';
import type { TraceEngine, TraceEngineUpdate } from './trace-engine';
import type { TraceSelectedSpan } from './trace-view-selection';

/** Presentation modes commonly offered by conversation and document hosts. */
export type EmbeddedTraceDisplayMode = 'inline' | 'fullscreen';

/** Framework-neutral host capabilities consumed by an embedded trace viewer. */
export type EmbeddedTraceHost = {
  /** Current amount of space granted to the embedded viewer. */
  readonly displayMode: EmbeddedTraceDisplayMode;
  /** Persists a compact interaction snapshot outside the renderer. */
  readonly persistViewState?: (state: EmbeddedTraceViewState) => void;
  /** Requests a different host-controlled presentation mode. */
  readonly requestDisplayMode?: (mode: EmbeddedTraceDisplayMode) => void | Promise<void>;
  /** Sends a user-visible follow-up request to the containing conversation. */
  readonly sendFollowUpMessage?: (message: string) => void | Promise<void>;
};

/** Small, serializable traces.gl state suitable for an embedding host. */
export type EmbeddedTraceViewState = {
  /** Schema version used when the host restores a saved snapshot. */
  readonly version: 1;
  /** Stable selected span ids resolved against a graph when the host restores this state. */
  readonly selectedSpanIds: readonly TraceSpanId[];
  /** Process ids explicitly expanded in the mounted engine. */
  readonly expandedProcessIds: readonly string[];
  /** Process ids explicitly collapsed in the mounted engine. */
  readonly collapsedProcessIds: readonly string[];
};

/** Builds a concise conversational follow-up for the current mounted span selection. */
export function buildEmbeddedTraceFollowUpMessage(
  selectedSpans: readonly TraceSelectedSpan[],
): string | null {
  if (selectedSpans.length === 0) {
    return null;
  }

  const spanNames = selectedSpans.map(({ span }) => span.name);
  if (spanNames.length === 1) {
    return `Explain the selected trace span: ${JSON.stringify(spanNames[0])}.`;
  }

  return `Compare the selected trace spans: ${spanNames.map((name) => JSON.stringify(name)).join(', ')}.`;
}

/** Builds the compact host-owned snapshot for the current mounted engine. */
export function buildEmbeddedTraceViewState(engine: TraceEngine): EmbeddedTraceViewState {
  return {
    version: 1,
    selectedSpanIds: engine.getSelectedSpans().map(({ span }) => span.spanId),
    expandedProcessIds: engine.getSerializedExpandedProcessIds(),
    collapsedProcessIds: engine.getSerializedCollapsedProcessIds(),
  };
}

/** Returns whether an engine update changed state that an embedding host should persist. */
export function shouldPersistEmbeddedTraceUpdate(update: TraceEngineUpdate): boolean {
  return update.selectionChanged || update.expandedProcessIdsChanged;
}
