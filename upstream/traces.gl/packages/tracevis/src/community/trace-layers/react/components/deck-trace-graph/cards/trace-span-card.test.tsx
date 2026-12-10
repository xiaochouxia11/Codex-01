import { act, Profiler, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildJSONTrace,
  DEFAULT_TRACE_STYLE,
  materializeJSONTrace,
  TraceGraph,
} from '../../../../trace';
import { createRuntimeTraceGraph } from '../../../../trace/trace-graph/trace-graph-test-fixtures';
import {
  getRequiredSpanRef,
  getRequiredSpanRefBySpanId,
} from '../../../../trace/trace-graph/trace-graph-test-utils';
import { TraceSpanCard } from './trace-span-card';
import { TraceSpanCardSectionButtons } from './trace-span-card/trace-span-card';
import { TraceSpanHistogramsTab } from './trace-span-card/trace-span-card-tab-histogram';
import { TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX } from './trace-span-card/trace-span-card-types';

import type {
  JSONTrace,
  SpanRef,
  TraceCrossProcessEndpoint,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceProcess,
  TraceSameProcessDependency,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
  TraceVisSettings,
} from '../../../../trace';
import type {
  TraceSpanCardCustomTab,
  TraceSpanCardTabId,
  TraceSpanHistogramSpec,
} from './trace-span-card/trace-span-card-types';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';

