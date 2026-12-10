import * as badgeStyles from '../utils/trace-span-badge-style';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_TRACE_STYLE, TRACE_SPAN_FILTER_MASK_SOURCE } from '../../trace';
import { BreadcrumbNavigator } from './breadcrumb-navigator';

import type { SpanRef, TraceGraph, TraceVisSettings } from '../../trace';
import type { TraceBreadcrumbEntry } from './breadcrumb-navigator';
import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  vi.restoreAllMocks();
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
});

describe('BreadcrumbNavigator', () => {
  it('uses current scheme colors instead of colors captured by old history entries', () => {
    const resolveStyle = vi.spyOn(badgeStyles, 'getTraceSpanBadgeStyleForRef').mockReturnValue({
      backgroundColor: 'rgb(34, 197, 94)',
      color: 'rgb(0, 0, 0)',
    });
    const traceGraph = createBreadcrumbTraceGraphFacade({ 1: 0, 2: 0 });
    const traceSettings = { traceColorSchemeId: 'activity' } as TraceVisSettings;
    const rendered = renderBreadcrumbNavigator({ traceGraph, traceSettings });
    expect(getBadgeElementByLabel(rendered, 'solid-span').style.backgroundColor).toBe(
      'rgb(34, 197, 94)',
    );
    expect(resolveStyle).toHaveBeenCalledWith(
      traceGraph,
      2,
      traceSettings,
      DEFAULT_TRACE_STYLE.colorScheme,
    );
  });

  it.each([0, 1])(
    'keeps filtered breadcrumbs muted and visible breadcrumbs filled with history index %i active',
    (activeIndex) => {
      const rendered = renderBreadcrumbNavigator({ activeIndex });

      const filteredBadge = getBadgeElementByLabel(rendered, 'filtered-span');
      const solidBadge = getBadgeElementByLabel(rendered, 'solid-span');

      expect(filteredBadge.classList.contains('bg-muted')).toBe(true);
      expect(filteredBadge.classList.contains('text-muted-foreground')).toBe(true);
      expect(filteredBadge.style.backgroundColor).not.toBe('rgb(120, 90, 60)');
      expect(solidBadge.classList.contains('bg-muted')).toBe(false);
      expect(solidBadge.classList.contains('text-muted-foreground')).toBe(false);
      expect(solidBadge.style.backgroundColor).toBe('rgb(1, 2, 3)');
      expect(solidBadge.dataset.spanBadge).toBe('context');
    },
  );

  it.each([0, 1])(
    'uses current graph filter state instead of stale breadcrumb fields with history index %i active',
    (activeIndex) => {
      const rendered = renderBreadcrumbNavigator({
        activeIndex,
        traceGraph: createBreadcrumbTraceGraphFacade({
          1: TRACE_SPAN_FILTER_MASK_SOURCE,
          2: 0,
        }),
        filteredEntryOverrides: {
          filterMask: null,
          isFiltered: false,
        },
        solidEntryOverrides: {
          filterMask: TRACE_SPAN_FILTER_MASK_SOURCE,
          isFiltered: true,
        },
      });

      const graphFilteredBadge = getBadgeElementByLabel(rendered, 'filtered-span');
      const graphVisibleBadge = getBadgeElementByLabel(rendered, 'solid-span');

      expect(graphFilteredBadge.classList.contains('bg-muted')).toBe(true);
      expect(graphFilteredBadge.classList.contains('text-muted-foreground')).toBe(true);
      expect(graphFilteredBadge.style.backgroundColor).not.toBe('rgb(120, 90, 60)');
      expect(graphVisibleBadge.classList.contains('bg-muted')).toBe(false);
      expect(graphVisibleBadge.classList.contains('text-muted-foreground')).toBe(false);
      expect(graphVisibleBadge.style.backgroundColor).toBe('rgb(1, 2, 3)');
      expect(graphVisibleBadge.dataset.spanBadge).toBe('context');
    },
  );

  it('renders compact history styling with a stronger current badge', () => {
    const rendered = renderBreadcrumbNavigator();
    const navigation = rendered.querySelector('[aria-label="Trace breadcrumb trail"]');
    const currentButton = rendered.querySelector('[aria-current="step"]');
    const currentBadge = getBadgeElementByLabel(rendered, 'filtered-span');
    const olderBadge = getBadgeElementByLabel(rendered, 'solid-span');

    expect(navigation?.textContent).toContain('History');
    expect(navigation?.className).toContain('bg-[var(--ui-surface)]');
    expect(navigation?.querySelector('ol')?.className).toContain('m-0');
    expect(navigation?.querySelector('ol')?.className).toContain('p-0');
    expect(navigation?.querySelector('ol')?.className).toContain('list-none');
    expect(currentButton?.textContent).toContain('filtered-span');
    expect(currentBadge.classList.contains('ring-1')).toBe(true);
    expect(currentBadge.classList.contains('ring-[var(--ui-brand)]')).toBe(true);
    expect(olderBadge.classList.contains('ring-1')).toBe(false);
  });

  it.each([
    [0, 'Go to previous breadcrumb', 'Go to next breadcrumb', 1, 2],
    [1, 'Go to next breadcrumb', 'Go to previous breadcrumb', 0, 1],
  ])(
    'steps from history index %i while disabling the boundary direction',
    (activeIndex, disabledLabel, enabledLabel, targetIndex, targetSpanRef) => {
      const goToBreadcrumb = vi.fn();
      const zoomToSpanRef = vi.fn();
      const rendered = renderBreadcrumbNavigator({
        activeIndex,
        goToBreadcrumb,
        zoomToSpanRef,
      });
      const disabledButton = getButton(rendered, disabledLabel);
      const enabledButton = getButton(rendered, enabledLabel);

      expect(disabledButton.classList.contains('h-6')).toBe(true);
      expect(enabledButton.classList.contains('h-6')).toBe(true);
      expect(disabledButton.disabled).toBe(true);
      expect(enabledButton.disabled).toBe(false);
      enabledButton.click();
      expect(goToBreadcrumb).toHaveBeenCalledWith(targetIndex);
      expect(zoomToSpanRef).toHaveBeenCalledWith(targetSpanRef);
    },
  );
});

