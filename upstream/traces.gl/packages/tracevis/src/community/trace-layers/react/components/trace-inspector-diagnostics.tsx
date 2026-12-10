import { useMemo } from 'react';
import { buildTraceSpanInvestigationEvidence } from '../../trace';
import type { SpanRef, TraceGraph } from '../../trace';

/** Inputs for the lazily mounted, bounded selected-span diagnostic summary. */
export type TraceInspectorDiagnosticsProps = {
  /** Immutable graph used by the engine's bounded evidence builder. */
  traceGraph: Readonly<TraceGraph>;
  /** Exact selected span whose local timing and peers should be compared. */
  spanRef: SpanRef;
};

/** Presents prepared local evidence without claiming a proven root cause. */
export function TraceInspectorDiagnostics({ traceGraph, spanRef }: TraceInspectorDiagnosticsProps) {
  // The tab mounts on demand; the engine builder bounds both neighborhood and peer work.
  const evidence = useMemo(
    () =>
      buildTraceSpanInvestigationEvidence({
        traceGraph,
        spanRef,
        dependencyLimit: 8,
        includePeerComparison: true,
      }),
    [traceGraph, spanRef],
  );
  if (!evidence)
    return (
      <p className="text-[10px] text-muted-foreground">No evidence is available for this span.</p>
    );
  const signal = evidence.signals[0];
  const peers = evidence.peerComparison;
  const timing = [
    ['Selected span duration', formatDuration(evidence.timing.durationMs)],
    ['Largest inbound wait', formatDuration(evidence.timing.inboundWaitMs)],
    ['Largest outbound wait', formatDuration(evidence.timing.outboundWaitMs)],
    ['Longest retained direct child', formatDuration(evidence.timing.longestChildDurationMs)],
    [
      'Share of parent',
      evidence.timing.parentDurationShare == null
        ? '—'
        : `${(evidence.timing.parentDurationShare * 100).toFixed(1)}%`,
    ],
  ];
  return (
    <div className="inspector-diagnostics text-[10px] leading-[1.35]">
      <section>
        <h3 className="text-[9px]">What stands out</h3>
        <div className="inspector-evidence-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-[10px] font-semibold">
              {signal?.kind.replaceAll('_', ' ') ?? 'No local signal'}
            </strong>
            {signal && (
              <span className="inspector-confidence text-[8px]">
                {signal.severity} signal · {signal.confidence} confidence
              </span>
            )}
          </div>
          <p className="text-muted-foreground">
            {signal?.evidence ??
              'The available neighborhood does not provide a diagnostic finding.'}
          </p>
        </div>
      </section>
      <section>
        <h3 className="text-[9px]">Timing evidence</h3>
        <dl className="inspector-evidence-card">
          {timing.map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="m-0 shrink-0 text-xs font-mono font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section>
        <h3 className="text-[9px]">
          Peer comparison{' '}
          <span>{peers?.truncated ? 'Incomplete sample' : `${peers?.sampleCount ?? 0} peers`}</span>
        </h3>
        <div className="inspector-evidence-card text-muted-foreground">
          {peers?.sampleCount ? (
            <dl>
              <div>
                Median{' '}
                <strong className="font-mono">{formatDuration(peers.medianDurationMs)}</strong>
              </div>
              <div>
                P95 <strong className="font-mono">{formatDuration(peers.p95DurationMs)}</strong>
              </div>
            </dl>
          ) : (
            'No other completed, visible spans with this exact name were found.'
          )}
        </div>
        {peers && (
          <p className="text-[10px] text-muted-foreground">
            Examined {peers.evaluatedRowCount} trace rows; compared {peers.sampleCount} same-name
            spans.{' '}
            {peers.truncated &&
              'Additional rows were omitted at the comparison limit; statistics describe the evaluated sample only.'}
          </p>
        )}
      </section>
      <section>
        <h3 className="text-[9px]">Largest inbound waits</h3>
        {evidence.incomingDependencies.length ? (
          evidence.incomingDependencies.map((dep) => (
            <div
              key={dep.dependencyId}
              className="inspector-evidence-card flex justify-between gap-3"
            >
              <span className="min-w-0 truncate" title={dep.peerSpan.name}>
                {dep.peerSpan.name}
              </span>
              <strong className="shrink-0 font-mono">{formatDuration(dep.waitTimeMs)}</strong>
            </div>
          ))
        ) : (
          <div className="inspector-evidence-card text-muted-foreground">
            No incoming dependencies.
          </div>
        )}
      </section>
    </div>
  );
}

function formatDuration(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : `${Number(value.toFixed(3))} ms`;
}
