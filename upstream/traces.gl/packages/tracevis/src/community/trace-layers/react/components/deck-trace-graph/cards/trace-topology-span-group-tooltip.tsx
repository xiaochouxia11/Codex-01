import { getTraceSpanBadgeStyleForRef } from '../../../utils/trace-span-badge-style';
import { TraceSpanNameBadge } from './trace-span-name-badge';

import type {
  TraceColorScheme,
  TraceGraph,
  TraceTopologySpanGroup,
  TraceVisSettings,
} from '../../../../trace';

/** Inputs required to explain one topology-contracted span group in a hover popup. */
export type TraceTopologySpanGroupTooltipProps = {
  /** Sparse topology group represented by the hovered inline label. */
  readonly group: TraceTopologySpanGroup;
  /** Canonical graph used to resolve the preview span names and keyword colors. */
  readonly traceGraph: TraceGraph;
  /** Active trace color scheme shared with ordinary span-name badges. */
  readonly colorScheme: TraceColorScheme;
  /** Active trace settings used by the existing span badge color resolver. */
  readonly traceSettings: TraceVisSettings;
};

/** Explains an inline topology label and previews a bounded number of represented spans. */
export function TraceTopologySpanGroupTooltip({
  group,
  traceGraph,
  colorScheme,
  traceSettings,
}: TraceTopologySpanGroupTooltipProps) {
  const hiddenSpanCount = Math.max(0, group.representedSpanCount - 1);
  const previewSpanRefs = group.previewSpanRefs ?? [];
  const remainingSpanCount = Math.max(0, hiddenSpanCount - previewSpanRefs.length);

  return (
    <div className="min-w-56 max-w-80 space-y-2 text-left text-foreground">
      <div className="text-xs font-semibold">
        {group.isExpanded ? 'Expanded span group' : 'Collapsed span group'}
      </div>
      <div className="text-xs text-muted-foreground">
        {group.isExpanded
          ? `${hiddenSpanCount} represented ${hiddenSpanCount === 1 ? 'span is' : 'spans are'} currently expanded.`
          : `One visible span represents ${hiddenSpanCount} hidden ${hiddenSpanCount === 1 ? 'span' : 'spans'}.`}
      </div>
      {previewSpanRefs.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">
            {group.isExpanded ? 'Represented spans' : 'Hidden spans'}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {previewSpanRefs.map((spanRef) => (
              <TraceSpanNameBadge
                key={spanRef}
                spanRef={spanRef}
                traceGraph={traceGraph}
                colorScheme={colorScheme}
                filtered={false}
                interactive={false}
                style={getTraceSpanBadgeStyleForRef(
                  traceGraph,
                  spanRef,
                  traceSettings,
                  colorScheme,
                )}
              />
            ))}
            {remainingSpanCount > 0 && (
              <span className="text-xs text-muted-foreground">+{remainingSpanCount} more</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