function createTestTraceGraph(
  traceGraph: Parameters<typeof createRuntimeTraceGraph>[0],
  options?: Parameters<typeof createRuntimeTraceGraph>[1],
): TraceGraph {
  return createRuntimeTraceGraph(traceGraph, options);
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function getDependencyTableSpanTexts(rendered: HTMLDivElement): string[] {
  return getDependencyTableColumnTexts(rendered, 'Span').filter(
    (text) => !text.startsWith('...omitted'),
  );
}

function getDependencyTableMetricTexts(rendered: HTMLDivElement): string[] {
  return getDependencyTableColumnTexts(rendered, 'Wait');
}

/** Return non-empty dependency-table cell text for the named visible header. */
function getDependencyTableColumnTexts(rendered: HTMLDivElement, columnLabel: string): string[] {
  return [...rendered.querySelectorAll('table')].flatMap((table) => {
    if (table.closest('[hidden]')) return [];
    const headerIndex = [...table.querySelectorAll('thead th')].findIndex(
      (header) => getDependencyTableHeaderLabel(header) === columnLabel.toLowerCase(),
    );
    if (headerIndex < 0) {
      return [];
    }
    return [...table.querySelectorAll(`tbody tr td:nth-child(${headerIndex + 1})`)]
      .map((cell) => cell.textContent?.trim() ?? '')
      .filter(Boolean);
  });
}

/** Return non-empty dependency-table cell text under the header with one named select. */
function getDependencyTableSelectColumnTexts(
  rendered: HTMLDivElement,
  ariaLabel: string,
): string[] {
  return [...rendered.querySelectorAll('table')].flatMap((table) => {
    if (table.closest('[hidden]')) return [];
    const headerIndex = [...table.querySelectorAll('thead th')].findIndex(
      (header) => header.querySelector(`select[aria-label="${ariaLabel}"]`) !== null,
    );
    if (headerIndex < 0) {
      return [];
    }
    return [...table.querySelectorAll(`tbody tr td:nth-child(${headerIndex + 1})`)]
      .map((cell) => cell.textContent?.trim() ?? '')
      .filter(Boolean);
  });
}

/** Return one normalized dependency-table header label, including active timing picker values. */
function getDependencyTableHeaderLabel(header: Element): string {
  const select = header.querySelector('select');
  if (select instanceof HTMLSelectElement) {
    const ariaLabel = select.getAttribute('aria-label');
    if (ariaLabel?.endsWith(' visibility')) {
      return ariaLabel.slice(0, -' visibility'.length).toLowerCase();
    }
    return select.selectedOptions[0]?.textContent?.trim().toLowerCase() ?? '';
  }
  return header.textContent?.trim().toLowerCase() ?? '';
}

function getFilteredBadgeTexts(rendered: HTMLDivElement): string[] {
  return [...rendered.querySelectorAll('.border-muted-foreground')]
    .map((element) => element.textContent?.trim() ?? '')
    .filter(Boolean);
}

function getChildDepths(rendered: HTMLDivElement): string[] {
  return [...rendered.querySelectorAll('[data-child-depth]')]
    .map((element) => element.getAttribute('data-child-depth') ?? '')
    .filter(Boolean);
}

/** Returns the compact rendered indentation levels from child-row badge wrappers. */
function getChildIndentationLevels(rendered: HTMLDivElement): string[] {
  return [...rendered.querySelectorAll('[data-child-indent-level]')]
    .map((element) => element.getAttribute('data-child-indent-level') ?? '')
    .filter(Boolean);
}

function getHistogramCountTickTexts(rendered: HTMLDivElement): string[] {
  return [...rendered.querySelectorAll('.h-14.w-6 span')]
    .map((element) => element.textContent?.trim() ?? '')
    .filter(Boolean);
}

function getHistogramBarHeights(rendered: HTMLDivElement, ariaLabel: string): number[] {
  const svg = rendered.querySelector(`svg[aria-label="${ariaLabel}"]`);
  return [...(svg?.querySelectorAll('rect[data-histogram-bar="true"]') ?? [])].map((bar) =>
    Number(bar.getAttribute('height') ?? '0'),
  );
}

function getTraceSpanCardTabBody(rendered: HTMLDivElement): HTMLDivElement {
  const tabBody = [...rendered.querySelectorAll('[data-testid="trace-span-card-tab-body"]')].find(
    (element) => !element.closest('[hidden]'),
  );
  if (!(tabBody instanceof HTMLDivElement)) {
    throw new Error('Missing trace span card tab body');
  }
  return tabBody;
}

function clickButton(rendered: HTMLDivElement, label: string) {
  const button = [...rendered.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) {
    throw new Error(`Missing button: ${label}`);
  }
  flushSync(() => {
    button.click();
  });
}

function doubleClickButton(rendered: HTMLDivElement, label: string) {
  const button = [...rendered.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) {
    throw new Error(`Missing button: ${label}`);
  }
  flushSync(() => {
    button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
}

function changeSelectValue(rendered: HTMLDivElement, ariaLabel: string, value: string) {
  const select = [...rendered.querySelectorAll('select')].find(
    (candidate) =>
      !candidate.closest('[hidden]') && candidate.getAttribute('aria-label') === ariaLabel,
  );
  if (!(select instanceof HTMLSelectElement)) {
    throw new Error(`Missing select: ${ariaLabel}`);
  }
  flushSync(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** Return the current value for one select identified by its accessible label. */
function getSelectValue(rendered: HTMLDivElement, ariaLabel: string): string {
  const select = [...rendered.querySelectorAll('select')].find(
    (candidate) => candidate.getAttribute('aria-label') === ariaLabel,
  );
  if (!(select instanceof HTMLSelectElement)) {
    throw new Error(`Missing select: ${ariaLabel}`);
  }
  return select.value;
}

function hoverHistogramBar(rendered: HTMLDivElement, ariaLabel: string, index = 0) {
  const svg = rendered.querySelector(`svg[aria-label="${ariaLabel}"]`);
  const hitbox = svg?.querySelectorAll('rect[data-histogram-hitbox="true"]')[index];
  if (!(hitbox instanceof SVGRectElement)) {
    throw new Error(`Missing histogram hitbox ${index} for ${ariaLabel}`);
  }
  flushSync(() => {
    hitbox.focus();
  });
}

function rerenderTraceSpanCard(params: {
  span: TraceSpan;
  traceGraph: JSONTrace;
  interactive?: boolean;
  /** Optional incoming-dependency tab label and corresponding table filter. */
  dependencyTabLabel?: string;
  allDependencyTabLabel?: string;
  showChildrenTab?: boolean;
  showCrossProcessDependencies?: boolean;
  /** Caller-selected active tab restored into the interactive card. */
  selectedTab?: TraceSpanCardTabId;
  /** Callback fired when the interactive card selects another tab. */
  onSelectedTabChange?: (selectedTab: TraceSpanCardTabId) => void;
  selectedTabStorageKey?: string;
  tabBodyHeightPx?: number;
}) {
  const traceGraph = createTestTraceGraph(params.traceGraph, {});
  const tabOptions = {
    dependencyLabel: params.dependencyTabLabel,
    allDependencyLabel: params.allDependencyTabLabel,
    showChildren: params.showChildrenTab,
    showCrossProcessDependencies: params.showCrossProcessDependencies,
  };
  flushSync(() => {
    root?.render(
      <TraceSpanCard
        spanRef={getRequiredSpanRef(traceGraph, params.span)}
        traceGraph={traceGraph}
        tabOptions={tabOptions}
        traceLabels={DEFAULT_TRACE_STYLE.labels}
        traceStyle={DEFAULT_TRACE_STYLE}
        traceSettings={{} as TraceVisSettings}
        interactive={params.interactive ?? true}
        selectedTab={params.selectedTab}
        onSelectedTabChange={params.onSelectedTabChange}
        selectedTabStorageKey={params.selectedTabStorageKey}
        tabBodyHeightPx={params.tabBodyHeightPx}
      />,
    );
  });

  return container!;
}
function createParentChainGraph(parentCount: number): {
  span: TraceSpan;
  traceGraph: JSONTrace;
} {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };

  const spans: TraceSpan[] = [];
  const sameProcessDependencies: TraceSameProcessDependency[] = [];

  for (let index = 0; index < parentCount + 1; index += 1) {
    const spanId =
      index < parentCount ? (`parent-${index + 1}` as TraceSpanId) : ('child' as TraceSpanId);
    const name = index < parentCount ? `parent-${index + 1}` : 'child';
    const span: TraceSpan = {
      type: 'trace-span',
      spanId,
      threadId: thread.threadId,
      processName: processId,
      name,
      keywords: [],
      primaryTimingKey: 'default',
      timings: {
        default: {
          status: 'finished',
          startTimeMs: index,
          endTimeMs: index + 1,
          durationMs: 1,
          durationMsAsString: '1ms',
        },
      },
      sameProcessDependencyIds: [],
      sameProcessDependencies: [],
      crossProcessEndpointId: null,
      crossProcessDependencyEndpoints: [],
    };
    spans.push(span);
  }

  for (let index = 0; index < parentCount; index += 1) {
    const startBlock = spans[index];
    const endBlock = spans[index + 1];
    if (!startBlock || !endBlock) {
      continue;
    }
    const dependencyId = `dep-${index + 1}` as TraceDependencyId;
    const dependency: TraceSameProcessDependency = {
      type: 'trace-same-process-dependency',
      dependencyId,
      startSpanId: startBlock.spanId,
      endSpanId: endBlock.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    };
    endBlock.sameProcessDependencyIds.push(dependencyId);
    sameProcessDependencies.push(dependency);
  }

  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies,
    remoteDependencies: [],
  };

  return {
    span: spans[spans.length - 1]!,
    traceGraph: buildJSONTrace([process], [], { name: 'parent-chain' }),
  };
}

function renderTraceSpanCard(params?: {
  retainVisitedTabs?: boolean;
  childrenLabel?: string;
  spanFilter?: string;
  parentCount?: number;
  interactive?: boolean;
  /** Whether the interactive card should fill the available parent height. */
  fillAvailableHeight?: boolean;
  /** Optional compact actions displayed on the inspected span's title row. */
  inspectorActions?: ReactNode;
  /** Optional host-owned badge displayed beside the span name. */
  renderSpanHeaderBadge?: () => ReactNode;
  /** Callback when a block badge is double-clicked. */
  onSpanDoubleClick?: (spanRef: SpanRef, action: 'select' | 'select-and-focus') => void;
  traceGraph?: JSONTrace;
  span?: TraceSpan;
  traceRunSummaryAggregationKey?: string;
  timezone?: string;
  dependencyTabLabel?: string;
  outgoingDependencyTabLabel?: string;
  allDependencyTabLabel?: string;
  alwaysShowAllInteractiveTabs?: boolean;
  showChildrenTab?: boolean;
  showOutgoingDependenciesTab?: boolean;
  showCrossProcessDependencies?: boolean;
  showHoverDependencyTable?: boolean;
  dependencyMetric?: 'wait' | 'duration';
  /** Same-process dependency render filter used to verify inspector data is not render-filtered. */
  sameProcessDependencyMode?: TraceVisSettings['sameProcessDependencyMode'];
  selectedTabStorageKey?: string;
  /** Caller-selected active tab restored into the interactive card. */
  selectedTab?: TraceSpanCardTabId;
  /** Callback fired when the interactive card selects another tab. */
  onSelectedTabChange?: (selectedTab: TraceSpanCardTabId) => void;
  traversalContent?: ReactNode;
  customTabs?: TraceSpanCardCustomTab[];
  tabBodyHeightPx?: number;
}) {
  const fallbackGraph = createParentChainGraph(params?.parentCount ?? 7);
  const span = params?.span ?? fallbackGraph.span;
  const sourceTraceGraph = params?.traceGraph ?? fallbackGraph.traceGraph;
  const traceGraph = createTestTraceGraph(sourceTraceGraph, {
    spanFilters: params?.spanFilter ? params.spanFilter.split('|').filter(Boolean) : undefined,
  });
  const tabOptions = {
    dependencyLabel: params?.dependencyTabLabel,
    childrenLabel: params?.childrenLabel,
    outgoingDependencyLabel: params?.outgoingDependencyTabLabel,
    allDependencyLabel: params?.allDependencyTabLabel,
    alwaysShowAll: params?.alwaysShowAllInteractiveTabs,
    showChildren: params?.showChildrenTab,
    showOutgoingDependencies: params?.showOutgoingDependenciesTab,
    showCrossProcessDependencies: params?.showCrossProcessDependencies,
    showHoverDependencyTable: params?.showHoverDependencyTable,
    dependencyMetric: params?.dependencyMetric,
    renderSpanHeaderBadge: params?.renderSpanHeaderBadge,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  flushSync(() => {
    root?.render(
      <TraceSpanCard
        spanRef={getRequiredSpanRef(traceGraph, span)}
        traceGraph={traceGraph}
        inspectorActions={params?.inspectorActions}
        tabOptions={tabOptions}
        traversalContent={params?.traversalContent}
        customTabs={params?.customTabs}
        traceLabels={DEFAULT_TRACE_STYLE.labels}
        traceStyle={DEFAULT_TRACE_STYLE}
        traceSettings={
          {
            spanFilter: params?.spanFilter,
            traceRunSummaryAggregationKey: params?.traceRunSummaryAggregationKey,
            timezone: params?.timezone,
            sameProcessDependencyMode: params?.sameProcessDependencyMode,
          } as TraceVisSettings
        }
        interactive={params?.interactive ?? true}
        retainVisitedTabs={params?.retainVisitedTabs}
        fillAvailableHeight={params?.fillAvailableHeight}
        onSpanDoubleClick={params?.onSpanDoubleClick}
        selectedTab={params?.selectedTab}
        onSelectedTabChange={params?.onSelectedTabChange}
        selectedTabStorageKey={params?.selectedTabStorageKey}
        tabBodyHeightPx={params?.tabBodyHeightPx}
      />,
    );
  });

  return container;
}

function renderTraceSpanHistogramsTab(params?: {
  histograms?: TraceSpanHistogramSpec[];
  interactive?: boolean;
}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const histograms = params?.histograms ?? [
    createTraceSpanHistogramSpec({ id: 'duration', title: 'Duration' }),
    createTraceSpanHistogramSpec({ id: 'completion', title: 'Completion' }),
  ];

  flushSync(() => {
    root?.render(
      <TraceSpanHistogramsTab histograms={histograms} interactive={params?.interactive} />,
    );
  });

  return container;
}

function createTraceSpanHistogramSpec(params: {
  id: string;
  title: string;
  buckets?: number[];
}): TraceSpanHistogramSpec {
  const buckets = params.buckets ?? [1, 3, 2];
  return {
    id: params.id,
    title: params.title,
    ariaLabel: `${params.title} histogram`,
    buckets,
    lowerBoundMs: 0,
    upperBoundMs: 30,
    lowerBoundLabel: '0ms',
    upperBoundLabel: '30ms',
    totalCount: buckets.reduce((sum, bucket) => sum + bucket, 0),
    maxCount: buckets.reduce((maxCount, bucket) => Math.max(maxCount, bucket), 0),
    getDisplayValueMs: (valueMs: number) => valueMs,
    formatValueLabel: (valueMs: number) => `${valueMs}ms`,
  };
}

function createGraphWithChildren(): { span: TraceSpan; traceGraph: JSONTrace } {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };

  const selected: TraceSpan = {
    type: 'trace-span',
    spanId: 'selected' as TraceSpanId,
    threadId: thread.threadId,
    processName: processId,
    name: 'selected',
    keywords: [],
    primaryTimingKey: 'default',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: 0,
        endTimeMs: 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };

  const childLater: TraceSpan = {
    ...selected,
    spanId: 'child-later' as TraceSpanId,
    name: 'child-later',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: 20,
        endTimeMs: 21,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
  };
  const childEarlier: TraceSpan = {
    ...selected,
    spanId: 'child-earlier' as TraceSpanId,
    name: 'child-earlier',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: 10,
        endTimeMs: 11,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
  };
  const unrelated: TraceSpan = {
    ...selected,
    spanId: 'unrelated' as TraceSpanId,
    name: 'unrelated',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: 5,
        endTimeMs: 6,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
  };

  const sameProcessDependencies: TraceSameProcessDependency[] = [
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-child-later' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: childLater.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-child-earlier' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: childEarlier.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-unrelated' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: unrelated.spanId,
      keywords: new Set(),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
  ];

  const spans = [selected, childLater, childEarlier, unrelated];
  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies,
    remoteDependencies: [],
  };

  return {
    span: selected,
    traceGraph: buildJSONTrace([process], [], { name: 'children-tab' }),
  };
}

function buildChildBlock(params: {
  spanId: string | TraceSpanId;
  threadId: TraceThreadId;
  name?: string;
  startTimeMs: number;
  endTimeMs: number;
  processName?: string;
}): TraceSpan {
  return {
    type: 'trace-span',
    spanId: params.spanId as TraceSpanId,
    threadId: params.threadId,
    processName: params.processName ?? 'rank-1',
    name: params.name ?? String(params.spanId),
    keywords: [],
    primaryTimingKey: 'default',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: params.startTimeMs,
        endTimeMs: params.endTimeMs,
        durationMs: params.endTimeMs - params.startTimeMs,
        durationMsAsString: `${params.endTimeMs - params.startTimeMs}ms`,
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
  };
}

function createGraphWithRecursiveChildren(): { span: TraceSpan; traceGraph: JSONTrace } {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };

  const selected = buildChildBlock({
    spanId: 'selected',
    threadId: thread.threadId,
    name: 'selected',
    startTimeMs: 0,
    endTimeMs: 1,
  });
  const childOne = buildChildBlock({
    spanId: 'child-one',
    threadId: thread.threadId,
    name: 'child-one',
    startTimeMs: 10,
    endTimeMs: 11,
  });
  const childTwo = buildChildBlock({
    spanId: 'child-two',
    threadId: thread.threadId,
    name: 'child-two',
    startTimeMs: 15,
    endTimeMs: 16,
  });
  const childThree = buildChildBlock({
    spanId: 'child-three',
    threadId: thread.threadId,
    name: 'child-three',
    startTimeMs: 20,
    endTimeMs: 21,
  });
  const grandChildOneA = buildChildBlock({
    spanId: 'grandchild-one-a',
    threadId: thread.threadId,
    name: 'grandchild-one-a',
    startTimeMs: 11,
    endTimeMs: 12,
  });
  const grandChildOneB = buildChildBlock({
    spanId: 'grandchild-one-b',
    threadId: thread.threadId,
    name: 'grandchild-one-b',
    startTimeMs: 13,
    endTimeMs: 14,
  });
  const grandChildTwoA = buildChildBlock({
    spanId: 'grandchild-two-a',
    threadId: thread.threadId,
    name: 'grandchild-two-a',
    startTimeMs: 16,
    endTimeMs: 17,
  });

  const spans = [
    selected,
    childOne,
    childTwo,
    childThree,
    grandChildOneA,
    grandChildOneB,
    grandChildTwoA,
  ];
  const sameProcessDependencies: TraceSameProcessDependency[] = [
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-child-one' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: childOne.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-child-two' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: childTwo.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-child-three' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: childThree.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-child-one-grand-one-a' as TraceDependencyId,
      startSpanId: childOne.spanId,
      endSpanId: grandChildOneA.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-child-one-grand-one-b' as TraceDependencyId,
      startSpanId: childOne.spanId,
      endSpanId: grandChildOneB.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-child-two-grand-two-a' as TraceDependencyId,
      startSpanId: childTwo.spanId,
      endSpanId: grandChildTwoA.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
  ];

  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies,
    remoteDependencies: [],
  };

  return {
    span: selected,
    traceGraph: buildJSONTrace([process], [], { name: 'recursive-children-tab' }),
  };
}

function createGraphWithFilteredChildren(): { span: TraceSpan; traceGraph: JSONTrace } {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };

  const visibleRoot = buildChildBlock({
    spanId: 'selected',
    threadId: thread.threadId,
    name: 'selected',
    startTimeMs: 0,
    endTimeMs: 1,
  });
  const filteredChild = buildChildBlock({
    spanId: 'filtered-child',
    threadId: thread.threadId,
    name: 'filtered-child',
    startTimeMs: 10,
    endTimeMs: 11,
  });
  const visibleGrandchild = buildChildBlock({
    spanId: 'visible-grandchild',
    threadId: thread.threadId,
    name: 'visible-grandchild',
    startTimeMs: 12,
    endTimeMs: 13,
  });

  const sameProcessDependencies: TraceSameProcessDependency[] = [
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-filtered' as TraceDependencyId,
      startSpanId: visibleRoot.spanId,
      endSpanId: filteredChild.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-filtered-visible' as TraceDependencyId,
      startSpanId: filteredChild.spanId,
      endSpanId: visibleGrandchild.spanId,
      keywords: new Set(['PARENT']),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
  ];

  const spans = [visibleRoot, filteredChild, visibleGrandchild];
  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies,
    remoteDependencies: [],
  };

  return {
    span: visibleRoot,
    traceGraph: buildJSONTrace([process], [], { name: 'filtered-children-tab' }),
  };
}

