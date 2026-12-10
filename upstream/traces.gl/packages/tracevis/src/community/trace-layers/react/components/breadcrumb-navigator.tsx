import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { TRACE_SPAN_FILTER_MASK_NONE } from '../../trace';
import { colorToRgbaCss, getTraceSpanBadgeStyleForRef } from '../utils/trace-span-badge-style';
import { TraceSpanBadge } from './trace-span-badge';
import { cn } from './ui';
import { WithTooltip } from './with-tooltip';

import type {
  SpanRef,
  TraceGraph,
  TraceSpanFilterMask,
  TraceStyle,
  TraceVisSettings,
} from '../../trace';

export type TraceBreadcrumbEntry = {
  /** Canonical span ref for the breadcrumb entry. */
  spanRef: SpanRef;
  /** Display name shown for the breadcrumb entry. */
  spanName?: string | null;
  /** Keyword labels copied from the selected span for badge styling. */
  spanKeywords?: string[] | null;
  /** Background color used by the breadcrumb badge. */
  blockColor?: string | null;
  /** Foreground text color used by the breadcrumb badge. */
  blockTextColor?: string | null;
  /** Exact graph filter provenance used to explain filtered breadcrumbs. */
  filterMask?: TraceSpanFilterMask | null;
  /** Whether the breadcrumb span is hidden by the current filtered view. */
  isFiltered?: boolean | null;
};

export type BreadcrumbNavigatorProps = {
  traceStyle: TraceStyle;
  /** Current graph used to resolve live filter state for breadcrumb span refs. */
  traceGraph?: Readonly<TraceGraph> | null;
  /** Active visualization settings used with the current graph to refresh history badge colors. */
  traceSettings?: TraceVisSettings;
  currentRank?: number | null;
  breadcrumb: TraceBreadcrumbEntry[];
  activeIndex: number;
  goToBreadcrumb: (index: number) => void;
  /** Canonical span-ref centered on selection when available. */
  zoomToSpanRef?: (spanRef: SpanRef) => void;
};

