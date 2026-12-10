import { formatTimeMs } from '../../trace';

import type {
  TraceComparisonAnalysisRole,
  TraceComparisonVisualPair,
  TraceComparisonVisualSpan,
  SpanRef,
} from '../../trace';
import type { CSSProperties } from 'react';

/** Props for the reusable exact-span comparison inspector panel. */
export type TraceComparisonInspectorPanelProps = {
  /** Immutable scalar comparison prepared outside React. */
  readonly comparison: TraceComparisonVisualPair;
  /** Human-readable primary baseline label. */
  readonly primaryLabel?: string;
  /** Human-readable comparison candidate label. */
  readonly comparisonLabel?: string;
  /** Optional callback for selecting one role-qualified span. */
  readonly onSelectSpan?: (role: TraceComparisonAnalysisRole, spanRef: SpanRef) => void;
  /** Optional callback for zooming to one role-qualified span. */
  readonly onZoomToSpan?: (role: TraceComparisonAnalysisRole, spanRef: SpanRef) => void;
};

/** Renders a themeable side-by-side comparison without reading either TraceGraph. */
export function TraceComparisonInspectorPanel({
  comparison,
  primaryLabel = 'Primary',
  comparisonLabel = 'Comparison',
  onSelectSpan,
  onZoomToSpan,
}: TraceComparisonInspectorPanelProps) {
  const accentStyle = buildAccentStyle(comparison);
  return (
    <section className="flex h-full min-h-0 flex-col gap-2 overflow-auto p-2 text-xs text-foreground">
      <header className="flex min-w-0 items-center justify-between gap-2">
        <span className="truncate font-medium" title={comparison.label}>
          {comparison.label}
        </span>
        <span className="shrink-0 rounded-full border px-2 py-0.5 font-medium" style={accentStyle}>
          {getComparisonChangeLabel(comparison)}
        </span>
      </header>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <TraceComparisonSpanColumn
          label={primaryLabel}
          span={comparison.primary}
          onSelectSpan={onSelectSpan}
          onZoomToSpan={onZoomToSpan}
        />
        <TraceComparisonSpanColumn
          label={comparisonLabel}
          span={comparison.comparison}
          onSelectSpan={onSelectSpan}
          onZoomToSpan={onZoomToSpan}
        />
      </div>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-t border-border pt-2 tabular-nums">
        <dt className="text-muted-foreground">Duration delta</dt>
        <dd className="text-right font-medium">
          {formatSignedDuration(comparison.delta.durationMs)}
        </dd>
        <dt className="text-muted-foreground">Duration ratio</dt>
        <dd className="text-right font-medium">{formatRatio(comparison.ratio.duration)}</dd>
        <dt className="text-muted-foreground">Dependency delta</dt>
        <dd className="text-right font-medium">
          {formatSignedCount(comparison.delta.outgoingDependencyCount)}
        </dd>
      </dl>
    </section>
  );
}

type TraceComparisonSpanColumnProps = {
  /** Visible trace-role label. */
  readonly label: string;
  /** Prepared role-local span details, or null when absent. */
  readonly span: TraceComparisonVisualSpan | null;
  /** Optional callback for selecting the represented span. */
  readonly onSelectSpan?: TraceComparisonInspectorPanelProps['onSelectSpan'];
  /** Optional callback for zooming to the represented span. */
  readonly onZoomToSpan?: TraceComparisonInspectorPanelProps['onZoomToSpan'];
};

/** Renders one role-local scalar span summary. */
function TraceComparisonSpanColumn({
  label,
  span,
  onSelectSpan,
  onZoomToSpan,
}: TraceComparisonSpanColumnProps) {
  return (
    <div className="min-w-0 rounded border border-border bg-muted/40 p-2">
      <div className="mb-1 truncate font-medium text-muted-foreground" title={label}>
        {label}
      </div>
      {span ? (
        <>
          <div className="truncate font-medium" title={span.name}>
            {span.name}
          </div>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 tabular-nums">
            <dt className="text-muted-foreground">Duration</dt>
            <dd className="truncate text-right">{formatDuration(span.durationMs)}</dd>
            <dt className="text-muted-foreground">Start</dt>
            <dd className="truncate text-right">{formatTimestamp(span.startTimeMs)}</dd>
            <dt className="text-muted-foreground">Outgoing</dt>
            <dd className="truncate text-right">
              {span.outgoingDependencyCount?.toLocaleString() ?? 'n/a'}
            </dd>
          </dl>
          {onSelectSpan || onZoomToSpan ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {onSelectSpan ? (
                <button
                  type="button"
                  className="rounded border border-border bg-background px-2 py-0.5 hover:bg-accent"
                  onClick={() => onSelectSpan(span.role, span.spanRef)}
                >
                  Select
                </button>
              ) : null}
              {onZoomToSpan ? (
                <button
                  type="button"
                  className="rounded border border-border bg-background px-2 py-0.5 hover:bg-accent"
                  onClick={() => onZoomToSpan(span.role, span.spanRef)}
                >
                  Zoom
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex min-h-16 items-center justify-center text-center text-muted-foreground">
          Not present
        </div>
      )}
    </div>
  );
}

/** Builds inline semantic colors from the caller-owned overlay palette. */
function buildAccentStyle(comparison: TraceComparisonVisualPair): CSSProperties {
  return {
    color: toCssColor(comparison.style.lineColor),
    borderColor: toCssColor(comparison.style.lineColor),
    backgroundColor: toCssColor(comparison.style.fillColor),
  };
}

/** Returns one concise semantic state label. */
function getComparisonChangeLabel(comparison: TraceComparisonVisualPair): string {
  if (comparison.change !== 'changed') {
    return comparison.change[0]!.toUpperCase() + comparison.change.slice(1);
  }
  return comparison.direction === 'regression'
    ? 'Regression'
    : comparison.direction === 'improvement'
      ? 'Improvement'
      : 'Changed';
}

/** Formats one non-negative duration with shared traces.gl units. */
function formatDuration(value: number): string {
  return formatTimeMs(value, { roundDigits: 3 });
}

/** Formats one signed duration or an unavailable marker. */
function formatSignedDuration(value: number | null): string {
  if (value == null) {
    return 'n/a';
  }
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatDuration(Math.abs(value))}`;
}

/** Formats one absolute timestamp without implying cross-trace alignment. */
function formatTimestamp(value: number | null): string {
  return value == null
    ? 'n/a'
    : `${value.toLocaleString(undefined, { maximumFractionDigits: 3 })} ms`;
}

/** Formats one finite ratio with a compact multiplier suffix. */
function formatRatio(value: number | null): string {
  return value == null
    ? 'n/a'
    : `${value.toLocaleString(undefined, { maximumFractionDigits: 3 })}×`;
}

/** Formats one signed integer count or an unavailable marker. */
function formatSignedCount(value: number | null): string {
  return value == null ? 'n/a' : `${value > 0 ? '+' : ''}${value.toLocaleString()}`;
}

/** Converts one normalized deck RGBA tuple into a CSS color. */
function toCssColor(color: readonly [number, number, number, number]): string {
  return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3] / 255})`;
}