function createGraphWithFilteredDependencySource(): { span: TraceSpan; traceGraph: JSONTrace } {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };

  const filteredDependencySource = buildChildBlock({
    spanId: 'filtered-dependency-source',
    threadId: thread.threadId,
    name: 'filtered-dependency-source',
    startTimeMs: 10,
    endTimeMs: 11,
  });
  const selected = buildChildBlock({
    spanId: 'selected',
    threadId: thread.threadId,
    name: 'selected',
    startTimeMs: 12,
    endTimeMs: 13,
  });

  const sameProcessDependencies: TraceSameProcessDependency[] = [
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-filtered-selected' as TraceDependencyId,
      startSpanId: filteredDependencySource.spanId,
      endSpanId: selected.spanId,
      keywords: new Set<string>(),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
  ];

  const spans = [filteredDependencySource, selected];
  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies,
    remoteDependencies: [],
  };

  return {
    span: selected,
    traceGraph: buildJSONTrace([process], [], { name: 'filtered-dependency-source' }),
  };
}

function createGraphWithDirectionalDependencies(): { span: TraceSpan; traceGraph: JSONTrace } {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };
  const incomingSource = buildChildBlock({
    spanId: 'incoming-source',
    threadId: thread.threadId,
    startTimeMs: 0,
    endTimeMs: 1,
  });
  const selected = buildChildBlock({
    spanId: 'selected',
    threadId: thread.threadId,
    startTimeMs: 2,
    endTimeMs: 3,
  });
  const outgoingTarget = buildChildBlock({
    spanId: 'outgoing-target',
    threadId: thread.threadId,
    startTimeMs: 4,
    endTimeMs: 5,
  });
  const filteredOutgoingTarget = buildChildBlock({
    spanId: 'filtered-outgoing-target',
    threadId: thread.threadId,
    startTimeMs: 6,
    endTimeMs: 7,
  });
  const sameProcessDependencies: TraceSameProcessDependency[] = [
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-incoming-selected' as TraceDependencyId,
      startSpanId: incomingSource.spanId,
      endSpanId: selected.spanId,
      keywords: new Set<string>(),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-outgoing' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: outgoingTarget.spanId,
      keywords: new Set<string>(),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
    {
      type: 'trace-same-process-dependency',
      dependencyId: 'dep-selected-filtered-outgoing' as TraceDependencyId,
      startSpanId: selected.spanId,
      endSpanId: filteredOutgoingTarget.spanId,
      keywords: new Set<string>(),
      waitMode: 'start-to-start',
      bidirectional: false,
      waitTimeMs: 0,
    },
  ];
  const spans = [incomingSource, selected, outgoingTarget, filteredOutgoingTarget];
  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans,
    spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies,
    remoteDependencies: [],
  };

  return {
    span: selected,
    traceGraph: buildJSONTrace([process], [], { name: 'directional-dependencies' }),
  };
}

function createGraphWithManyChildren(blockCount: number): {
  span: TraceSpan;
  traceGraph: JSONTrace;
} {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };
  const selected = buildChildBlock({
    spanId: 'selected',
    threadId: thread.threadId,
    name: 'selected',
    startTimeMs: 0,
    endTimeMs: 1,
  });
  const descendants = Array.from({ length: blockCount }, (_, index) =>
    buildChildBlock({
      spanId: `descendant-${index + 1}`,
      threadId: thread.threadId,
      name: `descendant-${index + 1}`,
      startTimeMs: index + 1,
      endTimeMs: index + 2,
    }),
  );

  const sameProcessDependencies = descendants.map(
    (descendant) =>
      ({
        type: 'trace-same-process-dependency',
        dependencyId: `dep-selected-${descendant.spanId}` as TraceDependencyId,
        startSpanId: selected.spanId,
        endSpanId: descendant.spanId,
        keywords: new Set(['PARENT']),
        waitMode: 'start-to-start',
        bidirectional: false,
        waitTimeMs: 0,
      }) satisfies TraceSameProcessDependency,
  );

  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [selected, ...descendants],
    spanMap: Object.fromEntries([selected, ...descendants].map((span) => [span.spanId, span])),
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies,
    remoteDependencies: [],
  };

  return {
    span: selected,
    traceGraph: buildJSONTrace([process], [], { name: 'many-children-tab' }),
  };
}

function createLeafBlockGraph(
  startTimeMs = 0,
  userData?: Record<string, unknown>,
): { span: TraceSpan; traceGraph: JSONTrace } {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };

  const leaf: TraceSpan = {
    type: 'trace-span',
    spanId: 'leaf' as TraceSpanId,
    threadId: thread.threadId,
    processName: processId,
    name: 'leaf',
    keywords: [],
    primaryTimingKey: 'default',
    timings: {
      default: {
        status: 'finished',
        startTimeMs,
        endTimeMs: startTimeMs + 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: null,
    crossProcessDependencyEndpoints: [],
    userData,
  };

  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [leaf],
    spanMap: { [leaf.spanId]: leaf },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };

  return {
    span: leaf,
    traceGraph: buildJSONTrace([process], [], { name: 'leaf' }),
  };
}

function createGraphWithCrossProcessEndpoint(): { span: TraceSpan; traceGraph: JSONTrace } {
  const processId = 'rank-1';
  const thread: TraceThread = {
    type: 'trace-thread',
    name: 'thread-1',
    threadId: 'thread-1' as TraceThreadId,
    processId,
  };

  const endpoint: TraceCrossProcessEndpoint = {
    type: 'cross-process-dependency-endpoint',
    endpointId: 'endpoint-1' as TraceCrossProcessEndpointId,
    spanId: 'selected-with-cross' as TraceSpanId,
    startRankNum: 0,
    endRankNum: 5,
    waitTimeMs: 12,
    waiting: false,
    waitNotFinished: false,
  };

  const span: TraceSpan = {
    type: 'trace-span',
    spanId: 'selected-with-cross' as TraceSpanId,
    threadId: thread.threadId,
    processName: processId,
    name: 'selected-with-cross',
    keywords: [],
    primaryTimingKey: 'default',
    timings: {
      default: {
        status: 'finished',
        startTimeMs: 0,
        endTimeMs: 1,
        durationMs: 1,
        durationMsAsString: '1ms',
      },
    },
    sameProcessDependencyIds: [],
    sameProcessDependencies: [],
    crossProcessEndpointId: endpoint.endpointId,
    crossProcessDependencyEndpoints: [endpoint],
  };

  const process: TraceProcess = {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [span],
    spanMap: { [span.spanId]: span },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };

  return {
    span,
    traceGraph: buildJSONTrace([process], [], { name: 'cross-process-endpoint' }),
  };
}

afterEach(() => {
  root?.unmount();
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = '';
  window.localStorage.clear();
});