/** Renders the breadcrumb navigator with one filtered entry and one legacy entry. */
function renderBreadcrumbNavigator(
  params: {
    /** Optional graph facade used to resolve current breadcrumb filter state. */
    traceGraph?: Readonly<TraceGraph>;
    /** Optional active settings for live colors. */
    traceSettings?: TraceVisSettings;
    /** Optional overrides applied to the first breadcrumb entry. */
    filteredEntryOverrides?: Partial<TraceBreadcrumbEntry>;
    /** Optional overrides applied to the second breadcrumb entry. */
    solidEntryOverrides?: Partial<TraceBreadcrumbEntry>;
    /** Active history entry. */
    activeIndex?: number;
    /** Callback invoked when history navigation changes the active entry. */
    goToBreadcrumb?: (index: number) => void;
    /** Callback invoked to center the selected history entry. */
    zoomToSpanRef?: (spanRef: SpanRef) => void;
  } = {},
): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  flushSync(() => {
    root?.render(
      <BreadcrumbNavigator
        traceStyle={DEFAULT_TRACE_STYLE}
        traceGraph={params.traceGraph}
        traceSettings={params.traceSettings}
        breadcrumb={[
          {
            spanRef: 1 as SpanRef,
            spanName: 'filtered-span',
            filterMask: TRACE_SPAN_FILTER_MASK_SOURCE,
            isFiltered: false,
            blockColor: 'rgb(120, 90, 60)',
            ...params.filteredEntryOverrides,
          },
          {
            spanRef: 2 as SpanRef,
            spanName: 'solid-span',
            blockColor: 'rgb(1, 2, 3)',
            ...params.solidEntryOverrides,
          },
        ]}
        activeIndex={params.activeIndex ?? 0}
        goToBreadcrumb={params.goToBreadcrumb ?? vi.fn()}
        zoomToSpanRef={params.zoomToSpanRef}
      />,
    );
  });

  return container;
}

/** Returns a required breadcrumb navigation button by its accessible label. */
function getButton(rendered: HTMLDivElement, label: string): HTMLButtonElement {
  const button = rendered.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  if (!button) {
    throw new Error(`Missing breadcrumb navigation button: ${label}`);
  }
  return button;
}

/** Builds the small TraceGraph surface BreadcrumbNavigator needs for filter state lookups. */
function createBreadcrumbTraceGraphFacade(
  testFilterMaskBySpanRef: Record<number, number>,
): Readonly<TraceGraph> {
  return {
    getSpanId: () => null,
    getSpanName: (spanRef: SpanRef) =>
      Object.prototype.hasOwnProperty.call(testFilterMaskBySpanRef, spanRef)
        ? `span-${String(spanRef)}`
        : null,
    spanFilterReason: (spanRef: SpanRef) => {
      const filterMask = testFilterMaskBySpanRef[spanRef] ?? 0;
      return {
        filterMask,
        isFiltered: filterMask !== 0,
        state: filterMask !== 0 ? 'filtered' : 'visible',
      };
    },
  } as unknown as Readonly<TraceGraph>;
}

/** Returns the rendered TraceSpanBadge root for a breadcrumb label. */
function getBadgeElementByLabel(rendered: HTMLDivElement, label: string): HTMLElement {
  const labelElement = [...rendered.querySelectorAll('span')].find(
    (element) => element.textContent === label && element.className.includes('select-none'),
  );
  const badgeElement = labelElement?.closest('.relative.group');
  if (!(badgeElement instanceof HTMLElement)) {
    throw new Error(`Missing breadcrumb badge for ${label}`);
  }
  return badgeElement;
}
