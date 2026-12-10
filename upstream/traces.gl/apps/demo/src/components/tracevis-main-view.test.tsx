import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commandManager } from 'traces.gl/panels';
import { TRACEVIS_HELP_COMMAND_ID } from 'traces.gl/trace-layers/react';
import {
  applyTraceSearchFilterState,
  buildTraceChunkDataFromTraceProcesses,
  createStaticTraceGraphRuntimeSource,
  TraceGraph,
  TraceSqlController,
} from 'traces.gl/trace-layers/trace';
import { TRACEVIS_TIME_MEASURE_COMMAND_ID } from 'traces.gl/widgets';

import { TRACEVIS_EXAMPLE_TRACES } from '../examples/tracevis-examples';
import {
  buildTracevisDemoBookmarkUrlSearch,
  parseTracevisDemoUrlState,
} from '../lib/demo-url-state';
import { MainView } from './tracevis-main-view';

import type {
  TraceSpanCardCustomTab,
  TraceSpanTreePanelProps,
  TraceTrackManagerProps,
} from 'traces.gl/trace-layers/react';
import type {
  SpanRef,
  TraceCrossProcessDependency,
  TraceCrossProcessEndpointId,
  TraceDependencyId,
  TraceProcess,
  TracePath,
  TraceSpan,
  TraceSpanId,
  TraceThread,
  TraceThreadId,
} from 'traces.gl/trace-layers/trace';
import type { Root } from 'react-dom/client';

const mockState = vi.hoisted(() => ({ current: null as any }));
const renderedDeckTraceGraphProps = vi.hoisted(() => ({ current: null as any }));
const renderedEmptyDeckProps = vi.hoisted(() => ({ current: null as any }));
const renderedTraceTrackManagerProps = vi.hoisted(() => ({ current: null as any }));
const renderedExtensionTrackManagerProps = vi.hoisted(() => ({ current: null as any }));
const renderedTraceSpanCardProps = vi.hoisted(() => ({ current: null as any }));
const renderedTraceSmallMultiplesProps = vi.hoisted(() => ({ current: null as any }));
const deckTraceGraphHandle = vi.hoisted(() => ({
  centerOnTime: vi.fn(),
  fitTimeWindow: vi.fn(),
  resetView: vi.fn(),
}));
const webMcpTestState = vi.hoisted(() => ({
  buildLaunchUrl: vi.fn(() => 'codex://new?prompt=Review+the+selected+trace'),
  cleanup: vi.fn(),
  facade: null as any,
  getSnapshot: null as (() => unknown) | null,
  install: vi.fn(),
  smallMultiplesFitTimeWindow: vi.fn(),
  visibleTimeWindow: { startTimeMs: 2, endTimeMs: 8 },
}));
const clipboardWriteText = vi.hoisted(() => vi.fn());
const mockStoreListeners = vi.hoisted(() => new Set<() => void>());

/** Adds the runtime-owned demo actions omitted by compact per-test fixtures. */
function ensureRuntimeStoreTestState() {
  const tracevis = mockState.current.tracevis;
  tracevis.selectedTraceRuntimeSelection ??= [];
  tracevis.selectedTraceRuntimeSlots ??= [];
  tracevis.traceSearchFilterState ??= { filters: [], isolatedFilterId: null };
  tracevis.observeWhySlowAnalysisContext ??= () => {};
  tracevis.setTraceSearchFilterState ??= (searchFilterState: any) => {
    tracevis.traceSearchFilterState = searchFilterState;
    tracevis.selectedTraceRuntimeSlots = tracevis.selectedTraceRuntimeSlots.map((runtime: any) =>
      runtime
        ? {
            ...runtime,
            traceGraph: applyTraceSearchFilterState(runtime.traceGraph, searchFilterState),
          }
        : null,
    );
    notifyMockStoreListeners();
  };
  tracevis.updatePrimaryTraceRuntimeGraph ??= (update: (traceGraph: TraceGraph) => TraceGraph) => {
    const firstReadyIndex = tracevis.selectedTraceRuntimeSlots.findIndex(Boolean);
    if (firstReadyIndex < 0) {
      return;
    }
    const runtime = tracevis.selectedTraceRuntimeSlots[firstReadyIndex];
    tracevis.selectedTraceRuntimeSlots = tracevis.selectedTraceRuntimeSlots.map(
      (candidate: any, index: number) =>
        index === firstReadyIndex
          ? { ...runtime, traceGraph: update(runtime.traceGraph) }
          : candidate,
    );
    notifyMockStoreListeners();
  };
  tracevis.setSelectedTraceRuntimeSelection ??= (selection: readonly any[]) => {
    if (
      tracevis.selectedTraceRuntimeSelection.length === selection.length &&
      tracevis.selectedTraceRuntimeSelection.every(
        (item: any, index: number) =>
          getMockTraceRuntimeKey(item) === getMockTraceRuntimeKey(selection[index]) &&
          item.displayName === selection[index].displayName,
      )
    ) {
      return;
    }
    const existingByKey = new Map(
      tracevis.selectedTraceRuntimeSlots
        .filter(Boolean)
        .map((runtime: any) => [getMockTraceRuntimeKey(runtime), runtime]),
    );
    tracevis.selectedTraceRuntimeSelection = selection;
    tracevis.selectedTraceRuntimeSlots = selection.map(
      (item) => existingByKey.get(getMockTraceRuntimeKey(item)) ?? null,
    );
    notifyMockStoreListeners();

    const completions = selection.map(async (item, index) => {
      const existing = tracevis.selectedTraceRuntimeSlots[index];
      if (existing || !tracevis.loadTrace) {
        return existing;
      }
      const traceData = await tracevis.loadTrace(item);
      if (!traceData) {
        return null;
      }
      const runtimeSource = createStaticTraceGraphRuntimeSource({
        identityKey: `tracevis-demo-test:${getMockTraceRuntimeKey(item)}`,
        name: item.displayName,
        spanLayout: traceData.spanLayout,
        chunks: buildTraceChunkDataFromTraceProcesses(traceData.ranks),
        crossProcessDependencies: traceData.crossProcessDependencies,
      });
      const traceGraph = applyTraceSearchFilterState(
        new TraceGraph(runtimeSource),
        tracevis.traceSearchFilterState,
      );
      return {
        ...item,
        key: getMockTraceRuntimeKey(item),
        runId: item.runId ?? null,
        runtimeSource,
        traceGraph,
      };
    });
    void Promise.all(completions).then((runtimes) => {
      if (tracevis.selectedTraceRuntimeSelection !== selection) {
        return;
      }
      tracevis.selectedTraceRuntimeSlots = runtimes;
      notifyMockStoreListeners();
    });
  };
  return mockState.current;
}

/** Returns the canonical identity used by the compact runtime-store test double. */
function getMockTraceRuntimeKey(trace: { source: string; runId?: string | null; traceId: string }) {
  return `${trace.source}:${trace.runId ?? ''}:${trace.traceId}`;
}

/** Re-renders selectors subscribed through the mocked Zustand store. */
function notifyMockStoreListeners() {
  for (const listener of mockStoreListeners) {
    listener();
  }
}

/** Projects mocked DeckTraceGraph engine and React config props for test assertions. */
function projectRenderedDeckTraceGraphProps(props: {
  /** Mocked mounted TraceEngine exposed by the DeckTraceGraph test double. */
  engine?: {
    /** Returns the mocked engine renderer snapshot. */
    getSnapshot: () => Record<string, unknown>;
  };
  /** Mocked React-owned DeckTraceGraph config props. */
  reactConfig?: Record<string, unknown>;
}) {
  return {
    ...props,
    ...(props.engine?.getSnapshot() ?? {}),
    ...(props.reactConfig ?? {}),
  };
}

/** Renders the single mocked catalog widget and its Preact-owned React portal target. */
function MockTraceCatalogSidebar({
  widgets,
}: {
  /** Deck widgets mounted by either the empty shell or the loaded trace view. */
  widgets?: readonly {
    /** Properties supplied when constructing the mocked deck widget. */
    props: Record<string, unknown>;
  }[];
}) {
  const traceCatalogWidget = widgets?.find(
    (widget) => widget.props.id === 'tracevis-trace-catalog',
  );
  if (!traceCatalogWidget) {
    return null;
  }

  const traceCatalogPanel = traceCatalogWidget.props.panel as {
    /** Options passed to the mocked trace catalog panel. */
    props: {
      /** Reports the mount target that bridges the Preact panel to its React Track Manager. */
      onTrackManagerContainerChange?: (container: HTMLDivElement | null) => void;
      onExtensionManagerContainerChange?: (container: HTMLDivElement | null) => void;
      onSidebarActionsContainerChange?: (container: HTMLDivElement | null) => void;
      /** Reports the mount target that bridges the Preact panel to its React SQL analysis. */
      onSqlPanelContainerChange?: (container: HTMLDivElement | null) => void;
    };
  };

  return (
    <aside aria-label="Traces" data-testid="trace-catalog-sidebar">
      <div>Uploaded traces</div>
      {traceCatalogPanel.props.onTrackManagerContainerChange ? (
        <div
          data-testid="trace-track-manager-slot"
          ref={traceCatalogPanel.props.onTrackManagerContainerChange}
        />
      ) : null}
      {traceCatalogPanel.props.onSqlPanelContainerChange ? (
        <div
          data-testid="trace-sql-panel-slot"
          ref={traceCatalogPanel.props.onSqlPanelContainerChange}
        />
      ) : null}
      <div>Examples</div>
    </aside>
  );
}