describe('TraceSpanCard', () => {
  it('uses the inspector surface color for the interactive card background', () => {
    const rendered = renderTraceSpanCard();

    expect(
      rendered.querySelector('[data-testid="trace-span-card-interactive"]')?.className,
    ).toContain('bg-[var(--ui-surface)]');
  });

  it('fills the available inspector height through the active tab content', () => {
    const rendered = renderTraceSpanCard({ fillAvailableHeight: true });
    const interactiveCard = rendered.querySelector('[data-testid="trace-span-card-interactive"]');
    const sections = rendered.querySelector('[data-testid="trace-span-card-sections"]');
    const activePanel = rendered.querySelector('[role="tabpanel"]');

    expect(interactiveCard?.className).toContain('h-full');
    expect(interactiveCard?.className).toContain('min-h-0');
    expect(interactiveCard?.className).toContain('flex-1');
    expect(sections?.className).toContain('min-h-0');
    expect(sections?.className).toContain('flex-1');
    expect(activePanel?.className).toContain('min-h-0');
    expect(activePanel?.className).toContain('flex-1');
    expect(activePanel?.className).toContain('[&>[data-testid=trace-span-card-tab-body]]:flex-1');
  });

  it('uses the compact hover-card header and summary styling in the inspector', () => {
    const rendered = renderTraceSpanCard();
    const titleRow = rendered.querySelector('[data-testid="trace-span-card-title-row"]');
    const details = rendered.querySelector('[data-testid="trace-span-card-details"]');
    const summary = rendered.querySelector('[data-testid="trace-span-card-summary"]');

    expect(titleRow?.className).toContain('border-b');
    expect(titleRow?.className).toContain('px-2.5');
    expect(titleRow?.className).toContain('py-1.5');
    expect(details?.className).toContain('flex');
    expect(details?.className).toContain('flex-wrap');
    expect(details?.className).not.toContain('grid');
    expect(details?.className).toContain('gap-y-0.5');
    expect(details?.className).toContain('px-2.5');
    expect(details?.className).toContain('py-1');
    expect(summary?.className).toContain('inspector-timing-grid');
    expect(summary?.querySelectorAll('strong')).toHaveLength(4);
    expect(summary?.className).not.toContain('bg-muted/30');
  });

  it('keeps each header detail pair together while allowing the detail row to wrap', () => {
    const rendered = renderTraceSpanCard();
    const details = rendered.querySelector('[data-testid="trace-span-card-details"]');
    const detailPairs = [...(details?.children ?? [])];

    expect(details?.className).toContain('flex-wrap');
    expect(detailPairs).not.toHaveLength(0);
    for (const detailPair of detailPairs) {
      expect(detailPair.className).toContain('shrink-0');
      expect(detailPair.className).toContain('max-w-full');
    }
  });

  it('uses first-letter capitalization for interactive card labels', () => {
    const rendered = renderTraceSpanCard();
    const titleContent = rendered.querySelector('[data-testid="trace-span-card-title-content"]');
    const details = rendered.querySelector('[data-testid="trace-span-card-details"]');

    expect(titleContent?.textContent).toContain('Span');
    expect(titleContent?.textContent).not.toContain('SPAN');
    expect(details?.textContent).toContain('Process');
    expect(details?.textContent).toContain('Thread');
    expect(details?.textContent).not.toContain('PROCESS');
    expect(details?.textContent).not.toContain('THREAD');
  });

  it('renders a host-owned badge beside the span name', () => {
    const rendered = renderTraceSpanCard({
      renderSpanHeaderBadge: () => <span data-testid="activity-badge">GPU kernel</span>,
    });

    const titleContent = rendered.querySelector('[data-testid="trace-span-card-title-content"]');
    expect(titleContent?.querySelector('[data-testid="activity-badge"]')?.textContent).toBe(
      'GPU kernel',
    );
  });

  it('renders interactive process and thread values with bold weight', () => {
    const rendered = renderTraceSpanCard();
    const processValue = rendered.querySelector('[data-testid="trace-span-card-process-value"]');
    const threadValue = rendered.querySelector('[data-testid="trace-span-card-thread-value"]');

    expect(processValue?.className).toContain('font-semibold');
    expect(threadValue?.className).toContain('font-semibold');
  });

  it('renders static process and thread values with bold weight', () => {
    const rendered = renderTraceSpanCard({ interactive: false });
    const processValue = rendered.querySelector('[data-testid="trace-span-card-process-value"]');
    const threadValue = rendered.querySelector('[data-testid="trace-span-card-thread-value"]');

    expect(processValue?.className).toContain('font-semibold');
    expect(threadValue?.className).toContain('font-semibold');
  });

  it('uses smaller typography for the passive hover card', () => {
    const rendered = renderTraceSpanCard({ interactive: false });
    const title = rendered.querySelector('[data-testid="trace-span-card-title-content"]');
    const details = rendered.querySelector('[data-testid="trace-span-card-details"]');
    const summary = rendered.querySelector('[data-testid="trace-span-card-summary"]');

    expect(title?.className).toContain('text-[11px]');
    expect(details?.className).toContain('text-[11px]');
    expect(summary?.className).toContain('text-[11px]');
  });

  it('shows a labeled visibility badge beside the selected span badge', () => {
    const rendered = renderTraceSpanCard();

    const visibilityBadge = rendered.querySelector('[aria-label="Span Visibility: Visible"]');
    const titleContent = rendered.querySelector('[data-testid="trace-span-card-title-content"]');
    const spanBadgeButton = [...rendered.querySelectorAll('button')].find(
      (button) => button.textContent === 'child',
    );

    expect(visibilityBadge?.querySelectorAll('svg')).toHaveLength(1);
    expect(visibilityBadge?.querySelector('.lucide-eye')).not.toBeNull();
    expect(visibilityBadge?.textContent).toBe('Visible');
    expect(visibilityBadge?.getAttribute('data-state')).toBe('visible');
    expect(visibilityBadge?.className).toContain('bg-secondary');
    expect(visibilityBadge?.className).toContain('text-secondary-foreground');
    expect(titleContent?.contains(spanBadgeButton ?? null)).toBe(true);
    expect(titleContent?.contains(visibilityBadge)).toBe(true);
    expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

    act(() => {
      visibilityBadge?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });

    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Span Visibility: Visible',
    );
  });

  it('shows the visibility tooltip when the badge receives keyboard focus', () => {
    const rendered = renderTraceSpanCard();
    const visibilityBadge = rendered.querySelector('[aria-label="Span Visibility: Visible"]');

    expect(visibilityBadge?.getAttribute('tabindex')).toBe('0');

    act(() => {
      visibilityBadge?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });

    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Span Visibility: Visible',
    );
  });

  it('keeps span visibility out of noninteractive hover cards', () => {
    const rendered = renderTraceSpanCard({ interactive: false });

    expect(rendered.querySelector('[aria-label^="Span Visibility:"]')).toBeNull();
  });

  it('matches the inspector span badge radius to the hover-tooltip span badge', () => {
    const inspector = renderTraceSpanCard();
    const inspectorBadge = inspector.querySelector(
      '[data-testid="trace-span-card-title-content"] .group',
    );
    const hoverCard = renderTraceSpanCard({ interactive: false });
    const hoverBadge = hoverCard.querySelector(
      '[data-testid="trace-span-card-title-content"] .group',
    );

    expect(inspectorBadge?.className).toContain('rounded');
    expect(inspectorBadge?.className).not.toContain('rounded-xl');
    expect(hoverBadge?.className).toContain('rounded');
    expect(hoverBadge?.className).not.toContain('rounded-xl');
  });

  it('keeps inspector actions on the same header row as the selected span name', () => {
    const rendered = renderTraceSpanCard({
      inspectorActions: <button type="button">Go To</button>,
    });
    const actionButton = [...rendered.querySelectorAll('button')].find(
      (button) => button.textContent === 'Go To',
    );
    const titleRow = actionButton?.closest('.justify-between');

    expect(actionButton?.textContent).toBe('Go To');
    expect(titleRow).not.toBeNull();
    expect(titleRow?.textContent).toContain('child');
  });

  it('shows the four nearest hover parents before the omitted parent summary', () => {
    const rendered = renderTraceSpanCard({ parentCount: 7, interactive: false });

    expect(rendered.querySelector('[data-testid="trace-span-card-tab-body"]')).toBeNull();
    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-6',
      'parent-5',
      'parent-4',
      'omitted 3 parent spans',
    ]);
  });

  it('hides the dependency table when the hover card disables it', () => {
    const rendered = renderTraceSpanCard({
      parentCount: 7,
      interactive: false,
      showHoverDependencyTable: false,
    });

    expect(rendered.querySelector('table')).toBeNull();
    expect(rendered.textContent).not.toContain('has no parents');
  });

  it('shows the visible stitched parent chain in the popup when intermediate parents are filtered', () => {
    const rendered = renderTraceSpanCard({
      spanFilter: 'parent-2|parent-4|parent-6',
      interactive: false,
    });
    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-5',
      'parent-3',
      'parent-1',
    ]);
  });

  it('shows a hidden-parent notice when the hover chain starts with filtered parents', () => {
    const rendered = renderTraceSpanCard({
      spanFilter: 'parent-6|parent-7',
      interactive: false,
    });

    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'omitting 2 hidden parent spans',
      'parent-5',
      'parent-4',
      'parent-3',
      'parent-2',
      'parent-1',
    ]);
  });

  it('shows filtered parents by default when intermediate parents are filtered', () => {
    const rendered = renderTraceSpanCard({
      parentCount: 7,
      spanFilter: 'parent-2|parent-4|parent-6',
      interactive: true,
    });

    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-6',
      'parent-5',
      'parent-4',
      'parent-3',
      'parent-2',
      'parent-1',
    ]);
    expect(rendered.textContent).not.toContain('...omitted');
  });

  it('does not apply same-process dependency render filters to inspector parent rows', () => {
    const rendered = renderTraceSpanCard({
      parentCount: 1,
      interactive: true,
      sameProcessDependencyMode: 'warnings',
    });

    expect(getDependencyTableSpanTexts(rendered)).toContain('parent-1');
  });

  it('shows filtered parents by default and hides them when Visible Spans is selected', async () => {
    const rendered = renderTraceSpanCard({
      parentCount: 7,
      spanFilter: 'parent-2|parent-4|parent-6',
      interactive: true,
    });

    expect(getSelectValue(rendered, 'Span visibility')).toBe('all');
    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-6',
      'parent-5',
      'parent-4',
      'parent-3',
      'parent-2',
      'parent-1',
    ]);
    expect(getFilteredBadgeTexts(rendered)).toEqual(
      expect.arrayContaining(['parent-2', 'parent-4', 'parent-6']),
    );
    expect(rendered.textContent).not.toContain('...omitted');

    changeSelectValue(rendered, 'Span visibility', 'visible');
    await Promise.resolve();

    expect(getSelectValue(rendered, 'Span visibility')).toBe('visible');
    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-5',
      'parent-3',
      'parent-1',
    ]);
  });

  it('double-clicks filtered parent badges while filtered spans are shown by default', async () => {
    const source = createParentChainGraph(7);
    const traceGraph = createTestTraceGraph(source.traceGraph, {
      spanFilters: ['parent-2', 'parent-4', 'parent-6'],
    });
    const onSpanDoubleClick = vi.fn();
    const rendered = renderTraceSpanCard({
      traceGraph: source.traceGraph,
      span: source.span,
      spanFilter: 'parent-2|parent-4|parent-6',
      interactive: true,
      onSpanDoubleClick,
    });

    await Promise.resolve();
    doubleClickButton(rendered, 'parent-6');

    expect(onSpanDoubleClick).toHaveBeenCalledWith(
      getRequiredSpanRefBySpanId(traceGraph, 'parent-6' as TraceSpanId),
      'select',
    );
  });

  it('does not render hidden-span controls when the card is non-interactive', () => {
    const rendered = renderTraceSpanCard({
      parentCount: 7,
      spanFilter: 'parent-2|parent-4|parent-6',
      interactive: false,
    });

    expect(rendered.querySelector('[aria-label="Span visibility"]')).toBeNull();
  });

  it('uses the standard default tab-body height for interactive tabs', () => {
    const rendered = renderTraceSpanCard({ interactive: true });

    expect(getTraceSpanCardTabBody(rendered).style.height).toBe(
      `${TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX}px`,
    );
  });

  it('applies a caller-provided tab-body height override', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      tabBodyHeightPx: 180,
    });

    expect(getTraceSpanCardTabBody(rendered).style.height).toBe('180px');
  });

  it('does not rerender for equivalent traversal content while resizing', async () => {
    const source = createParentChainGraph(1);
    const traceGraph = createTestTraceGraph(source.traceGraph, {});
    const spanRef = getRequiredSpanRef(traceGraph, source.span);
    const tabOptions = {};
    const traceSettings = {} as TraceVisSettings;
    const onRender = vi.fn();
    /** Render the card with the caller-owned height and a fresh traversal-content element. */
    const renderCard = (tabBodyHeightPx: number) => (
      <Profiler id="trace-span-card" onRender={onRender}>
        <TraceSpanCard
          spanRef={spanRef}
          traceGraph={traceGraph}
          tabOptions={tabOptions}
          traversalContent={<div>Traversal controls</div>}
          traceLabels={DEFAULT_TRACE_STYLE.labels}
          traceStyle={DEFAULT_TRACE_STYLE}
          traceSettings={traceSettings}
          interactive
          selectedTab="traversal"
          tabBodyHeightPx={tabBodyHeightPx}
        />
      </Profiler>
    );

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const actEnvironment = globalThis as typeof globalThis & {
      /** Whether React should enforce act-wrapped test updates. */
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => {
        root?.render(renderCard(TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX));
      });
      onRender.mockClear();

      await act(async () => {
        root?.render(renderCard(180));
      });

      expect(onRender).toHaveBeenCalledOnce();
    } finally {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
  });

  it('renders caller-provided custom tabs in interactive mode', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      customTabs: [
        {
          id: 'constituents',
          label: 'Constituents',
          content: <div>Stub constituent rows</div>,
        },
      ],
    });

    clickButton(rendered, 'Constituents');
    expect(rendered.textContent).toContain('Stub constituent rows');
  });

  it('expands custom tabs to their requested minimum body height', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      customTabs: [
        {
          id: 'constituents',
          label: 'Constituents',
          minimumBodyHeightPx: 360,
          content: <div>Stub constituent rows</div>,
        },
      ],
    });

    clickButton(rendered, 'Constituents');
    expect(getTraceSpanCardTabBody(rendered).style.height).toBe('360px');
  });

  it('preserves taller caller-provided heights for custom tabs', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      tabBodyHeightPx: 480,
      customTabs: [
        {
          id: 'constituents',
          label: 'Constituents',
          minimumBodyHeightPx: 360,
          content: <div>Stub constituent rows</div>,
        },
      ],
    });

    clickButton(rendered, 'Constituents');
    expect(getTraceSpanCardTabBody(rendered).style.height).toBe('480px');
  });

  it('keeps inspector section buttons in one horizontally scrollable group', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      alwaysShowAllInteractiveTabs: true,
      showChildrenTab: true,
      customTabs: [
        {
          id: 'constituents',
          label: 'Constituents',
          content: <div>Stub constituent rows</div>,
        },
      ],
    });

    const buttonGroup = rendered.querySelector('[role="tablist"][aria-label="Inspector sections"]');
    expect(buttonGroup?.className).toContain('flex-nowrap');
    expect(buttonGroup?.parentElement?.className).toContain('overflow-x-auto');
    expect(
      [...(buttonGroup?.querySelectorAll('button') ?? [])].every(
        (button) =>
          button.className.includes('shrink-0') && button.className.includes('whitespace-nowrap'),
      ),
    ).toBe(true);
  });

  it.each([false, true])(
    'makes card-level retention an explicit host choice: %s',
    (retainVisitedTabs) => {
      const mounts = vi.fn();
      function CustomPanel() {
        const [value] = useState(() => {
          mounts();
          return 'custom state';
        });
        return <div>{value}</div>;
      }
      const rendered = renderTraceSpanCard({
        retainVisitedTabs,
        customTabs: [{ id: 'host-panel', label: 'Host panel', content: <CustomPanel /> }],
      });
      expect(mounts).not.toHaveBeenCalled();
      clickButton(rendered, 'Host panel');
      clickButton(rendered, 'Dependencies');
      clickButton(rendered, 'Host panel');
      expect(mounts).toHaveBeenCalledTimes(retainVisitedTabs ? 1 : 2);
    },
  );

  it('renders host-provided tab labels without Explorer-specific remapping', () => {
    const rendered = renderTraceSpanCard({
      dependencyTabLabel: 'Parents',
      childrenLabel: 'Related work',
      showChildrenTab: true,
    });
    const tabs = rendered.querySelector('[role="tablist"]')?.textContent;
    expect(tabs).toContain('Parents');
    expect(tabs).toContain('Related work');
    expect(tabs).not.toContain('Incoming');
    expect(tabs).not.toContain('Constituents');
  });

  it('lazily mounts visited tabs and retains their local state', () => {
    const mount = vi.fn();
    function StatefulTab() {
      const [count, setCount] = useState(() => {
        mount();
        return 0;
      });
      return <button onClick={() => setCount(count + 1)}>Count {count}</button>;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const render = (selectedSection: 'dependencies' | 'span-data') =>
      flushSync(() =>
        root?.render(
          <TraceSpanCardSectionButtons
            retainVisitedSections
            sections={[
              {
                id: 'dependencies',
                label: 'Incoming',
                isAvailable: true,
                render: () => <div>Incoming body</div>,
              },
              {
                id: 'span-data',
                label: 'Span Data',
                isAvailable: true,
                render: () => <StatefulTab />,
              },
            ]}
            selectedSection={selectedSection}
            onSectionChange={vi.fn()}
            activeContent={null}
          />,
        ),
      );
    render('dependencies');
    expect(mount).not.toHaveBeenCalled();
    render('span-data');
    const counter = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Count 0',
    )!;
    flushSync(() => counter.click());
    render('dependencies');
    expect(counter.closest('[hidden]')).not.toBeNull();
    render('span-data');
    expect(counter.textContent).toBe('Count 1');
    expect(counter.closest('[hidden]')).toBeNull();
    expect(mount).toHaveBeenCalledTimes(1);
  });

  it('renders active inspector content without controls when only one section is available', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    flushSync(() => {
      root?.render(
        <TraceSpanCardSectionButtons
          sections={[
            {
              id: 'dependencies',
              label: 'Incoming',
              isAvailable: true,
              render: () => null,
            },
          ]}
          selectedSection="dependencies"
          onSectionChange={vi.fn()}
          activeContent={<div>Single section content</div>}
        />,
      );
    });

    expect(container.textContent).toContain('Single section content');
    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[role="tabpanel"]')).toBeNull();
  });

  it('shows multiple section controls and selects the first section when selection is missing', async () => {
    const onSectionChange = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TraceSpanCardSectionButtons
          sections={[
            {
              id: 'dependencies',
              label: 'Incoming',
              isAvailable: true,
              render: () => null,
            },
            {
              id: 'span-data',
              label: 'Span Data',
              isAvailable: true,
              render: () => null,
            },
          ]}
          selectedSection={null}
          onSectionChange={onSectionChange}
          activeContent={<div>Fallback section content</div>}
        />,
      );
    });

    expect(container.querySelector('[role="tablist"]')).not.toBeNull();
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
      'Incoming',
    );
    expect(onSectionChange).toHaveBeenCalledWith('dependencies');
  });

  it('links inspector section tabs to their panel and supports arrow-key navigation', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 1,
    });
    const tabs = [...rendered.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const dependenciesTab = tabs.find((tab) => tab.textContent?.trim() === 'Dependencies');
    const spanDataTab = tabs.find((tab) => tab.textContent?.trim() === 'Span Data');
    const panel = rendered.querySelector('[role="tabpanel"]');

    expect(dependenciesTab?.getAttribute('aria-selected')).toBe('true');
    expect(dependenciesTab?.getAttribute('aria-controls')).toBe(panel?.id);
    expect(panel?.getAttribute('aria-labelledby')).toBe(dependenciesTab?.id);

    flushSync(() => {
      dependenciesTab?.focus();
      dependenciesTab?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }),
      );
    });

    expect(spanDataTab?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(spanDataTab);
    expect(panel?.getAttribute('aria-labelledby')).toBe(spanDataTab?.id);
  });

  it('inserts caller-provided custom tabs before a requested tab id', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      dependencyTabLabel: 'Parents',
      alwaysShowAllInteractiveTabs: true,
      showChildrenTab: true,
      customTabs: [
        {
          id: 'constituents',
          label: 'Constituents',
          insertBeforeTabId: 'histogram',
          content: <div>Stub constituent rows</div>,
        },
      ],
    });

    const buttonGroup = rendered.querySelector('[role="tablist"][aria-label="Inspector sections"]');
    const tabLabels = [...(buttonGroup?.querySelectorAll('button') ?? [])].map((button) =>
      button.textContent?.trim(),
    );
    expect(tabLabels).toEqual([
      'Parents',
      'Children',
      'Constituents',
      'Histogram',
      'Timings',
      'Span Data',
    ]);
  });

  it('does not render the histogram picker when the histogram tab is non-interactive', () => {
    const rendered = renderTraceSpanHistogramsTab({
      interactive: false,
    });

    expect(rendered.querySelector('[aria-label="Histogram metric"]')).toBeNull();
    expect(rendered.textContent).not.toContain('Linear Scale');
    expect(rendered.textContent).not.toContain('Log Scale');
  });

  it('toggles logarithmic histogram scaling in interactive mode', () => {
    const rendered = renderTraceSpanHistogramsTab({
      histograms: [
        createTraceSpanHistogramSpec({
          id: 'duration',
          title: 'Duration',
          buckets: [1, 10_000],
        }),
      ],
      interactive: true,
    });
    const toggle = [...rendered.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Linear Scale',
    );
    if (!(toggle instanceof HTMLButtonElement)) {
      throw new Error('Missing histogram scale toggle');
    }

    const linearHeights = getHistogramBarHeights(rendered, 'Duration histogram');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    flushSync(() => {
      toggle.click();
    });

    const logHeights = getHistogramBarHeights(rendered, 'Duration histogram');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.textContent?.trim()).toBe('Log Scale');
    expect(logHeights[0]).toBeGreaterThan(linearHeights[0] ?? 0);
    expect(logHeights[1]).toBe(linearHeights[1]);
  });

  it('shows recursive visible descendants in tree order with child indentation depth', () => {
    const { span, traceGraph } = createGraphWithRecursiveChildren();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showChildrenTab: true,
    });

    clickButton(rendered, 'Children');
    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'child-one',
      'grandchild-one-a',
      'grandchild-one-b',
      'child-two',
      'grandchild-two-a',
      'child-three',
    ]);
    expect(getChildDepths(rendered)).toEqual(['1', '2', '2', '1', '2', '1']);
    expect(getChildIndentationLevels(rendered)).toEqual(['0', '1', '1', '0', '1', '0']);
  });

  it('shows filtered descendants by default and can hide them', () => {
    const { span, traceGraph } = createGraphWithFilteredChildren();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showChildrenTab: true,
      spanFilter: 'filtered-child',
    });

    clickButton(rendered, 'Children');
    expect(getDependencyTableSpanTexts(rendered)).toEqual(['filtered-child', 'visible-grandchild']);
    expect(getChildDepths(rendered)).toEqual(['1', '2']);
    expect(getChildIndentationLevels(rendered)).toEqual(['0', '1']);
    expect(getFilteredBadgeTexts(rendered)).toEqual(expect.arrayContaining(['filtered-child']));

    changeSelectValue(rendered, 'Span visibility', 'visible');

    expect(getDependencyTableSpanTexts(rendered)).toEqual(['visible-grandchild']);
    expect(getChildDepths(rendered)).toEqual(['2']);
    expect(getChildIndentationLevels(rendered)).toEqual(['0']);
  });

  it('double-clicks filtered child badges while filtered spans are shown by default', () => {
    const { span, traceGraph: sourceTraceGraph } = createGraphWithFilteredChildren();
    const traceGraph = createTestTraceGraph(sourceTraceGraph, {
      spanFilters: ['filtered-child'],
    });
    const onSpanDoubleClick = vi.fn();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph: sourceTraceGraph,
      showChildrenTab: true,
      spanFilter: 'filtered-child',
      onSpanDoubleClick,
    });

    clickButton(rendered, 'Children');
    doubleClickButton(rendered, 'filtered-child');

    expect(onSpanDoubleClick).toHaveBeenCalledWith(
      getRequiredSpanRefBySpanId(traceGraph, 'filtered-child' as TraceSpanId),
      'select',
    );
  });

  it('outlines filtered direct dependency sources while filtered spans are shown by default', () => {
    const { span, traceGraph } = createGraphWithFilteredDependencySource();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      spanFilter: 'filtered-dependency-source',
    });

    expect(getDependencyTableSpanTexts(rendered)).toEqual(['filtered-dependency-source']);
    expect(getFilteredBadgeTexts(rendered)).toEqual(
      expect.arrayContaining(['filtered-dependency-source']),
    );

    changeSelectValue(rendered, 'Span visibility', 'visible');

    expect(getDependencyTableSpanTexts(rendered)).toEqual([]);
  });

  it('renders outgoing dependency rows with dependent blocks', () => {
    const { span, traceGraph } = createGraphWithDirectionalDependencies();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showOutgoingDependenciesTab: true,
      outgoingDependencyTabLabel: 'Outgoing',
    });

    clickButton(rendered, 'Outgoing');

    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'outgoing-target',
      'filtered-outgoing-target',
    ]);
    expect(getDependencyTableSpanTexts(rendered)).not.toContain('incoming-source');
    expect(getDependencyTableSpanTexts(rendered)).not.toContain('selected');
  });

  it('shows hidden outgoing dependency targets by default and can hide them', () => {
    const { span, traceGraph } = createGraphWithDirectionalDependencies();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      spanFilter: 'filtered-outgoing-target',
      showOutgoingDependenciesTab: true,
      outgoingDependencyTabLabel: 'Outgoing',
    });

    clickButton(rendered, 'Outgoing');
    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'outgoing-target',
      'filtered-outgoing-target',
    ]);
    expect(getFilteredBadgeTexts(rendered)).toEqual(
      expect.arrayContaining(['filtered-outgoing-target']),
    );

    changeSelectValue(rendered, 'Span visibility', 'visible');

    expect(getDependencyTableSpanTexts(rendered)).toEqual(['outgoing-target']);
  });

  it('bounds initial recursive child traversal and resolves more on demand', () => {
    const { span, traceGraph } = createGraphWithManyChildren(1001);
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showChildrenTab: true,
    });

    clickButton(rendered, 'Children');
    expect(rendered.textContent).toContain('Showing first 100 descendants; 1 more omitted');

    clickButton(rendered, 'Show 100 more');
    expect(rendered.textContent).toContain('Showing first 200 descendants; 1 more omitted');
  });

  it('shows the children tab even when no child dependencies are visible', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 0,
      showChildrenTab: true,
    });

    clickButton(rendered, 'Children');
    expect(rendered.textContent).toContain('Span has no children');
  });

  it('keeps the dependencies tab visible for leaf spans with no dependencies', () => {
    const { span, traceGraph } = createLeafBlockGraph();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showChildrenTab: true,
    });

    expect(rendered.textContent).toContain('Dependencies');
    expect(rendered.textContent).toContain('Children');
    expect(rendered.textContent).toContain('Span has no parents');
  });

  it('formats the selected span start timestamp with the trace timezone', () => {
    const startTimeMs = Date.parse('2026-05-20T15:20:18.477Z');
    const { span, traceGraph } = createLeafBlockGraph(startTimeMs);
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      timezone: 'America/Los_Angeles',
    });

    expect(rendered.textContent).toContain('8:20:18.477 AM, May 20, 2026 PDT');
    expect(rendered.textContent).not.toContain('3:20:18.477 PM, May 20, 2026 UTC');
    expect(rendered.textContent).toContain('Trace start0s');
    expect(rendered.textContent).not.toContain('start @');
    const relativeStart = [...rendered.querySelectorAll('strong')].find(
      (element) => element.textContent === '0s',
    );
    expect(relativeStart?.className).toContain('font-mono');
  });

  it('renders the selected span source in the header', () => {
    const { span, traceGraph } = createLeafBlockGraph(0, { source: 'worker-trace.json' });
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
    });

    const metadataValue = rendered.querySelector('[data-testid="trace-span-card-metadata-value"]');
    expect(rendered.textContent).toContain('source worker-trace.json');
    expect(metadataValue?.className).toContain('font-semibold');
  });

  it('truncates long source paths without allowing them to expand the inspector', () => {
    const sourcePath = '/workspace/runtime/rpc_scheduler.py:833';
    const { span, traceGraph } = createLeafBlockGraph(0, { source: sourcePath });
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
    });
    const sourceValue = [...rendered.querySelectorAll('span')].find(
      (candidate) => candidate.textContent === sourcePath,
    );
    const sourceRow = sourceValue?.parentElement;
    const sourceLabel = sourceValue?.previousElementSibling;

    expect(sourceRow?.classList.contains('flex')).toBe(true);
    expect(sourceRow?.classList.contains('min-w-0')).toBe(true);
    expect(sourceRow?.classList.contains('max-w-full')).toBe(true);
    expect(sourceLabel?.classList.contains('shrink-0')).toBe(true);
    expect(sourceValue?.classList.contains('min-w-0')).toBe(true);
    expect(sourceValue?.classList.contains('truncate')).toBe(true);
    expect(sourceValue?.getAttribute('title')).toBe(sourcePath);
  });

  it('outlines the selected span header badge when the span is filtered', () => {
    const { span, traceGraph } = createLeafBlockGraph();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      spanFilter: 'leaf',
    });

    expect(getFilteredBadgeTexts(rendered)).toEqual(expect.arrayContaining(['leaf']));
    const visibilityIndicator = rendered.querySelector(
      '[aria-label="Span Visibility: Filtered (span-name filter)"]',
    );
    expect(visibilityIndicator?.querySelector('.lucide-filter')).not.toBeNull();

    act(() => {
      visibilityIndicator?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });

    expect(document.body.querySelector('[role="tooltip"]')?.textContent).toBe(
      'Span Visibility: Filtered (span-name filter)',
    );
  });

  it('outlines source-filtered header badges for plain and aggregated spans', () => {
    for (const testCase of [
      {
        expectedTitle: 'Span',
        userData: {
          source: 'projects/runtime/runtime-crates/runtime-core/src/worker.rs',
        },
      },
      {
        expectedTitle: 'Aggregated Span',
        userData: {
          aggregates: { participants: 1 },
          source: 'projects/runtime/runtime-crates/runtime-core/src/worker.rs',
        },
      },
    ] as const) {
      const { span, traceGraph } = createLeafBlockGraph(0, testCase.userData);
      const rendered = renderTraceSpanCard({
        interactive: true,
        span,
        traceGraph,
        spanFilter: 'projects/runtime/runtime-crates',
      });

      expect(rendered.textContent).toContain(testCase.expectedTitle);
      expect(getFilteredBadgeTexts(rendered)).toEqual(expect.arrayContaining(['leaf']));
      root?.unmount();
      root = null;
      container?.remove();
      container = null;
    }
  });

  it('supports overriding the dependency tab label', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 1,
      dependencyTabLabel: 'Custom parents',
    });

    expect(rendered.querySelector('[role="tab"]')?.textContent).toBe('Custom parents');
  });

  it('shows span durations instead of wait times in duration dependency tabs', () => {
    const baseGraph = createParentChainGraph(2);
    const process = materializeJSONTrace(baseGraph.traceGraph).processes[0]!;
    const updatedBlocks = process.spans.map((candidate) => {
      if (candidate.spanId === ('parent-1' as TraceSpanId)) {
        return {
          ...candidate,
          timings: {
            ...candidate.timings,
            envelope: createFinishedTiming(0, 5),
            p50: createFinishedTiming(0, 3),
          },
        };
      }
      if (candidate.spanId === ('parent-2' as TraceSpanId)) {
        return {
          ...candidate,
          timings: {
            ...candidate.timings,
            envelope: createFinishedTiming(0, 7),
            p50: createFinishedTiming(0, 4),
          },
        };
      }
      if (candidate.spanId === baseGraph.span.spanId) {
        return {
          ...candidate,
          timings: {
            ...candidate.timings,
            envelope: createFinishedTiming(0, 9),
            p50: createFinishedTiming(0, 6),
          },
        };
      }
      return candidate;
    });
    const traceGraph = buildJSONTrace(
      [
        {
          ...process,
          spans: updatedBlocks,
          spanMap: Object.fromEntries(
            updatedBlocks.map((candidate) => [candidate.spanId, candidate]),
          ),
        },
      ],
      [],
      { name: 'duration-parent-durations' },
    );

    const rendered = renderTraceSpanCard({
      interactive: true,
      span: materializeJSONTrace(traceGraph).spanMap[baseGraph.span.spanId]!,
      traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      dependencyMetric: 'duration',
      traceRunSummaryAggregationKey: 'envelope',
    });

    expect(getSelectValue(rendered, 'First duration metric')).toBe('envelope');
    expect(getSelectValue(rendered, 'Second duration metric')).toBe('p50');
    expect(rendered.textContent).not.toContain('Wait');
    const firstDurationMetricSelect = rendered.querySelector(
      'select[aria-label="First duration metric"]',
    );
    if (!(firstDurationMetricSelect instanceof HTMLSelectElement)) {
      throw new Error('Missing first duration metric select');
    }
    expect([...firstDurationMetricSelect.options].map((option) => option.textContent)).toEqual(
      expect.arrayContaining(['envelope', 'p50']),
    );
    expect(firstDurationMetricSelect.closest('th')?.className).toContain('w-20');
    expect(firstDurationMetricSelect.closest('th')?.className).toContain('max-w-20');
    expect(getDependencyTableSelectColumnTexts(rendered, 'First duration metric')).toEqual([
      '7 ms',
      '5 ms',
    ]);
    expect(getDependencyTableSelectColumnTexts(rendered, 'Second duration metric')).toEqual([
      '4 ms',
      '3 ms',
    ]);

    changeSelectValue(rendered, 'Second duration metric', 'envelope');

    expect(getSelectValue(rendered, 'Second duration metric')).toBe('envelope');
  });

  it('keeps wait-mode dependency tables on one Wait column', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 1,
      dependencyTabLabel: 'Parents',
    });

    expect(rendered.textContent).toContain('Wait');
    expect(rendered.textContent).not.toContain('First duration metric');
    expect(getDependencyTableMetricTexts(rendered)).toEqual(['-']);
  });

  it('shows selected timing duration columns in duration child tabs', () => {
    const baseGraph = createGraphWithChildren();
    const process = materializeJSONTrace(baseGraph.traceGraph).processes[0]!;
    const updatedBlocks = process.spans.map((candidate) => {
      const durationBySpanId: Partial<Record<TraceSpanId, { envelope: number; p50: number }>> = {
        [baseGraph.span.spanId]: { envelope: 6, p50: 3 },
        ['child-earlier' as TraceSpanId]: { envelope: 4, p50: 2 },
        ['child-later' as TraceSpanId]: { envelope: 5, p50: 3 },
      };
      const durations = durationBySpanId[candidate.spanId];
      if (!durations) {
        return candidate;
      }

      return {
        ...candidate,
        timings: {
          ...candidate.timings,
          envelope: createFinishedTiming(0, durations.envelope),
          p50: createFinishedTiming(0, durations.p50),
        },
      };
    });
    const traceGraph = buildJSONTrace(
      [
        {
          ...process,
          spans: updatedBlocks,
          spanMap: Object.fromEntries(
            updatedBlocks.map((candidate) => [candidate.spanId, candidate]),
          ),
        },
      ],
      [],
      { name: 'duration-child-durations' },
    );

    const rendered = renderTraceSpanCard({
      interactive: true,
      span: materializeJSONTrace(traceGraph).spanMap[baseGraph.span.spanId]!,
      traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      dependencyMetric: 'duration',
      traceRunSummaryAggregationKey: 'envelope',
    });

    clickButton(rendered, 'Children');

    expect(getSelectValue(rendered, 'First duration metric')).toBe('envelope');
    expect(getSelectValue(rendered, 'Second duration metric')).toBe('p50');
    expect(getDependencyTableSelectColumnTexts(rendered, 'First duration metric')).toEqual([
      '4 ms',
      '5 ms',
    ]);
    expect(getDependencyTableSelectColumnTexts(rendered, 'Second duration metric')).toEqual([
      '2 ms',
      '3 ms',
    ]);
  });

  it('splits all and visible parents with a filtered-spans toggle', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 7,
      spanFilter: 'parent-2|parent-4|parent-6',
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      dependencyMetric: 'duration',
    });

    expect(rendered.textContent).toContain('Parents');
    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-6',
      'parent-5',
      'parent-4',
      'parent-3',
      'parent-2',
      'parent-1',
    ]);

    changeSelectValue(rendered, 'Span visibility', 'visible');

    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-5',
      'parent-3',
      'parent-1',
    ]);
  });

  it('hides the combined All tab in interactive mode', () => {
    const { span, traceGraph } = createGraphWithChildren();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
    });

    expect(rendered.querySelector('[role="tablist"]')?.textContent).not.toContain('All');
    expect(rendered.textContent).toContain('Parents');
    expect(rendered.textContent).toContain('Children');

    clickButton(rendered, 'Children');

    expect(getDependencyTableSpanTexts(rendered)).toEqual(['child-earlier', 'child-later']);
  });

  it('keeps the remaining duration tabs visible and shows empty states when data is unavailable', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 1,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      dependencyMetric: 'duration',
    });
    clickButton(rendered, 'Children');

    expect(rendered.textContent).toContain('Parents');
    expect(rendered.textContent).toContain('Children');
    expect(rendered.textContent).toContain('has no children');
    expect(rendered.querySelector('[role="tablist"]')?.textContent).not.toContain('All');
    expect(rendered.textContent).not.toContain('Timings');
    expect(rendered.textContent).not.toContain('Histogram');
    expect(rendered.textContent).toContain('Span Data');
  });

  it('shows aggregated duration and completion histograms in the histogram tab', () => {
    const baseGraph = createParentChainGraph(1);
    const absoluteTraceStartMs = Date.UTC(2000, 0, 1);
    // Population statistics for two deliberately chosen synthetic microsecond durations.
    const durationLowerUs = 80_000_000;
    const durationUpperUs = 88_000_000;
    const durationMeanUs = (durationLowerUs + durationUpperUs) / 2;
    const durationDeviationUs = (durationUpperUs - durationLowerUs) / 2;
    const span: TraceSpan = {
      ...baseGraph.span,
      timings: {
        default: {
          status: 'finished',
          startTimeMs: absoluteTraceStartMs + 1,
          endTimeMs: absoluteTraceStartMs + 2,
          durationMs: 1,
          durationMsAsString: '1ms',
        },
        envelope: {
          status: 'finished',
          startTimeMs: absoluteTraceStartMs + 1,
          endTimeMs: absoluteTraceStartMs + 147,
          durationMs: 146,
          durationMsAsString: '146ms',
        },
        p50: {
          status: 'finished',
          startTimeMs: absoluteTraceStartMs + 5,
          endTimeMs: absoluteTraceStartMs + 11,
          durationMs: 6,
          durationMsAsString: '6ms',
        },
        latest: {
          status: 'finished',
          startTimeMs: absoluteTraceStartMs + 5,
          endTimeMs: absoluteTraceStartMs + 11,
          durationMs: 6,
          durationMsAsString: '6ms',
        },
      },
      userData: {
        spanKind: 'logical',
        aggregates: {
          participants: 2,
          variance: durationDeviationUs ** 2,
          duration_cv: durationDeviationUs / durationMeanUs,
          duration_distribution_us: {
            lower_bound: durationLowerUs,
            upper_bound: durationUpperUs,
            buckets: [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
          },
          completion_distribution_us: {
            lower_bound: absoluteTraceStartMs * 1000 + 10_125_000,
            upper_bound: absoluteTraceStartMs * 1000 + 18_625_000,
            buckets: [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
          },
        },
      },
    };
    const process = materializeJSONTrace(baseGraph.traceGraph).processes[0]!;
    const absoluteBlocks = process.spans.map((candidate, index) => ({
      ...candidate,
      timings: {
        default: {
          status: 'finished' as const,
          startTimeMs: absoluteTraceStartMs + index,
          endTimeMs: absoluteTraceStartMs + index + 1,
          durationMs: 1,
          durationMsAsString: '1ms',
        },
      },
    }));
    const absoluteBlockMap = Object.fromEntries(
      absoluteBlocks.map((candidate) => [candidate.spanId, candidate]),
    );
    const traceGraph = buildJSONTrace(
      [
        {
          ...process,
          spans: absoluteBlocks.map((candidate) =>
            candidate.spanId === span.spanId ? span : candidate,
          ),
          spanMap: {
            ...absoluteBlockMap,
            [span.spanId]: span,
          },
        },
      ],
      [],
      { name: 'histogram-tab' },
    );

    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      traceRunSummaryAggregationKey: 'latest',
      timezone: 'America/Los_Angeles',
    });

    expect(rendered.textContent).toContain('Histogram');
    expect(rendered.textContent).toContain('Timings');
    expect(rendered.textContent).toContain('Aggregated Span');
    expect(rendered.textContent).toContain('(2 source spans)');
    expect(rendered.textContent).toContain('Process');
    expect(rendered.textContent).not.toContain('Aggregated Process');
    expect(rendered.textContent).toContain('Envelope duration:');
    expect(rendered.textContent).toContain('P50 duration:');
    expect(rendered.textContent).not.toContain('Duration:');
    expect(rendered.textContent).toContain('Start Time:');
    expect(rendered.textContent).toContain('146 ms');
    expect(rendered.textContent).toContain('6 ms');
    expect(rendered.textContent).toContain('5ms');
    expect(rendered.textContent).toContain('latest');
    expect(rendered.textContent).toContain('PST');

    clickButton(rendered, 'Timings');

    expect(rendered.textContent).toContain('0.04762');
    expect(rendered.textContent).toContain('16000000000000');

    clickButton(rendered, 'Histogram');

    expect(rendered.textContent).toContain('Duration');
    expect(rendered.textContent).toContain('2 Processes');
    expect(rendered.textContent).toContain('1m20s');
    expect(rendered.textContent).toContain('1m22s');
    expect(rendered.textContent).toContain('1m24s');
    expect(rendered.textContent).toContain('1m26s');
    expect(rendered.textContent).toContain('1m28s');
    expect(rendered.querySelector('svg[aria-label="Duration histogram"]')).toBeTruthy();
    expect(rendered.textContent).not.toContain('2 samples');
    expect(
      [...rendered.querySelectorAll('title')].some((element) =>
        element.textContent?.includes('1 process'),
      ),
    ).toBe(true);

    changeSelectValue(rendered, 'Histogram metric', 'completion');

    expect(rendered.textContent).toContain('Completion');
    expect(rendered.textContent).toContain('10.125s');
    expect(rendered.textContent).toContain('12.25s');
    expect(rendered.textContent).toContain('14.375s');
    expect(rendered.textContent).toContain('16.5s');
    expect(rendered.textContent).toContain('18.625s');
    expect(rendered.querySelector('svg[aria-label="Completion histogram"]')).toBeTruthy();
    expect(rendered.querySelector('svg[aria-label="Duration histogram"]')).toBeFalsy();
  });

  it('shows a hover tooltip and rounded count ticks for histogram bars', () => {
    const baseGraph = createParentChainGraph(1);
    // Synthetic counts sum to 10,000; their 7,500 maximum must round up on the count axis.
    const buckets = [1000, 7500, 500, 300, 200, 150, 100, 50, 0, 200];
    const span: TraceSpan = {
      ...baseGraph.span,
      userData: {
        aggregates: {
          participants: buckets.reduce((total, count) => total + count, 0),
          duration_distribution_us: {
            lower_bound: 80_000_000,
            upper_bound: 90_000_000,
            buckets,
          },
        },
      },
    };
    const process = materializeJSONTrace(baseGraph.traceGraph).processes[0]!;
    const traceGraph = buildJSONTrace(
      [
        {
          ...process,
          spans: process.spans.map((candidate) =>
            candidate.spanId === span.spanId ? span : candidate,
          ),
          spanMap: {
            ...process.spanMap,
            [span.spanId]: span,
          },
        },
      ],
      [],
      { name: 'histogram-tooltip' },
    );

    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      alwaysShowAllInteractiveTabs: true,
    });

    clickButton(rendered, 'Histogram');

    expect(getHistogramCountTickTexts(rendered)).toEqual(['8,000', '6,000', '4,000', '2,000', '0']);
    expect(rendered.textContent).toContain('10,000 Processes');

    hoverHistogramBar(rendered, 'Duration histogram', 1);

    expect(rendered.textContent).toContain('7,500 processes');
    expect(rendered.querySelector('[role="tooltip"]')?.textContent).toContain('1m21s - 1m22s');
  });

  it('keeps tiny histogram bins inspectable through full-height hitboxes', () => {
    const rendered = renderTraceSpanHistogramsTab({
      histograms: [
        createTraceSpanHistogramSpec({
          id: 'duration',
          title: 'Duration',
          buckets: [10_000, 0, 0, 0, 1],
        }),
      ],
      interactive: true,
    });
    const svg = rendered.querySelector('svg[aria-label="Duration histogram"]');

    expect(svg?.querySelectorAll('rect[data-histogram-hitbox="true"]')).toHaveLength(5);
    expect(svg?.querySelectorAll('rect[data-histogram-bar="true"]')).toHaveLength(5);

    hoverHistogramBar(rendered, 'Duration histogram', 4);

    expect(rendered.querySelector('[role="tooltip"]')?.textContent).toContain('1 process');
    expect(rendered.querySelector('[role="tooltip"]')?.textContent).toContain('24ms - 30ms');
  });

  it('only shows stored span userData rows in the span data tab', () => {
    const baseGraph = createParentChainGraph(1);
    const process = materializeJSONTrace(baseGraph.traceGraph).processes[0]!;
    const spans = process.spans.map((span) =>
      span.spanId === baseGraph.span.spanId
        ? {
            ...span,
            userData: {
              stored_field: 'stored-value',
            },
          }
        : span,
    );
    const traceGraph = buildJSONTrace(
      [
        {
          ...process,
          spans,
          spanMap: Object.fromEntries(spans.map((span) => [span.spanId, span])),
        },
      ],
      [],
      { name: 'stored-span-user-data' },
    );
    const span = materializeJSONTrace(traceGraph).spanMap[baseGraph.span.spanId]!;
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
    });

    expect(rendered.textContent).toContain('Span Data');

    clickButton(rendered, 'Span Data');

    expect(rendered.textContent).toContain('stored_field');
    expect(rendered.textContent).toContain('stored-value');
  });

  it('shows dependency and span-data tabs when both are available', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 1,
    });

    expect(rendered.textContent).toContain('Dependencies');
    expect(rendered.textContent).toContain('Span Data');
  });

  it('marks the selected interactive tab for styling', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      parentCount: 1,
    });

    let dependenciesTab = [...rendered.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Dependencies',
    );
    let spanDataTab = [...rendered.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Span Data',
    );

    expect(dependenciesTab?.getAttribute('data-state')).toBe('active');
    expect(dependenciesTab?.getAttribute('aria-selected')).toBe('true');
    const sectionGroup = rendered.querySelector('[aria-label="Inspector sections"]');
    const sectionScroller = rendered.querySelector(
      '[data-testid="trace-span-card-section-scroller"]',
    );
    expect(sectionScroller?.className).toContain('ui-scrollbar');
    expect(sectionScroller?.className).toContain('ui-scrollbar-compact-x');
    expect(sectionGroup?.className).toContain('bg-[var(--ui-brand-soft)]');
    expect(dependenciesTab?.className).toContain('bg-[var(--ui-brand)]');
    expect(dependenciesTab?.className).toContain('text-primary-foreground');
    expect(dependenciesTab?.className).not.toContain('bg-background');
    expect(spanDataTab?.getAttribute('data-state')).toBe('inactive');
    expect(spanDataTab?.getAttribute('aria-selected')).toBe('false');
    expect(spanDataTab?.className).toContain('text-[var(--ui-brand)]');

    clickButton(rendered, 'Span Data');

    dependenciesTab = [...rendered.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Dependencies',
    );
    spanDataTab = [...rendered.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Span Data',
    );

    expect(dependenciesTab?.getAttribute('data-state')).toBe('inactive');
    expect(dependenciesTab?.getAttribute('aria-selected')).toBe('false');
    expect(dependenciesTab?.className).toContain('text-[var(--ui-brand)]');
    expect(spanDataTab?.getAttribute('data-state')).toBe('active');
    expect(spanDataTab?.getAttribute('aria-selected')).toBe('true');
    expect(spanDataTab?.className).toContain('bg-[var(--ui-brand)]');
    expect(spanDataTab?.className).toContain('text-primary-foreground');
    expect(spanDataTab?.className).not.toContain('bg-background');
  });

  it('does not show the children tab by default', () => {
    const { span, traceGraph } = createGraphWithChildren();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
    });

    expect(rendered.textContent).not.toContain('Children');
  });

  it('keeps the selected tab stable when navigating to a new span', () => {
    const initial = createGraphWithChildren();
    const storageKey = 'trace-span-card:selected-tab:stable';
    const rendered = renderTraceSpanCard({
      interactive: true,
      span: initial.span,
      traceGraph: initial.traceGraph,
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });

    clickButton(rendered, 'Children');
    expect(getDependencyTableSpanTexts(rendered)).toEqual(['child-earlier', 'child-later']);

    const next = createLeafBlockGraph();
    rerenderTraceSpanCard({
      interactive: true,
      span: next.span,
      traceGraph: next.traceGraph,
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });

    expect(rendered.textContent).toContain('Span has no children');
    expect(getTraceSpanCardTabBody(rendered).textContent).not.toContain('has no parents');
  });

  it('preserves table filters for the same span and resets them immediately for another span', () => {
    const fixture = createGraphWithRecursiveChildren();
    const childSpan = buildChildBlock({
      spanId: 'child-one',
      threadId: 'thread-1' as TraceThreadId,
      startTimeMs: 10,
      endTimeMs: 11,
    });
    const grandchildSpan = buildChildBlock({
      spanId: 'grandchild-one-a',
      threadId: 'thread-1' as TraceThreadId,
      startTimeMs: 11,
      endTimeMs: 12,
    });
    const storageKey = 'trace-span-card:selected-tab:filter-ownership';
    const rendered = renderTraceSpanCard({
      span: fixture.span,
      traceGraph: fixture.traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });

    /** Updates a controlled table filter through the browser-native input setter. */
    const setFilter = (label: string, value: string): void => {
      const input = rendered.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
      if (!input) {
        throw new Error(`Missing table filter: ${label}`);
      }
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      flushSync(() => {
        valueSetter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    clickButton(rendered, 'Children');
    setFilter('Filter children', 'grandchild-one-a');
    expect(getDependencyTableSpanTexts(rendered)).toEqual(['grandchild-one-a']);

    rerenderTraceSpanCard({
      span: fixture.span,
      traceGraph: fixture.traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });
    expect(
      rendered.querySelector<HTMLInputElement>('input[aria-label="Filter children"]')?.value,
    ).toBe('grandchild-one-a');

    rerenderTraceSpanCard({
      span: childSpan,
      traceGraph: fixture.traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });
    expect(
      rendered.querySelector<HTMLInputElement>('input[aria-label="Filter children"]')?.value,
    ).toBe('');
    expect(getDependencyTableSpanTexts(rendered)).toEqual(['grandchild-one-a', 'grandchild-one-b']);

    clickButton(rendered, 'Parents');
    setFilter('Filter parents', 'selected');
    expect(getDependencyTableSpanTexts(rendered)).toEqual(['selected']);

    rerenderTraceSpanCard({
      span: childSpan,
      traceGraph: fixture.traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });
    expect(
      rendered.querySelector<HTMLInputElement>('input[aria-label="Filter parents"]')?.value,
    ).toBe('selected');

    rerenderTraceSpanCard({
      span: grandchildSpan,
      traceGraph: fixture.traceGraph,
      dependencyTabLabel: 'Parents',
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });
    expect(
      rendered.querySelector<HTMLInputElement>('input[aria-label="Filter parents"]')?.value,
    ).toBe('');
    expect(getDependencyTableSpanTexts(rendered)).toEqual(
      expect.arrayContaining(['child-one', 'selected']),
    );
  });

  it('restores the selected interactive tab from local storage when it is still available', () => {
    const storageKey = 'trace-span-card:selected-tab:test-view';
    window.localStorage.setItem(storageKey, 'children');

    const { span, traceGraph } = createGraphWithChildren();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });

    expect(getDependencyTableSpanTexts(rendered)).toEqual(['child-earlier', 'child-later']);
    expect(rendered.textContent).not.toContain('has no parents');
  });

  it('restores and reports a caller-selected interactive tab', () => {
    const onSelectedTabChange = vi.fn();
    const { span, traceGraph } = createGraphWithChildren();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showChildrenTab: true,
      selectedTab: 'children',
      onSelectedTabChange,
    });

    expect(rendered.textContent).toContain('child-earlier');
    expect(rendered.textContent).toContain('child-later');
    expect(onSelectedTabChange).toHaveBeenCalledWith('children');

    clickButton(rendered, 'Dependencies');

    expect(onSelectedTabChange).toHaveBeenLastCalledWith('dependencies');
  });

  it('does not oscillate caller-controlled tab state after a tab click', async () => {
    const source = createGraphWithChildren();
    const traceGraph = createTestTraceGraph(source.traceGraph, {});
    const spanRef = getRequiredSpanRef(traceGraph, source.span);
    const tabOptions = { showChildren: true };
    const traceSettings = {} as TraceVisSettings;
    /** Host TraceSpanCard with the controlled state contract used by the Span Inspector. */
    function ControlledTraceSpanCard() {
      const [selectedTab, setSelectedTab] = useState<TraceSpanCardTabId>('children');
      return (
        <TraceSpanCard
          spanRef={spanRef}
          traceGraph={traceGraph}
          tabOptions={tabOptions}
          traceLabels={DEFAULT_TRACE_STYLE.labels}
          traceStyle={DEFAULT_TRACE_STYLE}
          traceSettings={traceSettings}
          interactive
          selectedTab={selectedTab}
          onSelectedTabChange={setSelectedTab}
        />
      );
    }

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const actEnvironment = globalThis as typeof globalThis & {
      /** Whether React should enforce act-wrapped test updates. */
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => {
        root?.render(<ControlledTraceSpanCard />);
      });
      const dependenciesTab = [...container.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Dependencies',
      );
      if (!(dependenciesTab instanceof HTMLButtonElement)) {
        throw new Error('Missing Dependencies tab');
      }

      await act(async () => {
        dependenciesTab.click();
      });

      expect(dependenciesTab.getAttribute('aria-selected')).toBe('true');
      expect(
        [...container.querySelectorAll('button')]
          .find((button) => button.textContent?.trim() === 'Children')
          ?.getAttribute('aria-selected'),
      ).toBe('false');
    } finally {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
  });

  it('normalizes legacy dependencies-all tab selection to dependencies with hidden rows enabled', () => {
    const storageKey = 'trace-span-card:selected-tab:legacy';
    window.localStorage.setItem(storageKey, 'dependencies-all');

    const { span, traceGraph } = createParentChainGraph(7);
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      spanFilter: 'parent-2|parent-4|parent-6',
      showChildrenTab: true,
      selectedTabStorageKey: storageKey,
    });

    expect(getDependencyTableSpanTexts(rendered)).toEqual([
      'parent-7',
      'parent-6',
      'parent-5',
      'parent-4',
      'parent-3',
      'parent-2',
      'parent-1',
    ]);
    expect(getFilteredBadgeTexts(rendered)).toEqual(
      expect.arrayContaining(['parent-2', 'parent-4', 'parent-6']),
    );
  });

  it('hides cross-process dependency summaries when disabled', () => {
    const { span, traceGraph } = createGraphWithCrossProcessEndpoint();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
      showCrossProcessDependencies: false,
    });

    expect(rendered.textContent).not.toContain('Cross Process');
    expect(rendered.textContent).not.toContain('12ms');
  });

  it('renders cross-rank details as an interactive tab', () => {
    const { span, traceGraph } = createGraphWithCrossProcessEndpoint();
    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
    });

    expect(rendered.textContent).toContain('Cross Rank');
    expect(rendered.textContent).not.toContain('12ms');

    clickButton(rendered, 'Cross Rank');

    expect(rendered.textContent).toContain('Cross Process');
    expect(rendered.textContent).toContain('12ms');
    const tableSection = rendered.querySelector('[data-testid="trace-span-card-cross-rank-table"]');
    expect(getTraceSpanCardTabBody(rendered).className).toContain('flex-col');
    expect(tableSection?.className).toContain('min-h-0');
    expect(tableSection?.className).toContain('flex-1');
    expect(tableSection?.className).toContain('overflow-auto');
  });

  it('keeps cross-rank details outside tabs in non-interactive hover cards', () => {
    const { span, traceGraph } = createGraphWithCrossProcessEndpoint();
    const rendered = renderTraceSpanCard({
      interactive: false,
      span,
      traceGraph,
    });

    expect(rendered.textContent).not.toContain('Cross Rank');
    expect(rendered.textContent).toContain('Cross Process');
    expect(rendered.textContent).toContain('12ms');
  });

  it('renders caller-provided traversal controls in a Traversal tab', () => {
    const rendered = renderTraceSpanCard({
      interactive: true,
      traversalContent: <div>start traversal controls</div>,
    });

    expect(rendered.textContent).toContain('Traversal');
    expect(rendered.textContent).not.toContain('start traversal controls');

    clickButton(rendered, 'Traversal');

    expect(rendered.textContent).toContain('start traversal controls');
  });

  it('renders the interactive timings tab without a count label', () => {
    const baseGraph = createParentChainGraph(1);
    const span: TraceSpan = {
      ...baseGraph.span,
      timings: {
        default: {
          status: 'finished',
          startTimeMs: 0,
          endTimeMs: 1,
          durationMs: 1,
          durationMsAsString: '1ms',
        },
        kernel: {
          status: 'finished',
          startTimeMs: 0,
          endTimeMs: 2,
          durationMs: 2,
          durationMsAsString: '2ms',
        },
      },
    };
    const process = materializeJSONTrace(baseGraph.traceGraph).processes[0]!;
    const traceGraph = buildJSONTrace(
      [
        {
          ...process,
          spans: process.spans.map((candidate) =>
            candidate.spanId === span.spanId ? span : candidate,
          ),
          spanMap: {
            ...process.spanMap,
            [span.spanId]: span,
          },
        },
      ],
      [],
      { name: 'timings-label' },
    );

    const rendered = renderTraceSpanCard({
      interactive: true,
      span,
      traceGraph,
    });

    expect(rendered.textContent).not.toContain('Timings (');
    expect(rendered.textContent).toContain('Timings');

    clickButton(rendered, 'Timings');

    expect(rendered.textContent).toContain('default');
    expect(rendered.textContent).toContain('kernel');
  });
});

/** Build one finished timing fixture with a compact duration label. */
function createFinishedTiming(
  startTimeMs: number,
  endTimeMs: number,
): TraceSpan['timings'][string] {
  const durationMs = endTimeMs - startTimeMs;
  return {
    status: 'finished',
    startTimeMs,
    endTimeMs,
    durationMs,
    durationMsAsString: `${durationMs}ms`,
  };
}
