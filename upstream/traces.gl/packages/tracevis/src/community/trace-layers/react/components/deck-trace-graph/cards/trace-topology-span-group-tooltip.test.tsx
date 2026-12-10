import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_TRACE_COLOR_SCHEME } from '../../../../trace';
import { TraceTopologySpanGroupTooltip } from './trace-topology-span-group-tooltip';

import type {
  SpanRef,
  TraceColorScheme,
  TraceGraph,
  TraceTopologySpanGroup,
  TraceVisSettings,
} from '../../../../trace';
import type { CSSProperties } from 'react';
import type { Root } from 'react-dom/client';

const traceSpanNameBadgeSpy = vi.hoisted(() => vi.fn());
const getTraceSpanBadgeStyleForRefSpy = vi.hoisted(() =>
  vi.fn(() => ({ backgroundColor: 'rgb(15,23,42)', color: 'rgb(248,250,252)' })),
);

vi.mock('./trace-span-name-badge', () => ({
  TraceSpanNameBadge: (props: {
    /** Canonical span ref rendered in the topology preview. */
    readonly spanRef: SpanRef;
    /** Graph facade used to resolve the preview badge name. */
    readonly traceGraph: TraceGraph;
    /** Whether topology-hidden previews should receive hidden-span styling. */
    readonly filtered?: boolean;
    /** Whether popup preview badges have their own click affordance. */
    readonly interactive?: boolean;
    /** Existing resolved span badge color and text styling. */
    readonly style?: CSSProperties;
  }) => {
    traceSpanNameBadgeSpy(props);
    return (
      <span
        data-testid="topology-preview-span-badge"
        data-filtered={String(props.filtered)}
        data-interactive={String(props.interactive)}
        style={props.style}
      >
        {props.traceGraph.getSpanName(props.spanRef)}
      </span>
    );
  },
}));

vi.mock('../../../utils/trace-span-badge-style', () => ({
  getTraceSpanBadgeStyleForRef: getTraceSpanBadgeStyleForRefSpy,
}));

const traceSettings = {} as TraceVisSettings;
const colorScheme: TraceColorScheme = DEFAULT_TRACE_COLOR_SCHEME;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

describe('TraceTopologySpanGroupTooltip', () => {
  afterEach(() => {
    flushSync(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    traceSpanNameBadgeSpy.mockClear();
    getTraceSpanBadgeStyleForRefSpy.mockClear();
  });

  it('explains collapsed groups and previews the first hidden spans with ordinary badge colors', () => {
    const firstPreviewSpanRef = 2 as SpanRef;
    const secondPreviewSpanRef = 3 as SpanRef;
    const traceGraph = createTraceGraph({
      [firstPreviewSpanRef]: 'fetch.request',
      [secondPreviewSpanRef]: 'deserialize.response',
    });

    renderTopologySpanGroupTooltip({
      group: {
        representativeSpanRef: 1 as SpanRef,
        representedSpanCount: 5,
        previewSpanRefs: [firstPreviewSpanRef, secondPreviewSpanRef],
        isExpanded: false,
      },
      traceGraph,
    });

    expect(container?.textContent).toContain('Collapsed span group');
    expect(container?.textContent).toContain('One visible span represents 4 hidden spans.');
    expect(container?.textContent).toContain('Hidden spans');
    expect(container?.textContent).toContain('fetch.request');
    expect(container?.textContent).toContain('deserialize.response');
    expect(container?.textContent).toContain('+2 more');
    expect(container?.textContent).not.toContain('Click the');

    const badges = container?.querySelectorAll('[data-testid="topology-preview-span-badge"]');
    expect(badges).toHaveLength(2);
    expect(badges?.[0]?.getAttribute('data-filtered')).toBe('false');
    expect(badges?.[0]?.getAttribute('data-interactive')).toBe('false');
    expect(badges?.[1]?.getAttribute('data-filtered')).toBe('false');
    expect(badges?.[1]?.getAttribute('data-interactive')).toBe('false');
    expect(traceSpanNameBadgeSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        spanRef: firstPreviewSpanRef,
        traceGraph,
        colorScheme,
        filtered: false,
        interactive: false,
      }),
    );
    expect(traceSpanNameBadgeSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ spanRef: secondPreviewSpanRef }),
    );
    expect(getTraceSpanBadgeStyleForRefSpy).toHaveBeenNthCalledWith(
      1,
      traceGraph,
      firstPreviewSpanRef,
      traceSettings,
      colorScheme,
    );
    expect(getTraceSpanBadgeStyleForRefSpy).toHaveBeenNthCalledWith(
      2,
      traceGraph,
      secondPreviewSpanRef,
      traceSettings,
      colorScheme,
    );
  });

  it('explains expanded groups and omits the remainder when every represented span is shown', () => {
    const firstPreviewSpanRef = 2 as SpanRef;
    const secondPreviewSpanRef = 3 as SpanRef;
    const traceGraph = createTraceGraph({
      [firstPreviewSpanRef]: 'first-child',
      [secondPreviewSpanRef]: 'second-child',
    });

    renderTopologySpanGroupTooltip({
      group: {
        representativeSpanRef: 1 as SpanRef,
        representedSpanCount: 3,
        previewSpanRefs: [firstPreviewSpanRef, secondPreviewSpanRef],
        isExpanded: true,
      },
      traceGraph,
    });

    expect(container?.textContent).toContain('Expanded span group');
    expect(container?.textContent).toContain('2 represented spans are currently expanded.');
    expect(container?.textContent).toContain('Represented spans');
    expect(container?.textContent).not.toContain('Click the');
    expect(container?.textContent).not.toContain('more');
  });

  it('handles singular hidden spans and groups without preview metadata', () => {
    const traceGraph = createTraceGraph({});

    renderTopologySpanGroupTooltip({
      group: {
        representativeSpanRef: 1 as SpanRef,
        representedSpanCount: 2,
        isExpanded: false,
      },
      traceGraph,
    });

    expect(container?.textContent).toContain('One visible span represents 1 hidden span.');
    expect(container?.querySelector('[data-testid="topology-preview-span-badge"]')).toBeNull();
    expect(container?.textContent).not.toContain('more');
    expect(getTraceSpanBadgeStyleForRefSpy).not.toHaveBeenCalled();
  });
});

/** Creates the minimal graph facade used by topology span preview badges. */
function createTraceGraph(namesBySpanRef: Readonly<Record<number, string>>): TraceGraph {
  return {
    getSpanName: (spanRef: SpanRef) => namesBySpanRef[spanRef] ?? null,
  } as TraceGraph;
}

/** Mounts one topology-group popup card with shared trace styling inputs. */
function renderTopologySpanGroupTooltip(params: {
  /** Sparse group shown in the hover tooltip. */
  readonly group: TraceTopologySpanGroup;
  /** Graph that resolves the represented span names. */
  readonly traceGraph: TraceGraph;
}): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(
      <TraceTopologySpanGroupTooltip
        group={params.group}
        traceGraph={params.traceGraph}
        colorScheme={colorScheme}
        traceSettings={traceSettings}
      />,
    );
  });
}