vi.mock('../tracevis-store', async () => {
  const ReactModule = await vi.importActual<typeof import('react')>('react');
  return {
    useRoomStore: (selector: (state: unknown) => unknown) => {
      const [, rerender] = ReactModule.useReducer((version) => version + 1, 0);
      ReactModule.useEffect(() => {
        mockStoreListeners.add(rerender);
        return () => {
          mockStoreListeners.delete(rerender);
        };
      }, [rerender]);
      return selector(ensureRuntimeStoreTestState());
    },
    roomStore: {
      getState: () => ensureRuntimeStoreTestState(),
      subscribe: (listener: () => void) => {
        mockStoreListeners.add(listener);
        return () => mockStoreListeners.delete(listener);
      },
    },
  };
});
vi.mock('../widgets/trace-catalog-widget', () => ({
  TraceCatalogPanel: class TraceCatalogPanel {
    constructor(public readonly props: unknown) {}
  },
  mountTraceCatalogPanel: (
    container: HTMLDivElement,
    props: {
      onTrackManagerContainerChange?: (container: HTMLDivElement | null) => void;
      onExtensionManagerContainerChange?: (container: HTMLDivElement | null) => void;
      onSidebarActionsContainerChange?: (container: HTMLDivElement | null) => void;
    },
  ) => {
    const examples = document.createElement('div');
    examples.textContent = 'Examples';
    container.appendChild(examples);
    const trackManagerSlot = document.createElement('div');
    trackManagerSlot.dataset.testid = 'trace-track-manager-slot';
    container.appendChild(trackManagerSlot);
    props.onTrackManagerContainerChange?.(trackManagerSlot);
    const extensionSlot = document.createElement('div');
    extensionSlot.dataset.testid = 'trace-extension-manager-slot';
    container.appendChild(extensionSlot);
    props.onExtensionManagerContainerChange?.(extensionSlot);
    const actionsSlot = document.createElement('div');
    container.appendChild(actionsSlot);
    props.onSidebarActionsContainerChange?.(actionsSlot);
    return () => {
      props.onTrackManagerContainerChange?.(null);
      props.onExtensionManagerContainerChange?.(null);
      props.onSidebarActionsContainerChange?.(null);
      extensionSlot.remove();
      actionsSlot.remove();
      trackManagerSlot.remove();
      examples.remove();
    };
  },
}));
vi.mock('traces.gl/trace-layers/trace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('traces.gl/trace-layers/trace')>()),
  getSameNameNavigation: () => null,
  getThreadNavigation: () => null,
}));
vi.mock('traces.gl/trace-layers/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('traces.gl/trace-layers/react')>()),
  BreadcrumbNavigator: () => null,
  TraceDependencyControls: ({
    id,
    settings,
    onSettingsChange,
  }: {
    id?: string;
    settings: { crossProcessDependencyMode: 'all' | 'none' };
    onSettingsChange: (settings: { crossProcessDependencyMode: 'all' | 'none' }) => void;
  }) => (
    <div id={id} data-testid="trace-dependency-controls">
      <select
        aria-label="Cross-process arrows"
        value={settings.crossProcessDependencyMode}
        onChange={(event) =>
          onSettingsChange({
            crossProcessDependencyMode: event.currentTarget.value as 'all' | 'none',
          })
        }
      >
        <option value="all">Shown</option>
        <option value="none">Hidden</option>
      </select>
    </div>
  ),
  TraceDependencyTraversalPanel: () => (
    <div data-testid="trace-dependency-traversal-panel">Dependency paths</div>
  ),
  TraceDependencySummaryPanel: () => (
    <div data-testid="trace-dependency-summary-panel">Dependency summary</div>
  ),
  TraceCriticalPathPanel: ({
    controller,
    highlighted,
    onHighlightPath,
    onClearHighlight,
  }: {
    controller: { getSnapshot: () => { analysis: { path: TracePath | null } } };
    highlighted?: boolean;
    onHighlightPath?: (path: TracePath) => void;
    onClearHighlight?: () => void;
  }) => {
    const path = controller.getSnapshot().analysis.path;
    return (
      <div data-testid="trace-critical-path-panel">
        Critical path candidate
        <button
          type="button"
          disabled={!path}
          onClick={() => (highlighted ? onClearHighlight?.() : path && onHighlightPath?.(path))}
        >
          {highlighted ? 'Clear highlight' : 'Highlight path'}
        </button>
      </div>
    );
  },
  TraceSqlPanel: () => <div data-testid="trace-sql-panel">Local SQL</div>,
  TraceLayoutControls: ({
    id,
    settings,
    onSettingsChange,
  }: {
    id?: string;
    settings: { layoutDensity: 'compact' | 'flamegraph' };
    onSettingsChange: (settings: { layoutDensity: 'compact' | 'flamegraph' }) => void;
  }) => (
    <div id={id} data-testid="trace-layout-controls">
      <select
        aria-label="Span spacing"
        value={settings.layoutDensity}
        onChange={(event) =>
          onSettingsChange({
            layoutDensity: event.currentTarget.value as 'compact' | 'flamegraph',
          })
        }
      >
        <option value="compact">Compact</option>
        <option value="flamegraph">Flamegraph</option>
      </select>
    </div>
  ),
  getTraceSpanBadgeStyleForRef: () => ({ backgroundColor: '#000', color: '#fff' }),
  HeapMemoryInfoBar: () => <div data-testid="heap-memory-info" />,
  DeckTraceGraph: (props: unknown) => {
    React.useImperativeHandle(
      (props as { ref?: React.Ref<unknown> }).ref,
      () => deckTraceGraphHandle,
    );
    renderedDeckTraceGraphProps.current = projectRenderedDeckTraceGraphProps(
      props as Parameters<typeof projectRenderedDeckTraceGraphProps>[0],
    );
    return (
      <div data-testid="deck-trace-graph">
        <MockTraceCatalogSidebar widgets={renderedDeckTraceGraphProps.current.widgets} />
      </div>
    );
  },
  TraceSmallMultiplesViewer: (props: {
    items: readonly { id: string; label: string; engine: unknown }[];
    primaryReactConfig?: { widgets?: readonly { props: Record<string, unknown> }[] };
    onPrimaryControllerChange?: (controller: unknown | null) => void;
  }) => {
    renderedTraceSmallMultiplesProps.current = props;
    const primaryController = React.useMemo(
      () =>
        props.items[0]
          ? {
              engine: props.items[0].engine,
              fitTimeWindow: (startTimeMs: number, endTimeMs: number) => {
                webMcpTestState.smallMultiplesFitTimeWindow(startTimeMs, endTimeMs);
                return {
                  ok: true,
                  context: { visibleTimeWindow: webMcpTestState.visibleTimeWindow },
                };
              },
              getContext: () => ({ visibleTimeWindow: webMcpTestState.visibleTimeWindow }),
              subscribe: () => () => undefined,
            }
          : null,
      [props.items],
    );
    React.useEffect(() => {
      props.onPrimaryControllerChange?.(primaryController);
      return () => props.onPrimaryControllerChange?.(null);
    }, [primaryController, props.onPrimaryControllerChange]);
    return (
      <div data-testid="trace-small-multiples-viewer">
        <MockTraceCatalogSidebar widgets={props.primaryReactConfig?.widgets} />
        {props.items.map(({ id, label }) => (
          <div key={id} data-trace-id={id}>
            {label}
          </div>
        ))}
      </div>
    );
  },
  TraceTrackManager: (props: TraceTrackManagerProps) => {
    if (props.title === 'Extensions') {
      renderedExtensionTrackManagerProps.current = props;
    } else {
      renderedTraceTrackManagerProps.current = props;
    }
    return (
      <section aria-label={props.title} data-testid="trace-track-manager">
        {props.trackState.rows.map((track) => (
          <React.Fragment key={track.id}>
            <button
              aria-label={`Reorder ${track.label}; use the up and down arrow keys`}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
                  return;
                }
                const nextTrackIds = [...props.trackState.arrangement.trackOrder];
                const sourceIndex = nextTrackIds.indexOf(track.id);
                const targetIndex = sourceIndex + (event.key === 'ArrowUp' ? -1 : 1);
                if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= nextTrackIds.length) {
                  return;
                }
                nextTrackIds.splice(sourceIndex, 1);
                nextTrackIds.splice(targetIndex, 0, track.id);
                props.onTrackOrderChange?.(nextTrackIds);
              }}
              type="button"
            />
            <button
              aria-label={`${track.isHidden ? 'Show' : 'Hide'} ${track.label}`}
              onClick={() => props.onToggleTrackVisibility?.(track.id)}
              type="button"
            />
            {track.kind === 'group' && track.childCount > 0 ? (
              <button
                aria-label={`${track.isCollapsed ? 'Expand' : 'Collapse'} ${track.label}`}
                onClick={() => props.onToggleTrackCollapse?.(track.id)}
                type="button"
              />
            ) : null}
          </React.Fragment>
        ))}
        <button
          aria-label="Hide all tracks"
          onClick={() => props.onSetAllTracksVisible?.(false)}
          type="button"
        />
        <button
          aria-label="Show all tracks"
          onClick={() => props.onSetAllTracksVisible?.(true)}
          type="button"
        />
      </section>
    );
  },
  SpanInspectorPopup: ({
    children,
    onPresentationChange,
    presentation,
  }: {
    children?: React.ReactNode;
    onPresentationChange?: (presentation: 'overlay' | 'sidebar') => void;
    presentation?: 'overlay' | 'sidebar';
  }) => (
    <div data-presentation={presentation} data-testid="span-inspector-popup">
      {onPresentationChange ? (
        <button
          aria-label={
            presentation === 'sidebar' ? 'Move inspector to bottom' : 'Move inspector to right'
          }
          onClick={() => onPresentationChange(presentation === 'sidebar' ? 'overlay' : 'sidebar')}
          type="button"
        />
      ) : null}
      {children}
    </div>
  ),
  useSpanInspectorPresentation: (defaultPresentation: 'overlay' | 'sidebar' = 'sidebar') => {
    const storedPresentation = window.localStorage.getItem('trace-span-inspector:presentation');
    const [presentation, setPresentation] = React.useState(
      storedPresentation === 'overlay' || storedPresentation === 'sidebar'
        ? storedPresentation
        : defaultPresentation,
    );
    return [
      presentation,
      (nextPresentation: 'overlay' | 'sidebar') => {
        setPresentation(nextPresentation);
        window.localStorage.setItem('trace-span-inspector:presentation', nextPresentation);
      },
    ];
  },
  SPAN_INSPECTOR_DEFAULT_WIDTH_PX: 300,
  TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX: 300,
  SpanInspectorHiddenSpanNotice: () => null,
  TraceSpanBadge: ({ label }: { label: React.ReactNode }) => <span>{label}</span>,
  TraceSpanCard: (props: {
    inspectorActions?: React.ReactNode;
    customTabs?: readonly { id: string; content: React.ReactNode }[];
  }) => {
    renderedTraceSpanCardProps.current = props;
    return (
      <div data-testid="trace-span-card">
        {props.inspectorActions}
        {props.customTabs?.map((tab) => (
          <div data-testid={`trace-span-card-tab-${tab.id}`} key={tab.id}>
            {tab.content}
          </div>
        ))}
      </div>
    );
  },
  TraceSpanInspectorActions: ({
    spanRef,
    onFocusSpanRef,
    onOpenSpanTree,
  }: {
    spanRef: SpanRef;
    onFocusSpanRef: (spanRef: SpanRef) => void;
    onOpenSpanTree?: (spanRef: SpanRef) => void;
  }) => (
    <div data-testid="trace-span-inspector-actions">
      <button
        aria-label="Focus on selected span"
        onClick={() => onFocusSpanRef(spanRef)}
        type="button"
      />
      {onOpenSpanTree ? (
        <button
          aria-label="Open selected span in Span Tree"
          onClick={() => onOpenSpanTree(spanRef)}
          type="button"
        />
      ) : null}
    </div>
  ),
  TraceSpanFocusIndicator: ({
    focused,
    focusedSpanContent,
    onToggleFocus,
    selected,
  }: {
    focused: boolean;
    focusedSpanContent?: React.ReactNode;
    onToggleFocus: () => void;
    selected: boolean;
  }) =>
    selected ? (
      <div data-testid={focused ? 'focused-span-indicator' : 'span-focus-hint'}>
        {focusedSpanContent}
        <button onClick={onToggleFocus} type="button">
          {focused ? 'Exit focus' : 'Focus'}
        </button>
      </div>
    ) : null,
  TraceSpanInspectorNavigation: ({ scopes }: { scopes: readonly unknown[] }) =>
    scopes.length > 0 ? <div data-testid="span-inspector-navigation" /> : null,
  TraceSpanTreePanel: (props: TraceSpanTreePanelProps) => (
    <aside id={props.id} data-testid="trace-span-tree-panel">
      Span Tree
      <button type="button" onClick={props.onClose}>
        Close Span Tree
      </button>
    </aside>
  ),
  TRACEVIS_SHORTCUTS: [],
  useEmbeddedTraceController: ({ engine }: { engine: unknown }) => ({
    controller: engine
      ? {
          engine,
          fitTimeWindow: (startTimeMs: number, endTimeMs: number) => {
            deckTraceGraphHandle.fitTimeWindow(startTimeMs, endTimeMs);
            return {
              ok: true,
              context: { visibleTimeWindow: webMcpTestState.visibleTimeWindow },
            };
          },
          getContext: () => ({ visibleTimeWindow: webMcpTestState.visibleTimeWindow }),
          subscribe: () => () => undefined,
        }
      : null,
    viewportWidget: engine
      ? {
          placement: 'fill',
          viewId: 'main',
          props: { id: 'tracevis-webmcp-viewport-observer' },
        }
      : null,
  }),
}));
vi.mock('traces.gl/webmcp', () => ({
  buildTracevisCodexLaunchUrl: webMcpTestState.buildLaunchUrl,
  installTracevisWebMcp: (options: {
    facade: {
      commands: {
        list: () => readonly { id: string }[];
        execute: (commandId: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
      getSnapshot: () => unknown;
    };
  }) => {
    webMcpTestState.facade = options.facade;
    webMcpTestState.getSnapshot = options.facade.getSnapshot;
    webMcpTestState.install(options);
    return webMcpTestState.cleanup;
  },
}));
vi.mock('traces.gl/widgets', () => ({
  OMNI_BOX_QUERY_ACTION_EVENT: 'tracevis:omni-box-query-action',
  TRACEVIS_TIME_MEASURE_COMMAND_ID: 'time-measure.toggle',
  ColorLegendWidget: class ColorLegendWidget {
    placement = 'bottom-right';
    viewId: string | null;
    props: Record<string, unknown>;

    constructor(props: Record<string, unknown>) {
      this.props = props;
      this.viewId = typeof props.viewId === 'string' ? props.viewId : null;
    }
  },
  createStudioSettingsWidget: (props: Record<string, unknown>) => ({
    placement: props.placement ?? 'top-left',
    viewId: null,
    props: { id: props.id, ...props },
  }),
  SidebarPanelWidget: class SidebarPanelWidget {
    placement: string;
    viewId: string | null = null;
    props: Record<string, unknown>;

    constructor(props: Record<string, unknown>) {
      this.props = { showCloseButton: false, ...props };
      this.placement = String(props.placement ?? 'top-left');
    }
  },
}));
vi.mock('../lib/vis-settings-panel-definitions', () => ({
  getVisSettingsSchema: () => ({ sections: [] }),
  getVisSettingsUpdatesFromPanelState: () => ({}),
  toVisSettingsState: () => ({}),
}));
vi.mock('@deck.gl/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@deck.gl/core')>();
  return {
    ...actual,
    OrthographicView: class OrthographicView {
      constructor(public readonly props: unknown) {}
    },
  };
});
vi.mock('@deck.gl/react', () => ({
  DeckGL: (props: unknown) => {
    renderedEmptyDeckProps.current = props;
    return (
      <div data-testid="deck-empty-shell">
        <MockTraceCatalogSidebar widgets={renderedEmptyDeckProps.current.widgets} />
      </div>
    );
  },
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  window.localStorage.removeItem('trace-span-inspector:presentation');
  webMcpTestState.buildLaunchUrl.mockClear();
  webMcpTestState.cleanup.mockClear();
  webMcpTestState.facade = null;
  webMcpTestState.getSnapshot = null;
  webMcpTestState.install.mockClear();
  webMcpTestState.smallMultiplesFitTimeWindow.mockClear();
  deckTraceGraphHandle.resetView.mockClear();
  deckTraceGraphHandle.centerOnTime.mockClear();
  deckTraceGraphHandle.fitTimeWindow.mockClear();
  clipboardWriteText.mockClear();
  renderedTraceSmallMultiplesProps.current = null;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboardWriteText },
  });
});

/**
 * Builds one minimal uploaded-trace process for tracevis demo tests.
 */
