import { formatTimeMs } from '../../../../trace';
import { getTraceSpanBadgeStyleForRef } from '../../../utils/trace-span-badge-style';
import { TraceSpanNameBadge } from './trace-span-name-badge';

import type { SpanRef, TraceGraph, TraceStyle, TraceVisSettings } from '../../../../trace';

/** Presentation inputs for the compact dependency tooltip shared by local and remote arrows. */
export type TraceCompactDependencyCardProps = {
  /** Dependency type shown within the connector between the endpoint spans. */
  heading: string;
  /** Optional short keyword summary displayed within the centered connector. */
  keywordLabel?: string;
  /** Resolved graph-owned span at the source end of the hovered arrow. */
  startSpanRef: SpanRef;
  /** Resolved graph-owned span at the destination end of the hovered arrow. */
  endSpanRef: SpanRef;
  /** Compact process or thread label shown beneath the source span name. */
  startOwnerLabel: string;
  /** Compact process or thread label shown beneath the destination span name. */
  endOwnerLabel: string;
  /** Dependency wait duration displayed within the centered connector. */
  waitTimeMs: number;
  /** Whether the dependency runs in both directions. */
  bidirectional?: boolean;
  /** Optional active dependency lifecycle state shown beneath its endpoints. */
  statusLabel?: string;
  /** Optional contextual warning displayed beneath the dependency endpoints. */
  warning?: string;
  /** Graph that owns both endpoint span refs. */
  traceGraph: Readonly<TraceGraph>;
  /** Active trace styling used to match endpoint badges with rendered spans. */
  traceStyle: TraceStyle;
  /** Active visualization settings used when resolving endpoint badge colors. */
  traceSettings: TraceVisSettings;
};

/** Renders a narrow dependency tooltip that foregrounds its two connected spans. */
export function TraceCompactDependencyCard({
  heading,
  keywordLabel,
  startSpanRef,
  endSpanRef,
  startOwnerLabel,
  endOwnerLabel,
  waitTimeMs,
  bidirectional,
  statusLabel,
  warning,
  traceGraph,
  traceStyle,
  traceSettings,
}: TraceCompactDependencyCardProps) {
  return (
    <div
      className="w-64 max-w-[calc(100vw-2rem)] space-y-1 rounded-lg border border-border bg-background px-2.5 py-2 text-foreground shadow-lg"
      data-trace-dependency-compact-card
    >
      <CompactDependencyEndpoint
        endpoint="source"
        ownerLabel={startOwnerLabel}
        spanRef={startSpanRef}
        traceGraph={traceGraph}
        traceStyle={traceStyle}
        traceSettings={traceSettings}
      />
      <CompactDependencyConnector
        bidirectional={bidirectional === true}
        heading={heading}
        keywordLabel={keywordLabel}
        waitTimeMs={waitTimeMs}
      />
      <CompactDependencyEndpoint
        endpoint="target"
        ownerLabel={endOwnerLabel}
        spanRef={endSpanRef}
        traceGraph={traceGraph}
        traceStyle={traceStyle}
        traceSettings={traceSettings}
      />

      {(statusLabel || warning) && (
        <div className="space-y-0.5 border-t border-border pt-1 text-center">
          {statusLabel && <div className="text-xs text-muted-foreground">{statusLabel}</div>}
          {warning && <div className="text-xs text-destructive">{warning}</div>}
        </div>
      )}
    </div>
  );
}

/** Presentation inputs for the centered arrow connecting two compact dependency badges. */
type CompactDependencyConnectorProps = {
  /** Whether arrowheads should identify both directions of the dependency. */
  readonly bidirectional: boolean;
  /** Short dependency type centered on the arrow. */
  readonly heading: string;
  /** Optional keyword summary shown between the dependency type and duration. */
  readonly keywordLabel?: string;
  /** Duration shown beside the dependency type. */
  readonly waitTimeMs: number;
};

/** Renders the centered dependency arrow with its type, optional keyword, and compact duration. */
function CompactDependencyConnector({
  bidirectional,
  heading,
  keywordLabel,
  waitTimeMs,
}: CompactDependencyConnectorProps) {
  const durationLabel = formatTimeMs(waitTimeMs, { roundDigits: 3 });
  return (
    <div
      aria-label={`${heading}: ${durationLabel}${bidirectional ? ', bidirectional' : ''}`}
      className="relative flex min-w-0 flex-col items-center gap-0.5 py-0.5 text-center"
      data-trace-dependency-compact-connector
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border"
      />
      {bidirectional && (
        <svg
          aria-hidden="true"
          className="relative h-2 w-3 bg-background text-muted-foreground"
          data-trace-dependency-compact-arrow="source"
          fill="none"
          viewBox="0 0 12 8"
        >
          <path
            d="M2 6L6 2L10 6"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      )}
      <span
        className="relative flex max-w-full items-center gap-1 bg-background px-1.5 text-xs"
        data-trace-dependency-compact-label
      >
        <span className="truncate font-medium text-muted-foreground">{heading}</span>
        <span aria-hidden="true" className="shrink-0 text-muted-foreground">
          ·
        </span>
        <span className="shrink-0 font-medium tabular-nums text-foreground">{durationLabel}</span>
      </span>
      {keywordLabel && (
        <span className="relative max-w-full truncate bg-background px-1.5 text-xs text-muted-foreground">
          {keywordLabel}
        </span>
      )}
      <svg
        aria-hidden="true"
        className="relative h-2 w-3 bg-background text-muted-foreground"
        data-trace-dependency-compact-arrow="target"
        fill="none"
        viewBox="0 0 12 8"
      >
        <path
          d="M2 2L6 6L10 2"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
      </svg>
      {bidirectional && <span className="sr-only">Bidirectional</span>}
    </div>
  );
}

/** Props for one resolved span endpoint in the compact dependency tooltip. */
type CompactDependencyEndpointProps = {
  /** Whether this row describes the source or destination end of the arrow. */
  endpoint: 'source' | 'target';
  /** Graph-owned span ref shown by this endpoint row. */
  spanRef: SpanRef;
  /** Compact process or thread label associated with the endpoint span. */
  ownerLabel: string;
  /** Graph that owns the endpoint span. */
  traceGraph: Readonly<TraceGraph>;
  /** Trace styling used to keep endpoint badges consistent with rendered spans. */
  traceStyle: TraceStyle;
  /** Visualization settings used when resolving endpoint badge colors. */
  traceSettings: TraceVisSettings;
};

/** Renders one endpoint span and owner beneath its compact dependency connector. */
function CompactDependencyEndpoint({
  endpoint,
  ownerLabel,
  spanRef,
  traceGraph,
  traceStyle,
  traceSettings,
}: CompactDependencyEndpointProps) {
  return (
    <div
      className="flex min-w-0 flex-col items-center gap-0.5 text-center"
      data-trace-dependency-compact-endpoint={endpoint}
    >
      <div className="max-w-full overflow-hidden">
        <TraceSpanNameBadge
          className="rounded-md px-1.5 py-0 text-xs font-medium"
          colorScheme={traceStyle.colorScheme}
          interactive={false}
          maxLabelLength={32}
          spanRef={spanRef}
          style={getTraceSpanBadgeStyleForRef(
            traceGraph,
            spanRef,
            traceSettings,
            traceStyle.colorScheme,
          )}
          traceGraph={traceGraph}
        />
      </div>
      <div className="max-w-full truncate text-xs text-muted-foreground" title={ownerLabel}>
        {ownerLabel}
      </div>
    </div>
  );
}
