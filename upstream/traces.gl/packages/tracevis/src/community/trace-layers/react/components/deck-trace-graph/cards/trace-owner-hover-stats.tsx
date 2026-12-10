import { formatTimeMs } from '../../../../trace';

import type { TracePreparedOwnerHoverStats } from '../../../../trace';

/** Props for displaying engine-prepared process or thread legend statistics. */
export type TraceOwnerHoverStatsProps = {
  /** Immutable owner summary prepared once for the current foreground graph scene. */
  readonly stats: TracePreparedOwnerHoverStats;
};

/** Renders bounded process or thread statistics without querying trace graphs or layout rows. */
export function TraceOwnerHoverStats({ stats }: TraceOwnerHoverStatsProps) {
  return (
    <div className="space-y-2 border-t border-border pt-2 text-xs">
      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
        <div className="text-muted-foreground">Lanes</div>
        <div>{stats.laneCount.toLocaleString()}</div>
        <div className="text-muted-foreground">Spans</div>
        <div>{stats.spanCount.toLocaleString()}</div>
      </div>
      {stats.topComponents.length > 0 && (
        <div className="space-y-1">
          <div className="text-muted-foreground">Top components</div>
          {stats.topComponents.map((component) => (
            <div key={component.name} className="flex items-center justify-between gap-4">
              <span className="truncate">{component.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {component.spanCount.toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      )}
      {stats.longestSpan && (
        <div className="space-y-1">
          <div className="text-muted-foreground">Longest span</div>
          <div className="flex items-center justify-between gap-4">
            <span className="truncate">{stats.longestSpan.name}</span>
            <span className="shrink-0 text-muted-foreground">
              {formatTimeMs(stats.longestSpan.durationMs, { roundDigits: 3 })}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