function createProcess(processId: string, spanId: string): TraceProcess {
  const thread: TraceThread = {
    type: 'trace-thread',
    name: `${processId}-thread`,
    threadId: `${processId}-thread` as TraceThreadId,
    processId,
  };
  const block: TraceSpan = {
    type: 'trace-span',
    spanId: spanId as TraceSpanId,
    threadId: thread.threadId,
    processName: processId,
    name: spanId,
    keywords: [],
    primaryTimingKey: 'primary',
    timings: {
      primary: {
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

  return {
    type: 'trace-process',
    processId,
    name: processId,
    rankNum: 0,
    stepNum: 0,
    threads: [thread],
    threadMap: { [thread.threadId]: thread },
    spans: [block],
    spanMap: { [block.spanId]: block },
    instants: [],
    instantMap: {},
    threadInstantMap: {},
    counters: [],
    counterMap: {},
    threadCounterMap: {},
    sameProcessDependencies: [],
    remoteDependencies: [],
  };
}

/** Builds a small local/example workspace for URL ownership regressions. */
function createUrlPrivacyTestState() {
  return {
    tracevis: {
      errorMap: {},
      visSettings: {
        traceColorSchemeId: 'processes',
        sameProcessDependencyMode: 'all',
        crossProcessDependencyMode: 'all',
        trackAggregationMode: 'separate-threads',
        showInstants: false,
        showCounters: false,
        transitions: false,
        followCriticalPathAnimationMode: 'none',
        criticalPathAnimationIntervalMs: 75,
        criticalPathTrailLength: 1,
        showPathsOnly: false,
        showOverview: false,
        showSubmits: true,
        dependencyOpacity: 1,
        highlightFadeFactor: 0.2,
        extendedSelectionFadeOpacity: 0.2,
        minBlockTimeMs: 0,
        threadDisplayMode: 'all',
        selectedThreadNames: [],
        sortThreads: false,
        lineRoutingMode: 'straight',
        processLayoutMode: 'interleaved',
        layoutDensity: 'comfortable',
        traceOffsetMs: 0,
        traceScale: 1,
        widgetTheme: 'light',
      },
      getSelectedTraceColorScheme: () => ({ id: 'processes' }),
      traceColorSchemes: [{ id: 'processes' }],
      setVisSettings: vi.fn((settings: Record<string, unknown>) => {
        Object.assign(mockState.current.tracevis.visSettings, settings);
        notifyMockStoreListeners();
      }),
      setSelectedTimeRange: vi.fn(),
      setError: vi.fn(),
      uploadedTraces: { 'local-trace': {} },
      uploadedTraceMetadatas: [],
      loadTrace: vi.fn(async ({ source }: { source: string }) => ({
        ranks: [
          source === 'uploaded'
            ? createProcess('local-process', 'local-span')
            : createProcess('example-process', 'example-span'),
        ],
        crossProcessDependencies: [],
      })),
      exampleTraceSelectionMap: {},
      setExampleTraceSelectionMap: vi.fn((selection: Record<string, boolean>) => {
        mockState.current.tracevis.exampleTraceSelectionMap = selection;
        notifyMockStoreListeners();
      }),
      uploadedTraceSelectionMap: { 'local-trace': true },
      setUploadedTraceSelectionMap: vi.fn((selection: Record<string, boolean>) => {
        mockState.current.tracevis.uploadedTraceSelectionMap = selection;
        notifyMockStoreListeners();
      }),
      selectedSpanRefs: [],
      setSelectedSpanRefs: vi.fn((refs: SpanRef[]) => {
        mockState.current.tracevis.selectedSpanRefs = refs;
        notifyMockStoreListeners();
      }),
      defaultSelectionState: { selectedSpanRefs: [], expandedProcessIds: [] },
      setExpandedProcessIds: vi.fn(),
      pushBreadcrumb: vi.fn(),
      highlightedSpanRefs: [],
      extendedSelectionMode: 'none',
      navigateToSpanRef: vi.fn(),
      breadcrumb: [],
      breadcrumbIndex: -1,
      goToBreadcrumb: vi.fn(),
    },
  };
}

/**
 * Renders a component into a detached happy-dom root.
 */
function renderComponent(element: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root?.render(element);
  });
}

/**
 * Waits one event-loop turn so async trace loading effects can commit state.
 */
async function waitForQueuedEffects() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  flushSync(() => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
  renderedDeckTraceGraphProps.current = null;
  renderedEmptyDeckProps.current = null;
  renderedTraceTrackManagerProps.current = null;
  renderedExtensionTrackManagerProps.current = null;
  renderedTraceSpanCardProps.current = null;
  window.history.replaceState(null, '', '/');
  window.localStorage.removeItem('trace-span-inspector:presentation');
  vi.restoreAllMocks();
});