export const BreadcrumbNavigator: React.FC<BreadcrumbNavigatorProps> = (props) => {
  const {
    traceStyle,
    traceGraph,
    traceSettings,
    currentRank,
    breadcrumb,
    goToBreadcrumb,
    activeIndex,
    zoomToSpanRef,
  } = props;
  const activeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const activeRank = currentRank ?? null;

  // Keep the current history badge visible when navigation appends entries or moves the active
  // index; the bounded breadcrumb strip remains independently horizontally scrollable.
  React.useEffect(() => {
    const activeButton = activeButtonRef.current;
    if (!activeButton) {
      return;
    }

    activeButton.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  }, [activeIndex, breadcrumb.length]);

  if (!breadcrumb.length) {
    return null;
  }

  const handleJump = (targetIndex: number) => {
    const entry = breadcrumb[targetIndex];
    if (!entry) {
      return;
    }

    goToBreadcrumb?.(targetIndex);
    if (entry.spanRef != null) {
      zoomToSpanRef?.(entry.spanRef);
    }
  };

  /** Moves to the adjacent history entry when that entry exists. */
  const handleStep = (direction: -1 | 1) => {
    handleJump(activeIndex + direction);
  };

  const canStepBack = activeIndex > 0;
  const canStepForward = activeIndex < breadcrumb.length - 1;

  return (
    <nav
      aria-label="Trace breadcrumb trail"
      className="pointer-events-auto flex min-h-8 w-full items-center gap-2 border-t border-[var(--ui-line)] bg-[var(--ui-surface)] px-2 py-1 text-xs"
    >
      <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        History
      </span>
      <ol className="ui-scrollbar ui-scrollbar-compact-x m-0 flex min-w-0 flex-1 list-none items-center gap-1 overflow-x-auto p-0">
        {activeRank != null ? (
          <li className="flex shrink-0 items-center gap-1">
            <span className="inline-flex h-6 items-center rounded bg-[var(--ui-brand-soft)] px-1.5 text-xs font-medium text-[var(--ui-brand)]">
              R{activeRank}
            </span>
          </li>
        ) : null}
        {breadcrumb.map((entry, index) => {
          const isActive = index === activeIndex;
          const spanName = entry.spanName || String(entry.spanRef);
          const activeSpanId = isActive ? traceGraph?.getSpanId(entry.spanRef) : null;
          const label = activeSpanId ?? spanName;
          const colorPresentation =
            entry.spanKeywords?.length && traceStyle.colorScheme?.getKeywordPresentation
              ? traceStyle.colorScheme.getKeywordPresentation({ keywords: entry.spanKeywords })
              : undefined;
          const color = colorPresentation?.color
            ? colorToRgbaCss(colorPresentation.color)
            : undefined;
          // Resolve only this bounded history entry, so changing the scheme also recolors old
          // selections without rebuilding history or retaining an extra trace-sized color cache.
          const liveStyle =
            traceGraph && traceSettings && traceGraph.getSpanName(entry.spanRef) != null
              ? getTraceSpanBadgeStyleForRef(
                  traceGraph,
                  entry.spanRef,
                  traceSettings,
                  traceStyle.colorScheme,
                )
              : undefined;
          const badgeBackgroundColor = liveStyle?.backgroundColor ?? entry.blockColor ?? color;
          const badgeTextColor = liveStyle?.color ?? entry.blockTextColor;
          const tooltip = entry.spanKeywords?.length
            ? colorPresentation?.description || spanName
            : spanName;
          const filterState = getTraceBreadcrumbFilterState(entry, traceGraph);
          const filterMask = filterState.filterMask;
          const isFiltered = filterState.isFiltered;
          const badgeStyle = badgeBackgroundColor
            ? {
                backgroundColor: badgeBackgroundColor,
                ...(badgeTextColor ? { color: badgeTextColor } : undefined),
              }
            : undefined;

          const crumbButton = (
            <button
              ref={isActive ? activeButtonRef : undefined}
              type="button"
              onClick={() => handleJump(index)}
              style={{ background: 'transparent', border: 0, padding: 0 }}
              className={cn(
                'group appearance-none border-0 bg-transparent p-0 flex max-w-[10rem] shrink-0 items-center rounded-[var(--ui-control-radius)] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive ? 'opacity-100' : 'opacity-100',
              )}
              aria-current={isActive ? 'step' : undefined}
            >
              <TraceSpanBadge
                appearance="context"
                className={cn(
                  'pointer-events-none min-w-0 shadow-none',
                  isActive ? 'ring-1 ring-[var(--ui-brand)]' : '',
                )}
                style={badgeStyle}
                maxLabelLength={20}
                label={String(label)}
                baseTooltipText={tooltip}
                filtered={isFiltered}
                filterMask={filterMask}
                blockRank={null}
                showRank={false}
                currentRank={activeRank}
                traceLabels={traceStyle.labels}
              />
            </button>
          );

          const crumbContent = tooltip ? (
            <WithTooltip tooltip={tooltip}>{crumbButton}</WithTooltip>
          ) : (
            crumbButton
          );

          return (
            <li key={`${entry.spanRef}-${index}`} className="flex shrink-0 items-center gap-1">
              <ChevronRight aria-hidden className="h-2.5 w-2.5 text-muted-foreground" />
              {crumbContent}
            </li>
          );
        })}
      </ol>
      <div className="flex shrink-0 items-center overflow-hidden rounded-[var(--ui-control-radius)] border border-[var(--ui-line)] bg-[var(--ui-surface)]">
        <WithTooltip tooltip="Previous breadcrumb">
          <button
            type="button"
            className="appearance-none border-0 bg-transparent p-0 inline-flex h-6 w-6 items-center justify-center text-muted-foreground transition-colors hover:bg-[var(--ui-brand-soft)] hover:text-[var(--ui-brand)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
            disabled={!canStepBack}
            onClick={() => handleStep(-1)}
            aria-label="Go to previous breadcrumb"
          >
            <ChevronLeft aria-hidden className="h-3.5 w-3.5" />
          </button>
        </WithTooltip>
        <WithTooltip tooltip="Next breadcrumb">
          <button
            type="button"
            className="appearance-none border-0 bg-transparent p-0 inline-flex h-6 w-6 items-center justify-center border-l border-[var(--ui-line)] text-muted-foreground transition-colors hover:bg-[var(--ui-brand-soft)] hover:text-[var(--ui-brand)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
            disabled={!canStepForward}
            onClick={() => handleStep(1)}
            aria-label="Go to next breadcrumb"
          >
            <ChevronRight aria-hidden className="h-3.5 w-3.5" />
          </button>
        </WithTooltip>
      </div>
    </nav>
  );
};

/**
 * Resolves breadcrumb filter state from the current graph before falling back to stored entry data.
 */
function getTraceBreadcrumbFilterState(
  entry: TraceBreadcrumbEntry,
  traceGraph: Readonly<TraceGraph> | null | undefined,
): { filterMask: TraceSpanFilterMask; isFiltered: boolean } {
  const graphHasSpan = traceGraph?.getSpanName(entry.spanRef) != null;
  if (traceGraph && graphHasSpan) {
    const reason = traceGraph.spanFilterReason(entry.spanRef);
    return {
      filterMask: reason.filterMask,
      isFiltered: reason.isFiltered,
    };
  }

  const filterMask = entry.filterMask ?? TRACE_SPAN_FILTER_MASK_NONE;
  return {
    filterMask,
    isFiltered: Boolean(entry.isFiltered) || filterMask !== TRACE_SPAN_FILTER_MASK_NONE,
  };
}
