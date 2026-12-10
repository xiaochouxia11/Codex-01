import { AlertTriangleIcon, LightbulbIcon, PlayIcon } from 'lucide-react';

import type { TraceAnalysisAction, TraceAnalysisSessionSnapshot } from '../../trace';

/** Props for the bounded evidence-first selected-span investigation panel. */
export type TraceWhySlowPanelProps = {
  /** Latest immutable why-slow session, or null before an explicit investigation. */
  readonly session: TraceAnalysisSessionSnapshot | null;
  /** Whether the current viewer has one selection that can be investigated. */
  readonly canStart: boolean;
  /** Starts a new explicit investigation for the current primary selection. */
  readonly onStart?: () => void;
  /** Dispatches one existing allowlisted action suggested by the session. */
  readonly onAction?: (action: TraceAnalysisAction) => void;
  /** Optional bounded error produced while preparing the latest session. */
  readonly error?: string | null;
  /** Optional class name appended to the panel root. */
  readonly className?: string;
};

/** Renders one durable fact-versus-hypothesis why-slow investigation without reading a graph. */
export function TraceWhySlowPanel({
  session,
  canStart,
  onStart,
  onAction,
  error,
  className,
}: TraceWhySlowPanelProps) {
  return (
    <section
      aria-label="Why slow analysis"
      className={`overflow-hidden rounded border border-border bg-card text-card-foreground ${className ?? ''}`}
      data-tracevis-component="trace-why-slow-panel"
      data-testid="trace-why-slow-panel"
    >
      <header className="flex min-h-10 items-center gap-2 border-b border-border px-3">
        <LightbulbIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Why slow?</h3>
          <p className="truncate text-xs text-muted-foreground">
            Bounded evidence, conservative hypotheses, and explicit next steps
          </p>
        </div>
        <button
          type="button"
          disabled={!canStart || onStart == null}
          className="inline-flex min-h-8 items-center gap-1.5 rounded border border-border bg-muted px-2 text-xs font-medium hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
          onClick={onStart}
        >
          <PlayIcon aria-hidden="true" className="size-3.5" />
          {session ? 'Run again' : 'Analyze selection'}
        </button>
      </header>

      {error ? (
        <div className="flex items-start gap-2 border-b border-border bg-muted/30 px-3 py-2 text-xs">
          <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {session ? (
        <div>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs">
            <span className="font-medium">Selected span</span>
            <code className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5">
              {session.scope.selectedSpanId}
            </code>
            <span className="ml-auto rounded-full border border-border px-2 py-0.5 text-muted-foreground">
              {session.status}
            </span>
          </div>

          <div className="divide-y divide-border">
            {session.findings.length > 0 ? (
              session.findings.map((finding) => (
                <article key={finding.id} className="px-3 py-2.5 text-xs">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-border bg-muted px-1.5 py-0.5 font-medium">
                      {finding.classification === 'observation' ? 'Observed' : 'Hypothesis'}
                    </span>
                    <span className="text-muted-foreground">
                      {finding.kind.replaceAll('_', ' ')}
                    </span>
                    <span className="ml-auto text-muted-foreground">
                      {finding.confidence} confidence
                    </span>
                  </div>
                  <p className="leading-relaxed">{finding.summary}</p>
                  {finding.metrics?.length ? (
                    <dl className="mt-2 flex flex-wrap gap-1.5">
                      {finding.metrics.map((metric) => (
                        <div
                          key={`${finding.id}:${metric.label}`}
                          className="rounded border border-border bg-muted/40 px-1.5 py-1"
                        >
                          <dt className="inline text-muted-foreground">{metric.label}: </dt>
                          <dd className="inline font-mono tabular-nums">
                            {formatMetric(metric.value)}
                            {metric.unit ?? ''}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </article>
              ))
            ) : (
              <p className="px-3 py-3 text-xs text-muted-foreground">
                No strong bounded local finding was available for this selection.
              </p>
            )}
          </div>

          {session.limitations.length > 0 ? (
            <div className="border-t border-border bg-muted/20 px-3 py-2 text-xs">
              <div className="mb-1 font-medium">Coverage and limitations</div>
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {session.limitations.map((limitation) => (
                  <li key={limitation}>{limitation}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {session.actions.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 border-t border-border px-3 py-2">
              {session.actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  disabled={onAction == null}
                  className="rounded border border-border bg-muted px-2 py-1 text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => onAction?.(action)}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="px-3 py-4 text-xs leading-relaxed text-muted-foreground">
          {canStart
            ? 'Analyze the selected span to compare peers and inspect its bounded dependency neighborhood.'
            : 'Select a span to begin an evidence-first investigation.'}
        </p>
      )}
    </section>
  );
}

/** Formats one finite scalar with compact deterministic precision. */
function formatMetric(value: number): string {
  return Number.isInteger(value)
    ? value.toLocaleString()
    : value.toLocaleString(undefined, { maximumFractionDigits: 3 });
}