describe('MainView', () => {
  it('renders the widget shell before any trace is selected', async () => {
    mockState.current = {
      tracevis: {
        errorMap: {},
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview: false,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'light',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings: vi.fn(),
        timeRange: null,
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: {},
        uploadedTraceMetadatas: [],
        loadTrace: vi.fn(),
        uploadedTraceSelectionMap: {},
        selectedSpanRefs: [],
        setSelectedSpanRefs: vi.fn(),
        defaultSelectionState: {
          selectedSpanRefs: [],
          expandedProcessIds: [],
        },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    };

    renderComponent(<MainView />);
    await waitForQueuedEffects();

    expect(renderedDeckTraceGraphProps.current).toBeNull();
    expect(renderedTraceTrackManagerProps.current).toBeNull();
    expect(renderedEmptyDeckProps.current.layers).toEqual([]);
    expect(renderedEmptyDeckProps.current.widgets).toHaveLength(2);
    expect(renderedEmptyDeckProps.current.widgets[0].props.id).toBe('tracevis-theme');
    expect(renderedEmptyDeckProps.current.widgets[1].props.id).toBe('tracevis-studio-settings');
    expect(renderedEmptyDeckProps.current.widgets[1].props.hideTrigger).toBe(true);
    expect(
      container?.querySelector('[data-testid="trace-workspace-header"]')?.textContent,
    ).toContain('Load a trace to search');
    const sqlToggle = container?.querySelector('[aria-label="Open SQL Editor"]');
    expect(
      container
        ?.querySelector('[data-testid="trace-workspace-status-bar"]')
        ?.contains(sqlToggle ?? null),
    ).toBe(true);
    expect(
      container
        ?.querySelector('[data-testid="trace-workspace-action-bar"]')
        ?.contains(sqlToggle ?? null),
    ).toBe(false);
    expect(sqlToggle?.textContent).toContain('DuckDB');
    expect(sqlToggle?.textContent).not.toContain('SQL editor');
    const catalogSidebar = container?.querySelector<HTMLElement>(
      '[data-testid="trace-catalog-sidebar"]',
    );
    expect(catalogSidebar).not.toBeNull();
    expect(
      catalogSidebar?.querySelector('[data-testid="trace-track-manager-slot"]'),
    ).not.toBeNull();
    expect(catalogSidebar?.querySelector('[data-testid="trace-track-manager"]')).toBeNull();
    expect(webMcpTestState.install).toHaveBeenCalledOnce();
    expect(webMcpTestState.getSnapshot?.()).toEqual({
      version: 1,
      ready: false,
      context: null,
    });
    expect(webMcpTestState.facade.commands.list().map(({ id }: { id: string }) => id)).toContain(
      'tracevis.trace.getComparisonSummary',
    );
    expect(webMcpTestState.facade.commands.list().map(({ id }: { id: string }) => id)).toEqual(
      expect.arrayContaining([
        'tracevis.trace.investigateSpan',
        'tracevis.trace.followEvidence',
        'tracevis.trace.startAnalysis',
        'tracevis.trace.getAnalysisStatus',
      ]),
    );
  });

  it('assembles uploaded traces directly from normalized process chunks', async () => {
    const primaryProcess = createProcess('rank-1', 'block-1');
    const secondaryProcess = createProcess('rank-2', 'block-2');
    secondaryProcess.rankNum = 1;
    primaryProcess.spans[0].layoutTopY = 2;
    primaryProcess.spans[0].layoutHeight = 1.5;
    primaryProcess.spans[0].timings.secondary = {
      status: 'finished',
      startTimeMs: 2,
      endTimeMs: 11,
      durationMs: 9,
      durationMsAsString: '9ms',
    };
    secondaryProcess.spans[0].layoutTopY = 4;
    secondaryProcess.spans[0].layoutHeight = 2;
    secondaryProcess.spans[0].timings.primary = {
      status: 'finished',
      startTimeMs: 4,
      endTimeMs: 7,
      durationMs: 3,
      durationMsAsString: '3ms',
    };
    const crossProcessDependency: TraceCrossProcessDependency = {
      type: 'trace-cross-process-dependency',
      dependencyId: 'cross-1' as TraceDependencyId,
      endpointId: 'endpoint-1' as TraceCrossProcessEndpointId,
      startRankNum: 0,
      endRankNum: 1,
      startSpanId: 'block-1' as TraceSpanId,
      endSpanId: 'block-2' as TraceSpanId,
      waitMode: 'end-to-start',
      bidirectional: false,
      topology: 'point-to-point',
      waitTimeMs: 3,
      waiting: false,
      waitNotFinished: false,
      keywords: new Set(['PARENT']),
    };

    mockState.current = {
      tracevis: {
        errorMap: {},
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview: false,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'dark',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings: vi.fn(),
        timeRange: { startTimeMs: 2, endTimeMs: 11 },
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: {
          'trace-a': { traceId: 'trace-a' },
        },
        uploadedTraceMetadatas: [],
        loadTrace: vi.fn(async () => ({
          ranks: [primaryProcess, secondaryProcess],
          crossProcessDependencies: [crossProcessDependency],
          spanLayout: 'manual' as const,
        })),
        uploadedTraceSelectionMap: {
          'trace-a': true,
        },
        selectedSpanRefs: [],
        setSelectedSpanRefs: vi.fn(),
        defaultSelectionState: {
          selectedSpanRefs: [],
          expandedProcessIds: [],
        },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    };

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expect(renderedDeckTraceGraphProps.current.traceGraph).toBeInstanceOf(TraceGraph);
    expect(renderedDeckTraceGraphProps.current.controlWidgetPlacement).toBe('top-right');
    expect(renderedDeckTraceGraphProps.current.deckWidgetTheme).toBeDefined();
    expect(renderedDeckTraceGraphProps.current.visualizationTheme).toMatchObject({
      measurementLabelColor: [0, 0, 0, 255],
      measurementLabelBackgroundColor: [250, 204, 21, 255],
    });
    expect(renderedDeckTraceGraphProps.current.hideHelpWidgetTrigger).toBe(true);
    expect(renderedDeckTraceGraphProps.current.omniBoxAnchorElement).toBeInstanceOf(HTMLElement);
    expect(renderedDeckTraceGraphProps.current.widgets[0].props.id).toBe('tracevis-theme');
    expect(renderedDeckTraceGraphProps.current.settingsConfig).toMatchObject({
      label: 'Visualization settings',
      placement: 'top-right',
      visualizationSchema: { sections: [] },
      showStudioSettingsWidget: false,
    });
    expect(renderedDeckTraceGraphProps.current.settingsConfig.schema).toBeUndefined();
    expect(renderedDeckTraceGraphProps.current.widgets[1].props.id).toBe(
      'tracevis-studio-settings',
    );
    expect(renderedDeckTraceGraphProps.current.widgets[1].props.hideTrigger).toBe(true);
    expect(renderedDeckTraceGraphProps.current.widgets[2].props).toMatchObject({
      id: 'tracevis-main-color-legend',
      viewId: 'main',
      payload: {
        id: 'processes',
        title: 'Process',
      },
    });
    expect(renderedDeckTraceGraphProps.current.widgets[3].props.id).toBe(
      'tracevis-webmcp-viewport-observer',
    );
    expect(webMcpTestState.install).toHaveBeenCalledOnce();
    expect(webMcpTestState.getSnapshot?.()).toMatchObject({
      version: 1,
      ready: true,
      context: { visibleTimeWindow: webMcpTestState.visibleTimeWindow },
    });
    const openCodex = vi.spyOn(window, 'open').mockReturnValue(null);
    flushSync(() =>
      container?.querySelector<HTMLButtonElement>('[aria-label="Open in Codex"]')?.click(),
    );
    expect(webMcpTestState.buildLaunchUrl).toHaveBeenCalledWith({
      intent: 'investigate-trace',
      context: expect.any(Object),
    });
    expect(openCodex).toHaveBeenCalledWith('codex://new?prompt=Review+the+selected+trace', '_self');

    const traceGraph = renderedDeckTraceGraphProps.current.traceGraph as TraceGraph;
    expect(traceGraph.spanLayout).toBe('manual');
    expect(traceGraph.traceDataset.chunks.map((chunk) => chunk.chunkKey)).toEqual([
      'rank-1',
      'rank-2',
    ]);
    expect(traceGraph.stats).toMatchObject({
      processCount: 2,
      threadCount: 2,
      spanCount: 2,
      crossProcessDependencyCount: 1,
    });
    expect(container?.querySelector('[data-testid="trace-graph-stats"]')?.textContent).toContain(
      '2 processes',
    );
    expect(container?.querySelector('[data-testid="trace-graph-stats"]')?.textContent).toContain(
      '2 threads',
    );
    expect(container?.querySelector('[data-testid="trace-graph-stats"]')?.textContent).toContain(
      '2 spans',
    );
    expect(container?.querySelector('[data-testid="trace-graph-stats"]')?.textContent).toContain(
      '1 dependency',
    );
    const statsBar = container?.querySelector<HTMLElement>('[data-testid="trace-graph-stats"]');
    expect(statsBar?.className).toContain('shrink-0');
    expect(statsBar?.className).not.toContain('absolute');
    expect(container?.querySelector('[data-testid="heap-memory-info"]')).not.toBeNull();
    expect(renderedDeckTraceGraphProps.current.onTraceMemoryReportProviderChange).toBeTypeOf(
      'function',
    );
    expect(renderedDeckTraceGraphProps.current.onTraceFilterSummaryProviderChange).toBeTypeOf(
      'function',
    );
    expect(renderedDeckTraceGraphProps.current.onMoveProcess).toBeTypeOf('function');
    expect(
      container?.querySelector('[data-testid="tracevis-investigation-toolbar"]')?.className,
    ).toContain('dark');
    expect(
      container?.querySelector('[data-testid="trace-track-manager-section"]')?.className,
    ).toContain('dark');
    expect(
      container
        ?.querySelector('[data-testid="trace-track-manager-section"]')
        ?.getAttribute('data-theme'),
    ).toBe('dark');
    expect(
      container?.querySelector('[data-testid="trace-sql-panel-theme-scope"]')?.className,
    ).toContain('dark');
    expect(
      container
        ?.querySelector('[data-testid="trace-sql-panel-theme-scope"]')
        ?.getAttribute('data-theme'),
    ).toBe('dark');
    const executeCommand = vi.spyOn(commandManager, 'executeCommand').mockReturnValue(undefined);
    const measureButton = container?.querySelector<HTMLButtonElement>(
      '[aria-label="Measure time"]',
    );
    expect(measureButton?.disabled).toBe(false);
    expect(measureButton?.getAttribute('aria-pressed')).toBe('true');
    expect(measureButton?.textContent).toContain('9 ms');
    flushSync(() => measureButton?.click());
    expect(executeCommand).toHaveBeenCalledWith(TRACEVIS_TIME_MEASURE_COMMAND_ID);
    flushSync(() =>
      container?.querySelector<HTMLButtonElement>('[aria-label="Visualization settings"]')?.click(),
    );
    expect(executeCommand).toHaveBeenCalledWith('tracevis-studio-settings.toggle');
    flushSync(() => container?.querySelector<HTMLButtonElement>('[aria-label="Help"]')?.click());
    expect(executeCommand).toHaveBeenCalledWith(TRACEVIS_HELP_COMMAND_ID);
    flushSync(() =>
      container?.querySelector<HTMLButtonElement>('[aria-label="Reset view"]')?.click(),
    );
    expect(deckTraceGraphHandle.resetView).toHaveBeenCalledOnce();
    expect(container?.querySelector('.tracevis-demo-canvas')).not.toBeNull();
    flushSync(() => renderedDeckTraceGraphProps.current.onMoveProcess('rank-2', 'rank-1'));
    expect(
      [...(renderedDeckTraceGraphProps.current.traceGraph as TraceGraph).traceDataset.processes]
        .sort(
          (left, right) =>
            (left.processOrder ?? left.rankNum) - (right.processOrder ?? right.rankNum),
        )
        .map((process) => process.processId),
    ).toEqual(['rank-2', 'rank-1']);
    const dependencyButton = container?.querySelector<HTMLButtonElement>(
      '[aria-label="Dependency arrows"]',
    );
    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceViewState.renderSnapshot
        .foregroundScenes[0].dependencyRenderStats,
    ).toMatchObject({ inputDependencyCount: 1, renderedDependencyCount: 1 });
    expect(dependencyButton?.disabled).toBe(false);
    expect(dependencyButton?.textContent).toContain('Arrows');
    flushSync(() => dependencyButton?.click());
    expect(dependencyButton?.getAttribute('aria-expanded')).toBe('true');
    const dependencyControls = container?.querySelector(
      '[data-testid="trace-dependency-controls"]',
    );
    expect(dependencyControls).not.toBeNull();
    const advancedButton = Array.from(dependencyControls?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.trim() === 'Advanced',
    );
    expect(advancedButton?.getAttribute('aria-expanded')).toBe('false');
    flushSync(() => advancedButton?.click());
    expect(advancedButton?.getAttribute('aria-expanded')).toBe('true');
    expect(dependencyControls?.textContent).toContain('1 of 1 matching arrows rendered');
    const crossProcessSelect = dependencyControls?.querySelector<HTMLButtonElement>(
      '[role="combobox"][aria-label="Cross process"]',
    );
    expect(crossProcessSelect?.textContent).toContain('Shown');
    flushSync(() =>
      crossProcessSelect?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      ),
    );
    expect(crossProcessSelect?.getAttribute('aria-expanded')).toBe('true');
    const noCrossProcessArrows = Array.from(
      document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]'),
    ).find((option) => option.textContent?.trim() === 'None');
    expect(noCrossProcessArrows).toBeDefined();
    flushSync(() =>
      noCrossProcessArrows?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      ),
    );
    expect(mockState.current.tracevis.setVisSettings).toHaveBeenCalledWith({
      crossProcessDependencyMode: 'none',
    });
    const layoutButton = container?.querySelector<HTMLButtonElement>('[aria-label="Trace layout"]');
    expect(layoutButton?.disabled).toBe(false);
    expect(layoutButton?.textContent).toContain('Layout');
    flushSync(() => layoutButton?.click());
    expect(layoutButton?.getAttribute('aria-expanded')).toBe('true');
    expect(container?.querySelector('[data-testid="trace-dependency-controls"]')).toBeNull();
    expect(container?.querySelector('[data-testid="trace-layout-controls"]')).not.toBeNull();
    const spanSpacingSelect = container?.querySelector<HTMLSelectElement>(
      'select[aria-label="Span spacing"]',
    );
    if (spanSpacingSelect) {
      spanSpacingSelect.value = 'flamegraph';
      flushSync(() => spanSpacingSelect.dispatchEvent(new Event('change', { bubbles: true })));
    }
    expect(mockState.current.tracevis.setVisSettings).toHaveBeenCalledWith({
      layoutDensity: 'flamegraph',
    });
    flushSync(() => container?.querySelector<HTMLButtonElement>('[aria-label="Filters"]')?.click());
    expect(container?.querySelector('[data-testid="trace-dependency-controls"]')).toBeNull();
    expect(container?.querySelector('[data-testid="trace-layout-controls"]')).toBeNull();
    expect(container?.querySelector('#tracevis-filter-panel')).not.toBeNull();
    expect(container?.querySelector('[data-testid="trace-span-tree-panel"]')).toBeNull();
    const preSearchTraceGraph = renderedDeckTraceGraphProps.current.engine.getSnapshot()
      .traceGraph as TraceGraph;
    const searchFilterInput = container?.querySelector<HTMLInputElement>(
      'input[aria-label="Search filter query"]',
    );
    const inputValueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    inputValueSetter?.call(searchFilterInput, 'block-1');
    flushSync(() => searchFilterInput?.dispatchEvent(new Event('input', { bubbles: true })));
    flushSync(() =>
      container
        ?.querySelector<HTMLButtonElement>('#tracevis-filter-panel button[type="submit"]')
        ?.click(),
    );
    const searchFilteredTraceGraph = renderedDeckTraceGraphProps.current.engine.getSnapshot()
      .traceGraph as TraceGraph;
    expect(searchFilteredTraceGraph.traceViewSnapshot.scopedSpanSearchFilters).toEqual([
      { query: 'block-1', searchScope: 'name' },
    ]);
    expect(searchFilteredTraceGraph.traceViewSnapshot.spanSearchInclusionActive).toBe(true);
    expect(searchFilteredTraceGraph.traceDataset).toBe(preSearchTraceGraph.traceDataset);
    flushSync(() =>
      container?.querySelector<HTMLButtonElement>('#tracevis-filter-panel button')?.click(),
    );
    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceGraph.traceViewSnapshot
        .scopedSpanSearchFilters,
    ).toEqual([]);
    flushSync(() =>
      container?.querySelector<HTMLButtonElement>('[aria-label="Span Tree"]')?.click(),
    );
    expect(container?.querySelector('[data-testid="trace-span-tree-panel"]')).not.toBeNull();
    flushSync(() =>
      container?.querySelector<HTMLButtonElement>('[aria-label="Span Tree"]')?.click(),
    );
    expect(container?.querySelector('[data-testid="trace-span-tree-panel"]')).toBeNull();
    expect(traceGraph.minTimeMs).toBe(2);
    expect(traceGraph.maxTimeMs).toBe(11);
    expect(traceGraph.crossProcessDependencyTable.numRows).toBe(1);
    const selectedSpanRef = traceGraph.getSpanRefById('block-1' as TraceSpanId);
    if (selectedSpanRef == null) {
      throw new Error('Expected uploaded trace span ref');
    }
    const secondarySpanRef = traceGraph.getSpanRefById('block-2' as TraceSpanId);
    if (secondarySpanRef == null) {
      throw new Error('Expected secondary uploaded trace span ref');
    }
    expect(traceGraph.getChunkByRef(selectedSpanRef)?.chunkKey).toBe('rank-1');
    expect(traceGraph.getChunkByRef(secondarySpanRef)?.chunkKey).toBe('rank-2');
    expect(traceGraph.getProcessRefBySpanRef(selectedSpanRef)).not.toBe(
      traceGraph.getProcessRefBySpanRef(secondarySpanRef),
    );
    expect(traceGraph.getSpanGeometrySource(selectedSpanRef)).toMatchObject({
      layoutTopY: 2,
      layoutHeight: 1.5,
    });
    expect(traceGraph.crossProcessDependencyTable.getChild('startSpanRef')?.get(0)).toBe(
      selectedSpanRef,
    );
    expect(traceGraph.crossProcessDependencyTable.getChild('endSpanRef')?.get(0)).toBe(
      secondarySpanRef,
    );
    renderedDeckTraceGraphProps.current.engine.dispatch({
      type: 'selectSpan',
      spanRef: selectedSpanRef,
    });
    const selectedSnapshot = renderedDeckTraceGraphProps.current.engine.getSnapshot();
    expect(selectedSnapshot).toMatchObject({
      selectedSpanRefs: [selectedSpanRef],
      extendedSelectionSpanRefs: [],
    });
    expect([...selectedSnapshot.selectedCrossProcessDependencyRefs]).toHaveLength(1);
    mockState.current.tracevis.selectedSpanRefs = [selectedSpanRef];
    flushSync(() => root?.render(<MainView />));

    const inspector = document.querySelector<HTMLElement>('[data-testid="span-inspector-popup"]');
    expect(inspector?.dataset.presentation).toBe('overlay');
    expect(
      inspector?.querySelector('[data-testid="trace-dependency-traversal-panel"]'),
    ).not.toBeNull();
    expect(inspector?.querySelector('[data-testid="trace-critical-path-panel"]')).not.toBeNull();
    expect(
      inspector?.querySelector('[data-testid="trace-dependency-summary-panel"]'),
    ).not.toBeNull();
    const criticalPathButton = inspector?.querySelector<HTMLButtonElement>(
      '[data-testid="trace-critical-path-panel"] button',
    );
    expect(criticalPathButton?.disabled).toBe(false);
    flushSync(() => criticalPathButton?.click());
    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceViewState.renderSnapshot
        .pathData.pathBlockSources,
    ).not.toHaveLength(0);
    flushSync(() =>
      inspector
        ?.querySelector<HTMLButtonElement>('[data-testid="trace-critical-path-panel"] button')
        ?.click(),
    );
    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceViewState.renderSnapshot
        .pathData.pathBlockSources,
    ).toHaveLength(0);
    expect(container?.querySelector('[data-testid="span-focus-hint"]')).not.toBeNull();
    const inspectorFocusButton = inspector?.querySelector<HTMLButtonElement>(
      '[aria-label="Focus on selected span"]',
    );
    flushSync(() => inspectorFocusButton?.click());
    expect(renderedDeckTraceGraphProps.current.engine.getSnapshot().focusedSpanRef).toBe(
      selectedSpanRef,
    );
    expect(container?.querySelector('[data-testid="focused-span-indicator"]')).not.toBeNull();
    flushSync(() =>
      inspector
        ?.querySelector<HTMLButtonElement>('[aria-label="Open selected span in Span Tree"]')
        ?.click(),
    );
    expect(container?.querySelector('[data-testid="trace-span-tree-panel"]')).not.toBeNull();
    flushSync(() =>
      container
        ?.querySelector<HTMLButtonElement>('[data-testid="trace-span-tree-panel"] button')
        ?.click(),
    );

    renderedDeckTraceGraphProps.current.engine.dispatch({
      type: 'selectSpan',
      spanRef: secondarySpanRef,
    });
    mockState.current.tracevis.selectedSpanRefs = [secondarySpanRef];
    flushSync(() => root?.render(<MainView />));
    expect(renderedDeckTraceGraphProps.current.engine.getSnapshot().focusedSpanRef).toBe(
      selectedSpanRef,
    );
    expect(
      container?.querySelector('[data-testid="focused-span-indicator"]')?.textContent,
    ).toContain('block-1');

    flushSync(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(renderedDeckTraceGraphProps.current.engine.getSnapshot().focusedSpanRef).toBeNull();

    flushSync(() => {
      document.querySelector<HTMLButtonElement>('[aria-label="Move inspector to right"]')?.click();
    });

    expect(
      document.querySelector<HTMLElement>('[data-testid="span-inspector-popup"]')?.dataset
        .presentation,
    ).toBe('sidebar');
    expect(window.localStorage.getItem('trace-span-inspector:presentation')).toBe('sidebar');

    mockState.current.tracevis.uploadedTraceSelectionMap = {};
    mockState.current.tracevis.selectedSpanRefs = [];
    flushSync(() => root?.render(<MainView />));
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expect(webMcpTestState.getSnapshot?.()).toEqual({
      version: 1,
      ready: false,
      context: null,
    });
    expect(webMcpTestState.install).toHaveBeenCalledOnce();
  });

  it('renders three successful small multiples when the first of four selected traces fails', async () => {
    const traceIds = ['trace-a', 'trace-b', 'trace-c', 'trace-d'];
    const loadTrace = vi.fn(async ({ traceId }: { traceId: string }) =>
      traceId === 'trace-a'
        ? null
        : {
            ranks: [createProcess(`rank-${traceId}`, `span-${traceId}`)],
            crossProcessDependencies: [],
          },
    );
    mockState.current = {
      tracevis: {
        errorMap: {},
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview: false,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'dark',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings: vi.fn(),
        timeRange: null,
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: Object.fromEntries(traceIds.map((traceId) => [traceId, {}])),
        uploadedTraceMetadatas: traceIds.map((traceId) => ({
          traceId,
          runId: null,
          type: 'chrome_trace',
          name: traceId.toUpperCase(),
        })),
        loadTrace,
        exampleTraceSelectionMap: {},
        setExampleTraceSelectionMap: vi.fn(),
        uploadedTraceSelectionMap: Object.fromEntries(traceIds.map((traceId) => [traceId, true])),
        selectedSpanRefs: [],
        setSelectedSpanRefs: vi.fn(),
        defaultSelectionState: { selectedSpanRefs: [], expandedProcessIds: [] },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    };

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expect(loadTrace.mock.calls.map(([request]) => request.traceId)).toEqual(traceIds);
    expect(
      renderedTraceSmallMultiplesProps.current.items.map(({ id }: { id: string }) => id),
    ).toEqual(traceIds.slice(1));
    expect(
      renderedTraceSmallMultiplesProps.current.items.map(
        ({
          engine,
        }: {
          engine: {
            getSnapshot: () => {
              colorScheme: { id: string };
              settings: {
                layoutDensity: string;
                showOverview: boolean;
                traceColorSchemeId: string;
              };
            };
          };
        }) => {
          const snapshot = engine.getSnapshot();
          return {
            colorSchemeId: snapshot.colorScheme.id,
            layoutDensity: snapshot.settings.layoutDensity,
            showOverview: snapshot.settings.showOverview,
            traceColorSchemeId: snapshot.settings.traceColorSchemeId,
          };
        },
      ),
    ).toEqual(
      Array.from({ length: 3 }, () => ({
        colorSchemeId: 'processes',
        layoutDensity: 'comfortable',
        showOverview: false,
        traceColorSchemeId: 'processes',
      })),
    );
    expect(container?.querySelector('[data-testid="trace-small-multiples-viewer"]')).not.toBeNull();
    expect(container?.querySelector('[data-testid="tracevis-investigation-toolbar"]')).toBeNull();
    const smallMultiplesViewer = container?.querySelector(
      '[data-testid="trace-small-multiples-viewer"]',
    );
    const catalogSidebar = container?.querySelector('[data-testid="trace-catalog-sidebar"]');
    expect(container?.querySelectorAll('[data-testid="trace-catalog-sidebar"]')).toHaveLength(1);
    expect(catalogSidebar?.textContent).toContain('Examples');
    expect(smallMultiplesViewer?.contains(catalogSidebar ?? null)).toBe(false);
    expect(
      catalogSidebar?.querySelector('[data-testid="trace-track-manager-slot"]'),
    ).not.toBeNull();
    expect(
      renderedTraceSmallMultiplesProps.current.primaryReactConfig.widgets.some(
        (widget: { props: { id?: string } }) => widget.props.id === 'tracevis-trace-catalog',
      ),
    ).toBe(false);
    expect(container?.querySelector('[data-testid="tracevis-header-actions"]')).not.toBeNull();
    expect(container?.querySelector('[aria-label="Export investigation bundle"]')).not.toBeNull();
    expect(container?.querySelector('[aria-label="Import investigation bundle"]')).not.toBeNull();
    expect(webMcpTestState.getSnapshot?.()).toMatchObject({ version: 1, ready: true });
    await expect(
      webMcpTestState.facade.commands.execute('tracevis.trace.fitTimeWindow', {
        startTimeMs: 0.25,
        endTimeMs: 0.75,
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(webMcpTestState.smallMultiplesFitTimeWindow).toHaveBeenCalledWith(0.25, 0.75);
    await expect(
      webMcpTestState.facade.commands.execute('tracevis.trace.getComparisonSummary', {
        maxGroups: 4,
      }),
    ).resolves.toMatchObject({ ok: true });

    const initialEngines = renderedTraceSmallMultiplesProps.current.items.map(
      ({ engine }: { engine: unknown }) => engine,
    );
    mockState.current.tracevis.visSettings = {
      ...mockState.current.tracevis.visSettings,
      layoutDensity: 'compact',
      showOverview: true,
    };
    flushSync(() => root?.render(<MainView />));

    expect(
      renderedTraceSmallMultiplesProps.current.items.map(
        ({ engine }: { engine: unknown }) => engine,
      ),
    ).toEqual(initialEngines);
    expect(
      renderedTraceSmallMultiplesProps.current.items.map(
        ({ engine }: { engine: { getSnapshot: () => { settings: Record<string, unknown> } } }) => {
          const { settings } = engine.getSnapshot();
          return {
            layoutDensity: settings.layoutDensity,
            showOverview: settings.showOverview,
          };
        },
      ),
    ).toEqual(Array.from({ length: 3 }, () => ({ layoutDensity: 'compact', showOverview: true })));
  });

  it('restores an imported multi-trace viewport through the mounted primary controller', async () => {
    const examples = TRACEVIS_EXAMPLE_TRACES.slice(0, 3);
    const setExampleTraceSelectionMap = vi.fn((selectionMap: Record<string, boolean>) => {
      mockState.current.tracevis.exampleTraceSelectionMap = selectionMap;
    });
    mockState.current = {
      tracevis: {
        errorMap: {},
        setError: vi.fn(),
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview: false,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'dark',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings: vi.fn(),
        timeRange: null,
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: {},
        uploadedTraceMetadatas: [],
        loadTrace: vi.fn(async ({ traceId }: { traceId: string }) => ({
          ranks: [createProcess(`rank-${traceId}`, `span-${traceId}`)],
          crossProcessDependencies: [],
        })),
        exampleTraceSelectionMap: Object.fromEntries(
          examples.map(({ traceId }) => [traceId, true]),
        ),
        setExampleTraceSelectionMap,
        uploadedTraceSelectionMap: {},
        setUploadedTraceSelectionMap: vi.fn(),
        selectedSpanRefs: [],
        setSelectedSpanRefs: vi.fn(),
        defaultSelectionState: { selectedSpanRefs: [], expandedProcessIds: [] },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    };

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    const serializedBundle = JSON.stringify({
      version: 1,
      name: 'Three-trace viewport',
      traces: examples.map((example, index) => ({
        slotId: `trace-${index + 1}`,
        label: example.name,
        source: { namespace: 'tracevis.example', key: example.traceId },
      })),
      bookmark: {
        version: 1,
        selectedSpans: [],
        focusedSpanIndex: null,
        visibleTimeWindow: { startTimeMs: 12, endTimeMs: 34 },
        trackOrder: [],
        hiddenTrackIds: [],
        searchFilters: [
          {
            query: 'span-',
            searchScope: 'name',
            mode: 'include',
            enabled: true,
          },
        ],
        isolatedSearchFilterIndex: null,
        settings: { theme: null, inspectorPresentation: null, minDurationMs: null },
      },
      comparison: null,
    });
    const bundleFile = new File([serializedBundle], 'workspace.tracevis.json', {
      type: 'application/json',
    });
    Object.defineProperty(bundleFile, 'text', {
      configurable: true,
      value: async () => serializedBundle,
    });
    const bundleInput = container?.querySelector<HTMLInputElement>(
      '[aria-label="Choose investigation bundle"]',
    );
    expect(bundleInput).not.toBeNull();
    Object.defineProperty(bundleInput, 'files', { configurable: true, value: [bundleFile] });
    flushSync(() => bundleInput!.dispatchEvent(new Event('change', { bubbles: true })));
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    await new Promise((resolve) => setTimeout(resolve, 160));

    expect(setExampleTraceSelectionMap).toHaveBeenCalledWith(
      Object.fromEntries(examples.map(({ traceId }) => [traceId, true])),
    );
    expect(webMcpTestState.smallMultiplesFitTimeWindow).toHaveBeenCalledWith(12, 34);
    expect(deckTraceGraphHandle.fitTimeWindow).not.toHaveBeenCalledWith(12, 34);
    expect(
      renderedTraceSmallMultiplesProps.current.items.map(
        ({ engine }: { engine: { getSnapshot: () => { traceGraph: TraceGraph } } }) =>
          engine.getSnapshot().traceGraph.traceViewSnapshot.scopedSpanSearchFilters,
      ),
    ).toEqual(Array.from({ length: 3 }, () => [{ query: 'span-', searchScope: 'name' }]));

    let resolveEarlierImport: (value: string) => void = () => undefined;
    let resolveLaterImport: (value: string) => void = () => undefined;
    const earlierImportText = new Promise<string>((resolve) => {
      resolveEarlierImport = resolve;
    });
    const laterImportText = new Promise<string>((resolve) => {
      resolveLaterImport = resolve;
    });
    /** Creates one valid single-trace import payload for the generation race regression. */
    const createSingleTraceBundle = (index: number) =>
      JSON.stringify({
        ...JSON.parse(serializedBundle),
        name: `Single trace ${index}`,
        traces: [
          {
            slotId: 'trace-1',
            label: examples[index]!.name,
            source: { namespace: 'tracevis.example', key: examples[index]!.traceId },
          },
        ],
        bookmark: {
          ...JSON.parse(serializedBundle).bookmark,
          visibleTimeWindow: null,
          searchFilters: [],
        },
      });
    const earlierFile = new File([], 'earlier.tracevis.json');
    Object.defineProperty(earlierFile, 'text', {
      configurable: true,
      value: () => earlierImportText,
    });
    const laterFile = new File([], 'later.tracevis.json');
    Object.defineProperty(laterFile, 'text', {
      configurable: true,
      value: () => laterImportText,
    });

    Object.defineProperty(bundleInput, 'files', { configurable: true, value: [earlierFile] });
    flushSync(() => bundleInput!.dispatchEvent(new Event('change', { bubbles: true })));
    Object.defineProperty(bundleInput, 'files', { configurable: true, value: [laterFile] });
    flushSync(() => bundleInput!.dispatchEvent(new Event('change', { bubbles: true })));
    resolveLaterImport(createSingleTraceBundle(1));
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    const selectionCallCount = setExampleTraceSelectionMap.mock.calls.length;
    expect(setExampleTraceSelectionMap).toHaveBeenLastCalledWith({
      [examples[1]!.traceId]: true,
    });

    resolveEarlierImport(createSingleTraceBundle(0));
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    expect(setExampleTraceSelectionMap).toHaveBeenCalledTimes(selectionCallCount);
    expect(setExampleTraceSelectionMap).toHaveBeenLastCalledWith({
      [examples[1]!.traceId]: true,
    });
  });

  it('composes the public comparison controller for alignment and linked selection', async () => {
    const primaryProcess = createProcess('rank-primary', 'shared');
    const comparisonProcess = createProcess('rank-comparison', 'shared');
    primaryProcess.spans[0].timings.primary = {
      status: 'finished',
      startTimeMs: 100,
      endTimeMs: 200,
      durationMs: 100,
      durationMsAsString: '100ms',
    };
    comparisonProcess.spans[0].timings.primary = {
      status: 'finished',
      startTimeMs: 1_000,
      endTimeMs: 1_200,
      durationMs: 200,
      durationMsAsString: '200ms',
    };
    const setVisSettings = vi.fn();
    mockState.current = {
      tracevis: {
        errorMap: {},
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview: false,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'dark',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings,
        timeRange: null,
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: {
          'trace-primary': { traceId: 'trace-primary' },
          'trace-comparison': { traceId: 'trace-comparison' },
        },
        uploadedTraceMetadatas: [
          { traceId: 'trace-primary', name: 'Baseline' },
          { traceId: 'trace-comparison', name: 'Candidate' },
        ],
        loadTrace: vi.fn(async ({ traceId }: { traceId: string }) => ({
          ranks: [traceId === 'trace-primary' ? primaryProcess : comparisonProcess],
          crossProcessDependencies: [],
        })),
        exampleTraceSelectionMap: {},
        uploadedTraceSelectionMap: {
          'trace-primary': true,
          'trace-comparison': true,
        },
        selectedSpanRefs: [],
        setSelectedSpanRefs: vi.fn(),
        defaultSelectionState: {
          selectedSpanRefs: [],
          expandedProcessIds: [],
        },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    };

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expect(renderedDeckTraceGraphProps.current.secondaryTraceGraph).toBeInstanceOf(TraceGraph);
    await expect(
      webMcpTestState.facade.commands.execute('tracevis.trace.getComparisonSummary', {
        maxGroups: 4,
      }),
    ).resolves.toMatchObject({
      ok: true,
      comparison: { analysis: { adapterId: 'exact-span-name' } },
    });
    const comparisonStatus = container?.querySelector<HTMLElement>(
      '[data-testid="trace-comparison-status"]',
    );
    expect(container?.querySelector('[data-testid="trace-graph-stats"]')?.classList).toContain(
      'overflow-x-auto',
    );
    expect(comparisonStatus?.classList).toContain('flex-nowrap');
    expect(comparisonStatus?.classList).not.toContain('flex-wrap');
    expect(comparisonStatus?.textContent).toContain('manual · 1×');
    expect(comparisonStatus?.textContent).toContain('Link selections');
    expect((renderedDeckTraceGraphProps.current.traceGraph as TraceGraph).maxTimeMs).toBe(200);
    expect((renderedDeckTraceGraphProps.current.secondaryTraceGraph as TraceGraph).maxTimeMs).toBe(
      1_200,
    );
    flushSync(() =>
      [...(comparisonStatus?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((button) => button.textContent === 'Analyze names')
        ?.click(),
    );
    expect(
      comparisonStatus?.querySelector('[data-testid="trace-comparison-analysis"]')?.textContent,
    ).toContain('Δ 0 spans · +100 ms');
    setVisSettings.mockClear();

    flushSync(() =>
      [...(container?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((button) => button.textContent === 'Match bounds')
        ?.click(),
    );
    expect(setVisSettings).toHaveBeenCalledWith({ traceOffsetMs: 0, traceScale: 0.5 });
    expect(comparisonStatus?.textContent).toContain('bounds · 0.500×');

    flushSync(() =>
      [...(container?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((button) => button.textContent === 'View peer')
        ?.click(),
    );
    expect(deckTraceGraphHandle.fitTimeWindow).toHaveBeenCalledWith(100, 200);

    const primaryTraceGraph = renderedDeckTraceGraphProps.current.traceGraph as TraceGraph;
    const selectedSpanRef = primaryTraceGraph.getSpanRefById('shared' as TraceSpanId);
    if (selectedSpanRef == null) {
      throw new Error('Expected primary comparison-test span');
    }
    mockState.current.tracevis.selectedSpanRefs = [selectedSpanRef];
    flushSync(() => root?.render(<MainView />));
    await waitForQueuedEffects();
    expect(comparisonStatus?.textContent).toContain('Exact span ID');

    const linkButton = comparisonStatus?.querySelector<HTMLButtonElement>(
      '[aria-label="Link same span IDs"]',
    );
    expect(linkButton?.getAttribute('aria-pressed')).toBe('true');
    flushSync(() => linkButton?.click());
    expect(comparisonStatus?.textContent).toContain('Linking off');
    flushSync(() => linkButton?.click());
    expect(comparisonStatus?.textContent).toContain('Exact span ID');

    flushSync(() =>
      [...(comparisonStatus?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((button) => button.textContent === 'Match name')
        ?.click(),
    );
    await waitForQueuedEffects();
    expect(comparisonStatus?.textContent).toContain('Matched key');
    expect(
      renderedTraceSpanCardProps.current?.customTabs.map((tab: TraceSpanCardCustomTab) => tab.id),
    ).toEqual([
      'comparison',
      'tracevis-demo-guide:midpoint-inspector',
      'inspector-investigation',
      'inspector-traversal',
    ]);
    expect(renderedTraceSpanCardProps.current.traceStyle.colorScheme).toBe(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().colorScheme,
    );
    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceViewState.renderSnapshot
        .foregroundScenes,
    ).toEqual([
      expect.objectContaining({ comparisonOverlay: expect.objectContaining({}) }),
      expect.objectContaining({ comparisonOverlay: expect.objectContaining({}) }),
    ]);
    flushSync(() => linkButton?.click());
    expect(comparisonStatus?.textContent).toContain('Matched key');
  });

  it('mounts a track manager inside the trace catalog to reorder and filter immutable process owners', async () => {
    const primaryProcess = createProcess('rank-1', 'block-1');
    const secondaryProcess = createProcess('rank-2', 'block-2');
    secondaryProcess.rankNum = 1;

    mockState.current = {
      tracevis: {
        errorMap: {},
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview: false,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'light',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings: vi.fn(),
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: {
          'trace-a': { traceId: 'trace-a' },
        },
        uploadedTraceMetadatas: [],
        loadTrace: vi.fn(async () => ({
          ranks: [primaryProcess, secondaryProcess],
          crossProcessDependencies: [],
        })),
        exampleTraceSelectionMap: {},
        uploadedTraceSelectionMap: {
          'trace-a': true,
        },
        selectedSpanRefs: [],
        setSelectedSpanRefs: vi.fn(),
        defaultSelectionState: {
          selectedSpanRefs: [],
          expandedProcessIds: [],
        },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    };

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    const catalogSidebar = container?.querySelector<HTMLElement>(
      '[data-testid="trace-catalog-sidebar"]',
    );
    const managerSlot = catalogSidebar?.querySelector<HTMLElement>(
      '[data-testid="trace-track-manager-slot"]',
    );
    const manager = managerSlot?.querySelector<HTMLElement>('[data-testid="trace-track-manager"]');
    expect(catalogSidebar).not.toBeNull();
    expect(managerSlot).not.toBeNull();
    expect(manager).not.toBeNull();
    expect(container?.querySelectorAll('[data-testid="trace-catalog-sidebar"]')).toHaveLength(1);
    expect(container?.querySelector('aside[aria-label="Trace track manager"]')).toBeNull();
    expect(container?.querySelector('[data-testid="trace-track-manager-sidebar"]')).toBeNull();
    expect(renderedTraceTrackManagerProps.current.title).toBe('Processes');
    expect(renderedTraceTrackManagerProps.current.trackState.arrangement.trackOrder).toEqual([
      'rank-1',
      'rank-2',
    ]);
    const extensionSlot = catalogSidebar?.querySelector<HTMLElement>(
      '[data-testid="trace-extension-manager-slot"]',
    );
    expect(extensionSlot).not.toBeNull();
    expect(renderedExtensionTrackManagerProps.current.title).toBe('Extensions');
    expect(renderedDeckTraceGraphProps.current.extensionRegistry.overlayLayers).toEqual([]);
    const defaultGuideSelect = extensionSlot?.querySelector<HTMLSelectElement>(
      'select[aria-label="Guide arrangement"]',
    );
    expect(defaultGuideSelect?.value).toBe('boundaries-only');
    if (defaultGuideSelect) {
      defaultGuideSelect.value = 'all-guides';
      flushSync(() => defaultGuideSelect.dispatchEvent(new Event('change', { bubbles: true })));
    }

    expect(renderedExtensionTrackManagerProps.current.trackState.visibleTrackIds).toEqual([
      'tracevis-demo-guide:guide-group',
      'tracevis-demo-guide:midpoint-track',
      'tracevis-demo-guide:boundary-track',
    ]);
    expect(renderedDeckTraceGraphProps.current.extensionRegistry.underlayLayers[0]?.id).toBe(
      'tracevis-demo-guide:boundary-lines',
    );
    expect(renderedDeckTraceGraphProps.current.extensionRegistry.overlayLayers[0]?.id).toBe(
      'tracevis-demo-guide:midpoint-line',
    );
    const extensionManager = extensionSlot?.querySelector<HTMLElement>(
      'section[aria-label="Extensions"]',
    );
    flushSync(() => {
      extensionManager
        ?.querySelector<HTMLButtonElement>('[aria-label="Hide Trace midpoint guide"]')
        ?.click();
    });
    expect(renderedExtensionTrackManagerProps.current.trackState.visibleTrackIds).toEqual([
      'tracevis-demo-guide:guide-group',
      'tracevis-demo-guide:boundary-track',
    ]);
    expect(renderedDeckTraceGraphProps.current.extensionRegistry.overlayLayers).toEqual([]);
    flushSync(() => {
      extensionManager
        ?.querySelector<HTMLButtonElement>('[aria-label="Show Trace midpoint guide"]')
        ?.click();
    });
    expect(renderedExtensionTrackManagerProps.current.trackState.visibleTrackIds).toEqual([
      'tracevis-demo-guide:guide-group',
      'tracevis-demo-guide:midpoint-track',
      'tracevis-demo-guide:boundary-track',
    ]);

    const arrangementSelect = extensionSlot?.querySelector<HTMLSelectElement>(
      'select[aria-label="Guide arrangement"]',
    );
    if (arrangementSelect) {
      arrangementSelect.value = 'midpoint-only';
      flushSync(() => arrangementSelect.dispatchEvent(new Event('change', { bubbles: true })));
    }
    expect(
      renderedExtensionTrackManagerProps.current.trackState.arrangement.hiddenTrackIds,
    ).toEqual(['tracevis-demo-guide:boundary-track']);
    expect(renderedDeckTraceGraphProps.current.extensionRegistry.underlayLayers).toEqual([]);

    if (arrangementSelect) {
      arrangementSelect.value = 'collapsed-guides';
      flushSync(() => arrangementSelect.dispatchEvent(new Event('change', { bubbles: true })));
    }
    expect(renderedExtensionTrackManagerProps.current.trackState.visibleTrackIds).toEqual([
      'tracevis-demo-guide:guide-group',
    ]);
    expect(renderedDeckTraceGraphProps.current.extensionRegistry.underlayLayers).toEqual([]);
    expect(renderedDeckTraceGraphProps.current.extensionRegistry.overlayLayers).toEqual([]);
    flushSync(() => {
      extensionManager
        ?.querySelector<HTMLButtonElement>('[aria-label="Expand Reference guides"]')
        ?.click();
    });
    expect(
      renderedExtensionTrackManagerProps.current.trackState.arrangement.collapsedTrackIds,
    ).toEqual([]);

    flushSync(() => {
      [...(extensionSlot?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((button) => button.textContent === 'Copy arrangement JSON')
        ?.click();
    });
    await waitForQueuedEffects();
    expect(JSON.parse(String(clipboardWriteText.mock.calls.at(-1)?.[0]))).toMatchObject({
      version: 1,
      id: 'custom-guide-arrangement',
      arrangement: { collapsedTrackIds: [] },
    });

    const initialTraceGraph = renderedDeckTraceGraphProps.current.engine.getSnapshot()
      .traceGraph as TraceGraph;
    const initialOwnerRefs = initialTraceGraph.traceDataset.ownerRefSnapshot;
    const initialChunks = initialTraceGraph.traceDataset.chunks;
    const firstSpanRef = initialTraceGraph.getSpanRefById('block-1' as TraceSpanId);
    const secondSpanRef = initialTraceGraph.getSpanRefById('block-2' as TraceSpanId);

    flushSync(() => {
      manager
        ?.querySelector<HTMLButtonElement>(
          '[aria-label="Reorder rank-2; use the up and down arrow keys"]',
        )
        ?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }));
    });

    const reorderedTraceGraph = renderedDeckTraceGraphProps.current.engine.getSnapshot()
      .traceGraph as TraceGraph;
    expect(renderedTraceTrackManagerProps.current.trackState.arrangement.trackOrder).toEqual([
      'rank-2',
      'rank-1',
    ]);
    expect(
      reorderedTraceGraph.processes.map(({ processId, processOrder }) => ({
        processId,
        processOrder,
      })),
    ).toEqual([
      { processId: 'rank-1', processOrder: 1 },
      { processId: 'rank-2', processOrder: 0 },
    ]);
    expect(reorderedTraceGraph.traceDataset.ownerRefSnapshot).toBe(initialOwnerRefs);
    expect(reorderedTraceGraph.traceDataset.chunks).toBe(initialChunks);
    expect(reorderedTraceGraph.getSpanRefById('block-1' as TraceSpanId)).toBe(firstSpanRef);
    expect(reorderedTraceGraph.getSpanRefById('block-2' as TraceSpanId)).toBe(secondSpanRef);
    expect(
      renderedDeckTraceGraphProps.current.engine
        .getActiveLayouts()[0]
        ?.renderRows.map((row: { processId: string }) => row.processId),
    ).toEqual(['rank-2', 'rank-1']);

    flushSync(() => {
      manager?.querySelector<HTMLButtonElement>('[aria-label="Hide rank-1"]')?.click();
    });

    const filteredTraceGraph = renderedDeckTraceGraphProps.current.engine.getSnapshot()
      .traceGraph as TraceGraph;
    expect(filteredTraceGraph.traceViewSnapshot.hiddenProcessIds).toEqual(['rank-1']);
    expect(renderedDeckTraceGraphProps.current.processVisibility.processes).toHaveLength(2);
    expect(renderedDeckTraceGraphProps.current.processVisibility.hiddenProcessIds).toEqual([
      'rank-1',
    ]);
    const showProcess = renderedDeckTraceGraphProps.current.processVisibility.onShowProcess;
    flushSync(() => {
      showProcess('rank-1');
      showProcess('rank-1');
    });
    expect(renderedTraceTrackManagerProps.current.trackState.visibleTrackIds).toHaveLength(2);
    const hideProcess = renderedDeckTraceGraphProps.current.onHideProcess;
    flushSync(() => {
      hideProcess('rank-1');
      hideProcess('rank-1');
      hideProcess('unknown-process');
    });
    expect(renderedDeckTraceGraphProps.current.processVisibility.hiddenProcessIds).toEqual([
      'rank-1',
    ]);
    expect(renderedDeckTraceGraphProps.current.engine.getSnapshot().traceGraph.traceDataset).toBe(
      reorderedTraceGraph.traceDataset,
    );

    expect(renderedTraceTrackManagerProps.current.trackState.rows).toHaveLength(2);
    expect(renderedTraceTrackManagerProps.current.trackState.visibleTrackIds).toEqual(['rank-2']);
    expect(
      renderedDeckTraceGraphProps.current.engine
        .getActiveLayouts()[0]
        ?.renderRows.map((row: { processId: string }) => row.processId),
    ).toEqual(['rank-2']);
    expect(filteredTraceGraph.traceDataset).toBe(reorderedTraceGraph.traceDataset);
    expect(filteredTraceGraph.getSpanRefById('block-1' as TraceSpanId)).toBe(firstSpanRef);
    await waitForQueuedEffects();
    const sharedUrlState = parseTracevisDemoUrlState(window.location.search);
    expect(sharedUrlState.trackOrder).toEqual([]);
    expect(sharedUrlState.hiddenTrackIds).toEqual([]);
    expect(sharedUrlState.bookmark).toBeNull();
    expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();

    flushSync(() => {
      manager?.querySelector<HTMLButtonElement>('[aria-label="Show rank-1"]')?.click();
    });
    await waitForQueuedEffects();

    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceGraph.traceViewSnapshot
        .hiddenProcessIds,
    ).toEqual([]);
    expect(new URLSearchParams(window.location.search).getAll('hiddenTrack')).toEqual([]);
    expect(renderedTraceTrackManagerProps.current.trackState.visibleTrackIds).toEqual([
      'rank-2',
      'rank-1',
    ]);

    flushSync(() => {
      manager?.querySelector<HTMLButtonElement>('[aria-label="Hide all tracks"]')?.click();
    });

    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceGraph.traceViewSnapshot
        .hiddenProcessIds,
    ).toEqual(expect.arrayContaining(['rank-1', 'rank-2']));
    expect(renderedTraceTrackManagerProps.current.trackState.visibleTrackIds).toEqual([]);

    flushSync(() => {
      manager?.querySelector<HTMLButtonElement>('[aria-label="Show all tracks"]')?.click();
    });

    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceGraph.traceViewSnapshot
        .hiddenProcessIds,
    ).toEqual([]);
    expect(renderedTraceTrackManagerProps.current.trackState.visibleTrackIds).toEqual([
      'rank-2',
      'rank-1',
    ]);
  });

  it('keeps uploaded inspection and bundle state local while removing stale URL bookmarks', async () => {
    const staleSearch = buildTracevisDemoBookmarkUrlSearch('?app=trace-explorer', ['old-example'], {
      version: 1,
      selectedSpans: [{ spanId: 'old-span', processRank: 0 }],
      focusedSpanIndex: 0,
      visibleTimeWindow: { startTimeMs: 1, endTimeMs: 2 },
      trackOrder: ['old-process'],
      hiddenTrackIds: ['old-process'],
      searchFilters: [
        { query: 'local-query', searchScope: 'name', mode: 'include', enabled: true },
      ],
      isolatedSearchFilterIndex: 0,
      settings: { inspectorPresentation: 'sidebar', theme: 'dark', minDurationMs: 0.25 },
    });
    window.history.replaceState(null, '', `/${staleSearch}`);
    const replaceState = vi.spyOn(window.history, 'replaceState');
    mockState.current = createUrlPrivacyTestState();

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expect(parseTracevisDemoUrlState(window.location.search)).toMatchObject({
      traceIds: [],
      spanId: null,
      processRank: null,
      focused: false,
      trackOrder: [],
      hiddenTrackIds: [],
      bookmark: null,
      inspectorPresentation: 'sidebar',
      theme: 'dark',
      minDurationMs: 0.25,
    });
    expect(new URLSearchParams(window.location.search).get('app')).toBe('trace-explorer');
    expect(replaceState.mock.calls.length).toBeGreaterThan(0);
    for (const [, , url] of replaceState.mock.calls) {
      expect(String(url)).not.toMatch(/old-span|old-process|local-query|bookmark|filter=/u);
    }
    expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();
    expect(container?.textContent).toContain('Link sharing off');
    expect(mockState.current.tracevis.traceSearchFilterState.filters[0].query).toBe('local-query');

    const graph = renderedDeckTraceGraphProps.current.traceGraph as TraceGraph;
    const localSpanRef = graph.getSpanRefById('local-span' as TraceSpanId);
    expect(localSpanRef).not.toBeNull();
    flushSync(() => mockState.current.tracevis.setSelectedSpanRefs([localSpanRef]));
    await waitForQueuedEffects();
    expect(renderedDeckTraceGraphProps.current.engine.getSnapshot().selectedSpanRefs).toEqual([
      localSpanRef,
    ]);
    expect(window.location.search).not.toContain('local-span');

    const expectedPageUrl = window.location.href;
    window.history.replaceState(
      null,
      '',
      `${expectedPageUrl}&bookmark=1&span=0:local-span&filter=include:name:1:local-query`,
    );
    vi.spyOn(window, 'open').mockReturnValue(null);
    flushSync(() =>
      container?.querySelector<HTMLButtonElement>('[aria-label="Open in Codex"]')?.click(),
    );
    expect(webMcpTestState.buildLaunchUrl).toHaveBeenCalledWith({
      intent: 'investigate-trace',
      context: expect.any(Object),
    });
    window.history.replaceState(null, '', expectedPageUrl);

    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:tracevis-test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const exportButton = container?.querySelector<HTMLButtonElement>(
      '[aria-label="Export investigation bundle"]',
    );
    expect(exportButton?.disabled).toBe(false);
    flushSync(() => exportButton?.click());
    expect(createObjectUrl).toHaveBeenCalledOnce();
    const exported = createObjectUrl.mock.calls[0]?.[0] as Blob;
    const bundle = JSON.parse(await exported.text());
    expect(bundle.traces[0].source).toBeNull();
    expect(bundle.bookmark.selectedSpans).toEqual([{ spanId: 'local-span', processRank: 0 }]);
    expect(bundle.bookmark.searchFilters[0].query).toBe('local-query');
    expect(clipboardWriteText).not.toHaveBeenCalled();
  });

  it('waits for the matching example runtime before resuming links after an upload', async () => {
    const example = TRACEVIS_EXAMPLE_TRACES[0]!;
    mockState.current = createUrlPrivacyTestState();
    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    const tracevis = mockState.current.tracevis;
    const localGraph = renderedDeckTraceGraphProps.current.traceGraph as TraceGraph;
    flushSync(() =>
      tracevis.setSelectedSpanRefs([localGraph.getSpanRefById('local-span' as TraceSpanId)]),
    );
    const publishSelection = tracevis.setSelectedTraceRuntimeSelection;
    tracevis.setSelectedTraceRuntimeSelection = vi.fn();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    flushSync(() => {
      tracevis.exampleTraceSelectionMap = { [example.traceId]: true };
      tracevis.uploadedTraceSelectionMap = {};
      notifyMockStoreListeners();
    });
    await waitForQueuedEffects();

    expect(tracevis.selectedTraceRuntimeSlots[0].source).toBe('uploaded');
    expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();
    expect(parseTracevisDemoUrlState(window.location.search).bookmark).toBeNull();

    flushSync(() => {
      tracevis.setSelectedTraceRuntimeSelection = publishSelection;
      publishSelection([
        { traceId: example.traceId, source: 'example', displayName: example.name },
      ]);
    });
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expect(tracevis.selectedTraceRuntimeSlots[0].source).toBe('example');
    expect(container?.querySelector('[aria-label="Copy investigation link"]')).not.toBeNull();
    expect(parseTracevisDemoUrlState(window.location.search).traceIds).toEqual([example.traceId]);
    for (const [, , url] of replaceState.mock.calls) {
      expect(String(url)).not.toMatch(/local-span|local-process/u);
    }
  });

  it('clears the previous bookmark while a replacement example is loading or has failed', async () => {
    const firstExample = TRACEVIS_EXAMPLE_TRACES[0]!;
    const nextExample = TRACEVIS_EXAMPLE_TRACES[1]!;
    mockState.current = createUrlPrivacyTestState();
    const tracevis = mockState.current.tracevis;
    tracevis.exampleTraceSelectionMap = { [firstExample.traceId]: true };
    tracevis.uploadedTraceSelectionMap = {};
    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    const firstGraph = renderedDeckTraceGraphProps.current.traceGraph as TraceGraph;
    flushSync(() =>
      tracevis.setSelectedSpanRefs([firstGraph.getSpanRefById('example-span' as TraceSpanId)]),
    );
    await waitForQueuedEffects();
    const oldSearch = buildTracevisDemoBookmarkUrlSearch(
      '?app=trace-explorer',
      [firstExample.traceId],
      {
        version: 1,
        selectedSpans: [{ spanId: 'example-span', processRank: 0 }],
        focusedSpanIndex: 0,
        visibleTimeWindow: { startTimeMs: 1, endTimeMs: 2 },
        trackOrder: ['example-process'],
        hiddenTrackIds: ['example-process'],
        searchFilters: [
          { query: 'previous-query', searchScope: 'name', mode: 'include', enabled: true },
        ],
        isolatedSearchFilterIndex: 0,
        settings: { inspectorPresentation: 'overlay', theme: 'light', minDurationMs: 0 },
      },
    );
    window.history.replaceState({ hostState: 'preserved' }, '', `/demo${oldSearch}#inspector`);
    const replaceState = vi.spyOn(window.history, 'replaceState');

    // Hold the previous runtime to exercise the gap before the loading store publishes.
    tracevis.setSelectedTraceRuntimeSelection = vi.fn();
    flushSync(() => tracevis.setExampleTraceSelectionMap({ [nextExample.traceId]: true }));
    await waitForQueuedEffects();
    expect(tracevis.selectedTraceRuntimeSlots[0].traceId).toBe(firstExample.traceId);
    expect(parseTracevisDemoUrlState(window.location.search)).toMatchObject({
      traceIds: [nextExample.traceId],
      spanId: null,
      processRank: null,
      focused: false,
      trackOrder: [],
      hiddenTrackIds: [],
      bookmark: null,
      inspectorPresentation: 'overlay',
      theme: 'light',
      minDurationMs: 0,
    });
    expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();

    // A failed replacement leaves the requested example selected with a null runtime slot.
    flushSync(() => {
      tracevis.selectedTraceRuntimeSlots = [null];
      notifyMockStoreListeners();
    });
    await waitForQueuedEffects();
    expect(parseTracevisDemoUrlState(window.location.search).traceIds).toEqual([
      nextExample.traceId,
    ]);
    expect(parseTracevisDemoUrlState(window.location.search).bookmark).toBeNull();
    expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();
    expect(window.location.pathname).toBe('/demo');
    expect(window.location.hash).toBe('#inspector');
    expect(window.history.state).toEqual({ hostState: 'preserved' });
    expect(new URLSearchParams(window.location.search).get('app')).toBe('trace-explorer');
    expect(replaceState.mock.calls.length).toBeGreaterThan(0);
    for (const [, , url] of replaceState.mock.calls) {
      const search = new URL(String(url), window.location.origin).search;
      expect(parseTracevisDemoUrlState(search).traceIds).toEqual([nextExample.traceId]);
      expect(search).not.toMatch(/example-span|example-process|previous-query|bookmark|filter=/u);
    }
  });

  it('retains an initial example URL while its runtime is still loading', async () => {
    const example = TRACEVIS_EXAMPLE_TRACES[0]!;
    window.history.replaceState(null, '', `/demo?trace=${example.traceId}&theme=dark`);
    mockState.current = createUrlPrivacyTestState();
    const tracevis = mockState.current.tracevis;
    tracevis.uploadedTraceSelectionMap = {};
    tracevis.setSelectedTraceRuntimeSelection = vi.fn();

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expect(tracevis.selectedTraceRuntimeSlots).toEqual([]);
    expect(parseTracevisDemoUrlState(window.location.search)).toMatchObject({
      traceIds: [example.traceId],
      theme: 'dark',
      bookmark: null,
    });
    expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();
  });

  it.each([false, true])(
    'blocks uploaded filter carryover until cleared, including mixed workspaces (%s)',
    async (mixedWorkspace) => {
      const example = TRACEVIS_EXAMPLE_TRACES[0]!;
      mockState.current = createUrlPrivacyTestState();
      mockState.current.tracevis.exampleTraceSelectionMap = { [example.traceId]: true };
      mockState.current.tracevis.uploadedTraceSelectionMap = {};
      renderComponent(<MainView />);
      await waitForQueuedEffects();
      await waitForQueuedEffects();

      expect(container?.querySelector('[aria-label="Copy investigation link"]')).not.toBeNull();
      expect(parseTracevisDemoUrlState(window.location.search).traceIds).toEqual([example.traceId]);
      const replaceState = vi.spyOn(window.history, 'replaceState');
      flushSync(() => {
        mockState.current.tracevis.exampleTraceSelectionMap = mixedWorkspace
          ? { [example.traceId]: true }
          : {};
        mockState.current.tracevis.uploadedTraceSelectionMap = { 'local-trace': true };
        mockState.current.tracevis.setTraceSearchFilterState({
          filters: [
            {
              id: 'local-filter',
              query: 'local-filter-text',
              searchScope: 'name',
              mode: 'include',
              enabled: true,
            },
          ],
          isolatedFilterId: null,
        });
      });
      await waitForQueuedEffects();
      await waitForQueuedEffects();
      expect(parseTracevisDemoUrlState(window.location.search).bookmark).toBeNull();
      expect(parseTracevisDemoUrlState(window.location.search).traceIds).toEqual([]);
      expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();

      vi.spyOn(window, 'open').mockReturnValue(null);
      flushSync(() =>
        container?.querySelector<HTMLButtonElement>('[aria-label="Open in Codex"]')?.click(),
      );
      expect(webMcpTestState.buildLaunchUrl).toHaveBeenCalledWith({
        intent: 'investigate-trace',
        context: expect.any(Object),
      });
      if (!mixedWorkspace) {
        const localGraph = renderedDeckTraceGraphProps.current.traceGraph as TraceGraph;
        flushSync(() =>
          mockState.current.tracevis.setSelectedSpanRefs([
            localGraph.getSpanRefById('local-span' as TraceSpanId),
          ]),
        );
      }
      flushSync(() => {
        mockState.current.tracevis.exampleTraceSelectionMap = { [example.traceId]: true };
        mockState.current.tracevis.uploadedTraceSelectionMap = {};
        notifyMockStoreListeners();
      });
      await waitForQueuedEffects();
      await waitForQueuedEffects();

      expect(mockState.current.tracevis.traceSearchFilterState.filters[0].query).toBe(
        'local-filter-text',
      );
      expect(container?.querySelector('[aria-label="Copy investigation link"]')).toBeNull();
      expect(
        container?.querySelector('[aria-label^="Clear filters carried over from local uploads"]'),
      ).not.toBeNull();
      expect(parseTracevisDemoUrlState(window.location.search).bookmark).toBeNull();
      for (const [, , url] of replaceState.mock.calls) {
        expect(String(url)).not.toMatch(/local-filter-text|local-span|local-process|bookmark/u);
      }

      flushSync(() =>
        mockState.current.tracevis.setTraceSearchFilterState({
          filters: [],
          isolatedFilterId: null,
        }),
      );
      await waitForQueuedEffects();
      await waitForQueuedEffects();

      expect(container?.textContent).not.toContain('Link sharing off');
      const copyButton = container?.querySelector<HTMLButtonElement>(
        '[aria-label="Copy investigation link"]',
      );
      expect(copyButton).not.toBeNull();
      flushSync(() => copyButton?.click());
      await waitForQueuedEffects();
      const copiedUrl = new URL(String(clipboardWriteText.mock.calls.at(-1)?.[0]));
      expect(parseTracevisDemoUrlState(copiedUrl.search).traceIds).toEqual([example.traceId]);
      expect(parseTracevisDemoUrlState(copiedUrl.search).bookmark?.searchFilters).toEqual([]);
      expect(copiedUrl.search).not.toMatch(/local-filter-text|local-span|local-process/u);
    },
  );

  it('loads a URL-selected example and restores its shareable viewer workspace', async () => {
    const example = TRACEVIS_EXAMPLE_TRACES[1];
    const comparisonExample = TRACEVIS_EXAMPLE_TRACES[0];
    const bookmarkSearch = buildTracevisDemoBookmarkUrlSearch(
      '?build=test',
      [example.traceId, comparisonExample.traceId],
      {
        version: 1,
        selectedSpans: [{ spanId: 'example-block', processRank: 0 }],
        focusedSpanIndex: 0,
        visibleTimeWindow: { startTimeMs: 2, endTimeMs: 8 },
        trackOrder: ['second-rank', 'example-rank'],
        hiddenTrackIds: ['example-rank'],
        searchFilters: [
          {
            query: 'example-block',
            searchScope: 'name',
            mode: 'include',
            enabled: true,
          },
        ],
        isolatedSearchFilterIndex: 0,
        settings: {
          inspectorPresentation: 'sidebar',
          theme: 'dark',
          minDurationMs: 0.25,
        },
      },
    );
    window.history.replaceState(null, '', `/${bookmarkSearch}`);
    const secondaryProcess = createProcess('second-rank', 'second-block');
    secondaryProcess.rankNum = 1;
    const loadTrace = vi.fn(async (_request: { traceId: string }) => ({
      ranks: [createProcess('example-rank', 'example-block'), secondaryProcess],
      crossProcessDependencies: [],
    }));
    const setExampleTraceSelectionMap = vi.fn(
      (exampleTraceSelectionMap: Record<string, boolean>) => {
        mockState.current.tracevis.exampleTraceSelectionMap = exampleTraceSelectionMap;
      },
    );
    const setSelectedSpanRefs = vi.fn((selectedSpanRefs: SpanRef[]) => {
      mockState.current.tracevis.selectedSpanRefs = selectedSpanRefs;
    });
    const setVisSettings = vi.fn((settings: Record<string, unknown>) => {
      Object.assign(mockState.current.tracevis.visSettings, settings);
    });

    mockState.current = {
      tracevis: {
        errorMap: {},
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview: false,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'light',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings,
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: {},
        uploadedTraceMetadatas: [],
        loadTrace,
        exampleTraceSelectionMap: {},
        setExampleTraceSelectionMap,
        uploadedTraceSelectionMap: {},
        selectedSpanRefs: [],
        setSelectedSpanRefs,
        defaultSelectionState: {
          selectedSpanRefs: [],
          expandedProcessIds: [],
        },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    };

    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    await waitForQueuedEffects();
    await new Promise((resolve) => setTimeout(resolve, 160));

    expect(loadTrace.mock.calls.map(([request]) => request.traceId)).toEqual([
      example.traceId,
      comparisonExample.traceId,
    ]);
    expect(renderedDeckTraceGraphProps.current.traceGraph).toBeInstanceOf(TraceGraph);
    const restoredSpanRef =
      renderedDeckTraceGraphProps.current.traceGraph.getSpanRefById('example-block');
    expect(setExampleTraceSelectionMap).toHaveBeenCalledWith(
      {
        [example.traceId]: true,
        [comparisonExample.traceId]: true,
      },
      false,
    );
    expect(setSelectedSpanRefs).toHaveBeenCalledWith([restoredSpanRef]);
    expect(setVisSettings).toHaveBeenCalledWith({
      widgetTheme: 'dark',
      minBlockTimeMs: 0.25,
    });
    expect(renderedDeckTraceGraphProps.current.engine.getSnapshot().focusedSpanRef).toBe(
      restoredSpanRef,
    );
    expect(deckTraceGraphHandle.fitTimeWindow).toHaveBeenCalledWith(2, 8);
    expect(
      renderedDeckTraceGraphProps.current.engine.getSnapshot().traceGraph.traceViewSnapshot
        .scopedSpanSearchFilters,
    ).toEqual([{ query: 'example-block', searchScope: 'name' }]);
    expect(renderedTraceTrackManagerProps.current.trackState.arrangement).toMatchObject({
      trackOrder: ['second-rank', 'example-rank'],
      hiddenTrackIds: ['example-rank'],
    });
    expect(
      renderedDeckTraceGraphProps.current.engine
        .getActiveLayouts()[0]
        ?.renderRows.map((row: { processId: string }) => row.processId),
    ).toEqual([]);
    expect(
      container
        ?.querySelector('[data-testid="span-inspector-popup"]')
        ?.getAttribute('data-presentation'),
    ).toBe('sidebar');
    expect(window.location.search).toContain('build=test');
    expect(new URLSearchParams(window.location.search).getAll('trace')).toEqual([
      example.traceId,
      comparisonExample.traceId,
    ]);
    const restoredUrlState = parseTracevisDemoUrlState(window.location.search);
    expect(restoredUrlState.bookmark).toMatchObject({
      selectedSpans: [{ spanId: 'example-block', processRank: 0 }],
      focusedSpanIndex: 0,
      trackOrder: ['second-rank', 'example-rank'],
      hiddenTrackIds: ['example-rank'],
      settings: {
        inspectorPresentation: 'sidebar',
        theme: 'dark',
        minDurationMs: 0.25,
      },
      searchFilters: [
        {
          query: 'example-block',
          searchScope: 'name',
          mode: 'include',
          enabled: true,
        },
      ],
      isolatedSearchFilterIndex: 0,
      visibleTimeWindow: { startTimeMs: 2, endTimeMs: 8 },
    });
    flushSync(() => {
      container
        ?.querySelector<HTMLButtonElement>('[aria-label="Copy investigation link"]')
        ?.click();
    });
    await waitForQueuedEffects();
    const copiedUrl = new URL(String(clipboardWriteText.mock.calls[0]?.[0]));
    expect(parseTracevisDemoUrlState(copiedUrl.search).bookmark).toMatchObject({
      selectedSpans: [{ spanId: 'example-block', processRank: 0 }],
      visibleTimeWindow: { startTimeMs: 2, endTimeMs: 8 },
      searchFilters: [{ query: 'example-block' }],
    });
  });

  it('keeps the catalog outside deck.gl and collapses the sidebar independently of SQL analysis', async () => {
    const replaceTraceGraph = vi.spyOn(TraceSqlController.prototype, 'replaceTraceGraph');
    const buildState = (showOverview: boolean) => ({
      tracevis: {
        errorMap: {},
        visSettings: {
          traceColorSchemeId: 'processes',
          sameProcessDependencyMode: 'all',
          crossProcessDependencyMode: 'all',
          trackAggregationMode: 'separate-threads',
          showInstants: false,
          showCounters: false,
          transitions: false,
          followCriticalPathAnimationMode: 'none',
          criticalPathAnimationIntervalMs: 75,
          criticalPathTrailLength: 1,
          showPathsOnly: false,
          showOverview,
          showSubmits: true,
          dependencyOpacity: 1,
          highlightFadeFactor: 0.2,
          extendedSelectionFadeOpacity: 0.2,
          minBlockTimeMs: 0,
          threadDisplayMode: 'all',
          selectedThreadNames: [],
          sortThreads: false,
          lineRoutingMode: 'straight',
          processLayoutMode: 'interleaved',
          layoutDensity: 'comfortable',
          traceOffsetMs: 0,
          traceScale: 1,
          widgetTheme: 'light',
        },
        getSelectedTraceColorScheme: () => ({ id: 'processes' }),
        traceColorSchemes: [{ id: 'processes' }],
        setVisSettings: vi.fn(),
        setSelectedTimeRange: vi.fn(),
        uploadedTraces: {
          'trace-a': { traceId: 'trace-a' },
        },
        uploadedTraceMetadatas: [],
        loadTrace: vi.fn(async () => ({
          ranks: [createProcess('rank-1', 'block-1')],
          crossProcessDependencies: [],
        })),
        uploadedTraceSelectionMap: {
          'trace-a': true,
        },
        selectedSpanRefs: [],
        setSelectedSpanRefs: vi.fn(),
        defaultSelectionState: {
          selectedSpanRefs: [],
          expandedProcessIds: [],
        },
        setExpandedProcessIds: vi.fn(),
        pushBreadcrumb: vi.fn(),
        highlightedSpanRefs: [],
        extendedSelectionMode: 'none',
        navigateToSpanRef: vi.fn(),
        breadcrumb: [],
        breadcrumbIndex: -1,
        goToBreadcrumb: vi.fn(),
      },
    });

    mockState.current = buildState(false);
    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    const expectApplicationOwnedSidebar = () => {
      const catalogSidebar = container?.querySelector('[data-testid="trace-catalog-sidebar"]');
      const visualization = container?.querySelector('.tracevis-demo-canvas');
      expect(catalogSidebar).not.toBeNull();
      expect(visualization?.contains(catalogSidebar ?? null)).toBe(false);
      expect(
        renderedDeckTraceGraphProps.current.widgets.some(
          (widget: { props: { id?: string } }) => widget.props.id === 'tracevis-trace-catalog',
        ),
      ).toBe(false);
      expect(container?.querySelector('[data-testid="trace-sql-drawer"]')).not.toBeNull();
    };

    expectApplicationOwnedSidebar();
    expect(replaceTraceGraph).not.toHaveBeenCalled();

    flushSync(() => {
      container?.querySelector<HTMLButtonElement>('[aria-label="Close trace sidebar"]')?.click();
    });
    expect(container?.querySelector('[aria-label="Open trace sidebar"]')).not.toBeNull();

    flushSync(() => {
      container?.querySelector<HTMLButtonElement>('[aria-label="Open trace sidebar"]')?.click();
    });
    expect(container?.querySelector('[aria-label="Open trace sidebar"]')).toBeNull();

    flushSync(() => {
      container?.querySelector<HTMLButtonElement>('[aria-label="Open SQL Editor"]')?.click();
    });
    expect(
      container?.querySelector('[aria-label="Close SQL Editor"]')?.getAttribute('aria-expanded'),
    ).toBe('true');
    expect(replaceTraceGraph).not.toHaveBeenCalled();
    expect(
      container?.querySelector('[data-testid="trace-sql-enable-prompt"]')?.textContent,
    ).toContain('Enable DuckDB');
    expect(container?.querySelector('[data-testid="trace-sql-panel"]')).toBeNull();

    flushSync(() => {
      container
        ?.querySelector<HTMLButtonElement>('[data-testid="trace-sql-enable-prompt"] button')
        ?.click();
    });

    expect(replaceTraceGraph).toHaveBeenCalledOnce();
    expect(replaceTraceGraph.mock.calls[0]?.[0]).toBeInstanceOf(TraceGraph);
    expect(container?.querySelector('[data-testid="trace-sql-enable-prompt"]')).toBeNull();
    expect(container?.querySelector('[data-testid="trace-sql-panel"]')).not.toBeNull();
    expect(
      container
        ?.querySelector('[data-testid="trace-sql-drawer"]')
        ?.contains(container?.querySelector('[data-testid="trace-workspace-status-bar"]') ?? null),
    ).toBe(true);

    flushSync(() => {
      container?.querySelector<HTMLButtonElement>('[aria-label="Close SQL Editor"]')?.click();
    });
    expect(
      container?.querySelector('[aria-label="Open SQL Editor"]')?.getAttribute('aria-expanded'),
    ).toBe('false');
    expect(replaceTraceGraph).toHaveBeenLastCalledWith(null);
    expect(container?.querySelector('[data-testid="trace-sql-enable-prompt"]')).not.toBeNull();

    mockState.current = buildState(true);
    flushSync(() => {
      root?.render(<MainView />);
    });
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expectApplicationOwnedSidebar();
    expect(replaceTraceGraph.mock.calls.filter(([traceGraph]) => traceGraph !== null)).toHaveLength(
      1,
    );

    flushSync(() => {
      root?.unmount();
    });
    container?.remove();
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window);

    mockState.current = buildState(false);
    renderComponent(<MainView />);
    await waitForQueuedEffects();
    await waitForQueuedEffects();

    expectApplicationOwnedSidebar();
  });
});
