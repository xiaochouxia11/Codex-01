/** @jsxImportSource preact */
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { MAX_TRACE_SMALL_MULTIPLES } from 'traces.gl/trace-layers/trace';

import {
  TRACEVIS_EXAMPLE_TRACES,
  TRACEVIS_EXAMPLE_WORKSPACES,
} from '../examples/tracevis-examples';
import { formatLoadingElapsedTime } from '../lib/loading-elapsed-time';

import type { AppState } from '../tracevis-store';
import type { TracevisExampleWorkspace } from '../examples/tracevis-examples';
import type { Panel } from 'traces.gl/panels';
import type { JSX } from 'preact';

/**
 * Minimal store contract consumed by the trace-catalog panel.
 */
export type TraceCatalogPanelStore = {
  /** Returns the latest demo application state snapshot. */
  getState: () => AppState;
  /** Subscribes to store updates so the panel can rerender. */
  subscribe: (listener: () => void) => () => void;
};

/**
 * Props accepted by the trace-catalog panel.
 */
export type TraceCatalogPanelProps = {
  /** Demo store used to read uploaded traces and dispatch selection changes. */
  store: TraceCatalogPanelStore;
  /** Reports the tab-row host for application-owned sidebar actions. */
  onSidebarActionsContainerChange?: (container: HTMLDivElement | null) => void;
  /** Reports the optional host used to mount React-owned track controls. */
  onTrackManagerContainerChange?: (container: HTMLDivElement | null) => void;
  /** Reports the optional host used to mount React-owned extension controls. */
  onExtensionManagerContainerChange?: (container: HTMLDivElement | null) => void;
  /** Publishes the exact ordered trace ids selected by a featured workspace. */
  onExampleWorkspaceSelect?: (traceIds: readonly string[]) => void;
  /** Expands the application-owned SQL analysis drawer for SQL feature demos. */
  onOpenSqlAnalysis?: () => void;
  /** Opens a separately authored standalone traces.gl demo application. */
  onDemoApplicationSelect?: (applicationId: 'embedded-viewer' | 'live-stream') => void;
};

/**
 * Widget panel that manages example and uploaded-trace selection for the demo app.
 */
export class TraceCatalogPanel implements Panel {
  /** Stable panel id used by widget containers. */
  id = 'tracevis-trace-catalog-panel';
  /** Visible panel heading. */
  title = 'Traces';
  /** Renderable panel body. */
  content: JSX.Element;

  /**
   * Creates a trace-catalog panel bound to the provided demo store.
   */
  constructor(props: TraceCatalogPanelProps) {
    this.content = <TraceCatalogPanelView {...props} />;
  }
}

/** Mounts the Preact-owned trace catalog into an application-level sidebar container. */
export function mountTraceCatalogPanel(
  container: HTMLDivElement,
  props: TraceCatalogPanelProps,
): () => void {
  render(<TraceCatalogPanelView {...props} />, container);
  return () => render(null, container);
}

/**
 * Renders the example and uploaded-trace management panel.
 */
function TraceCatalogPanelView({
  store,
  onSidebarActionsContainerChange,
  onTrackManagerContainerChange,
  onExtensionManagerContainerChange,
  onExampleWorkspaceSelect,
  onOpenSqlAnalysis,
  onDemoApplicationSelect,
}: TraceCatalogPanelProps) {
  const [state, setState] = useState<AppState>(() => store.getState());
  const exampleTraceSelectionMap = state.tracevis.exampleTraceSelectionMap;
  const uploadedTraceMetadatas = state.tracevis.uploadedTraceMetadatas;
  const uploadedTraceSelectionMap = state.tracevis.uploadedTraceSelectionMap;
  const selectedExampleTraceIds = TRACEVIS_EXAMPLE_TRACES.map((example) => example.traceId).filter(
    (traceId) => Boolean(exampleTraceSelectionMap[traceId]),
  );
  const selectedUploadedTraceIds = uploadedTraceMetadatas
    .map((metadata) => metadata.traceId)
    .filter((traceId) => Boolean(uploadedTraceSelectionMap[traceId]));
  const localSqlWorkspaceActive = isLocalSqlWorkspaceActive(
    selectedExampleTraceIds,
    selectedUploadedTraceIds,
  );
  const [activeTab, setActiveTab] = useState<'traces' | 'demos'>('traces');
  const [expandedPanelIds, setExpandedPanelIds] = useState<readonly string[]>(() => [
    'trace-selection',
    'sample-traces',
    'feature-demos',
    'tracks',
    'extensions',
  ]);
  const wasLocalSqlWorkspaceActiveRef = useRef(false);

  // Subscribe the Preact-owned catalog to Zustand and release the listener when it unmounts.
  useEffect(() => store.subscribe(() => setState(store.getState())), [store]);
  // Open the React-owned bottom drawer when a SQL workspace is launched or restored from its URL.
  useEffect(() => {
    const wasActive = wasLocalSqlWorkspaceActiveRef.current;
    wasLocalSqlWorkspaceActiveRef.current = localSqlWorkspaceActive;
    if (localSqlWorkspaceActive && !wasActive) {
      onOpenSqlAnalysis?.();
    }
  }, [localSqlWorkspaceActive, onOpenSqlAnalysis]);

  const loadingTraceIdMap = state.tracevis.loadingTraceIdMap ?? {};
  const traceLoadStartedAtMsMap = state.tracevis.traceLoadStartedAtMsMap ?? {};
  const traceLoadProgressMap = state.tracevis.traceLoadProgressMap ?? {};
  const traceSelectionOverflowCount = Math.max(
    0,
    selectedExampleTraceIds.length + selectedUploadedTraceIds.length - MAX_TRACE_SMALL_MULTIPLES,
  );
  const panels: Panel[] = [
    {
      id: 'trace-selection',
      title: 'Trace selection',
      content: (
        <div style={SECTION_CONTENT_STYLE}>
          <input
            type="file"
            accept=".json,.jsonl,.pb"
            multiple
            style={FILE_INPUT_STYLE}
            onChange={(event) => {
              const nextFiles = Array.from(event.currentTarget.files ?? []);
              if (nextFiles.length === 0) {
                return;
              }
              void state.tracevis.uploadTraceFiles(nextFiles);
              event.currentTarget.value = '';
            }}
          />
          <div style={TRACE_LIST_STYLE}>
            {uploadedTraceMetadatas.length === 0 ? (
              <div style={EMPTY_STATE_STYLE}>No uploaded traces loaded.</div>
            ) : (
              uploadedTraceMetadatas.map((metadata) => (
                <label key={metadata.traceId} style={TRACE_ROW_STYLE}>
                  <input
                    type="checkbox"
                    checked={Boolean(uploadedTraceSelectionMap[metadata.traceId])}
                    onChange={(event) =>
                      state.tracevis.setUploadedTraceSelectionMap({
                        ...state.tracevis.uploadedTraceSelectionMap,
                        [metadata.traceId]: event.currentTarget.checked,
                      })
                    }
                  />
                  <span style={TRACE_TEXT_STYLE}>
                    <span style={TRACE_NAME_STYLE}>{metadata.name}</span>
                    <span style={TRACE_TYPE_STYLE}>{metadata.type}</span>
                  </span>
                </label>
              ))
            )}
          </div>
        </div>
      ),
    },
    {
      id: 'feature-demos',
      title: `traces.gl feature demos · ${TRACEVIS_EXAMPLE_WORKSPACES.length} new`,
      content: (
        <div style={FEATURED_WORKSPACE_SECTION_STYLE}>
          <div style={FEATURED_WORKSPACE_INTRO_STYLE}>
            Launch a ready-made workspace. traces.gl selects the sample data automatically.
          </div>
          <div style={FEATURED_WORKSPACE_LIST_STYLE}>
            {TRACEVIS_EXAMPLE_WORKSPACES.map((workspace) => {
              const isActive = isExampleWorkspaceActive(
                workspace,
                selectedExampleTraceIds,
                selectedUploadedTraceIds,
              );
              return (
                <button
                  key={workspace.id}
                  type="button"
                  aria-pressed={isActive}
                  data-workspace-feature={workspace.feature}
                  style={{
                    ...FEATURED_WORKSPACE_STYLE,
                    ...(isActive ? FEATURED_WORKSPACE_ACTIVE_STYLE : null),
                  }}
                  onClick={() => {
                    onExampleWorkspaceSelect?.(workspace.traceIds);
                    state.tracevis.setUploadedTraceSelectionMap({});
                    state.tracevis.setExampleTraceSelectionMap(
                      Object.fromEntries(
                        TRACEVIS_EXAMPLE_TRACES.map((example) => [
                          example.traceId,
                          workspace.traceIds.includes(example.traceId),
                        ]),
                      ),
                    );
                    if (workspace.feature === 'local-sql') {
                      onOpenSqlAnalysis?.();
                    }
                  }}
                >
                  <span style={FEATURED_WORKSPACE_BADGE_STYLE}>
                    {formatWorkspaceFeature(workspace.feature)}
                  </span>
                  <span style={FEATURED_WORKSPACE_TITLE_STYLE}>{workspace.name}</span>
                  <span style={TRACE_DESCRIPTION_STYLE}>{workspace.description}</span>
                  <span style={FEATURED_WORKSPACE_SOURCE_STYLE}>
                    Demo data · {workspace.traceIds.length}{' '}
                    {workspace.traceIds.length === 1 ? 'sample trace' : 'sample traces'}
                  </span>
                </button>
              );
            })}
          </div>
          {onDemoApplicationSelect ? (
            <div style={DEMO_APPLICATION_SECTION_STYLE}>
              <div style={DEMO_APPLICATION_HEADING_STYLE}>Standalone applications</div>
              {TRACEVIS_DEMO_APPLICATIONS.map((application) => (
                <button
                  key={application.id}
                  onClick={() => onDemoApplicationSelect(application.id)}
                  style={FEATURED_WORKSPACE_STYLE}
                  type="button"
                >
                  <span style={FEATURED_WORKSPACE_TITLE_STYLE}>{application.name}</span>
                  <span style={TRACE_DESCRIPTION_STYLE}>{application.description}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: 'sample-traces',
      title:
        selectedExampleTraceIds.length > 0
          ? `Sample traces · ${selectedExampleTraceIds.length} selected`
          : `Sample traces · ${TRACEVIS_EXAMPLE_TRACES.length} available`,
      content: (
        <div style={EXAMPLE_TILE_LIST_STYLE}>
          <div aria-hidden="true" style={EXAMPLE_TABLE_HEADER_STYLE}>
            <span>Dataset</span>
            <span>Details</span>
          </div>
          {TRACEVIS_EXAMPLE_TRACES.map((example) => {
            const remoteSource = example.remoteSource;
            const downloadableSource = example.fixtureSource ?? remoteSource;
            const isLoading = Boolean(loadingTraceIdMap[example.traceId]);
            const loadProgress = traceLoadProgressMap[example.traceId];
            const loadPercent = getLoadPercent(loadProgress);
            return (
              <div key={example.traceId} style={EXAMPLE_TILE_STYLE}>
                <input
                  id={`sample-trace-${example.traceId}`}
                  type="checkbox"
                  checked={Boolean(exampleTraceSelectionMap[example.traceId])}
                  onChange={(event) =>
                    state.tracevis.setExampleTraceSelectionMap(
                      event.currentTarget.checked ? { [example.traceId]: true } : {},
                    )
                  }
                />
                <span style={TRACE_TEXT_STYLE}>
                  <label htmlFor={`sample-trace-${example.traceId}`} style={TRACE_NAME_STYLE}>
                    {example.name}
                  </label>
                  <span style={TRACE_TYPE_STYLE}>{example.formatLabel}</span>
                  {isLoading ? (
                    <span aria-live="polite" style={TRACE_LOADING_STYLE}>
                      <span style={TRACE_LOADING_ROW_STYLE}>
                        <span className="tracevis-loading-spinner" aria-hidden="true" />
                        {loadProgress?.message ?? 'Downloading and preparing trace…'}
                        {loadPercent === null ? null : ` ${loadPercent}%`}
                        <TraceCatalogLoadingElapsedTime
                          startTimestampMs={traceLoadStartedAtMsMap[example.traceId]}
                        />
                      </span>
                      {loadPercent === null ? null : (
                        <span style={TRACE_PROGRESS_TRACK_STYLE}>
                          <span
                            style={{ ...TRACE_PROGRESS_FILL_STYLE, width: `${loadPercent}%` }}
                          />
                        </span>
                      )}
                    </span>
                  ) : null}
                  <details style={TRACE_DETAILS_DISCLOSURE_STYLE}>
                    <summary style={TRACE_DETAILS_SUMMARY_STYLE}>Description &amp; data</summary>
                    {downloadableSource ? (
                      <>
                        <span style={TRACE_DESCRIPTION_STYLE}>
                          {downloadableSource.description}
                        </span>
                        {example.fixtureSource?.origin ? (
                          <span style={TRACE_SOURCE_LINK_STYLE}>
                            Origin: {example.fixtureSource.origin}
                          </span>
                        ) : null}
                        <span style={TRACE_SIZE_STYLE}>
                          {formatByteSize(downloadableSource.compressedSizeBytes)} download ·{' '}
                          {formatByteSize(downloadableSource.uncompressedSizeBytes)} JSON
                        </span>
                        {remoteSource ? (
                          <a
                            href={remoteSource.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            style={TRACE_SOURCE_LINK_STYLE}
                            onClick={(event) => event.stopPropagation()}
                          >
                            Chrome DevTools source
                          </a>
                        ) : null}
                      </>
                    ) : null}
                    {example.stats ? (
                      <span style={TRACE_STATS_STYLE}>
                        <span>{formatCatalogStat(example.stats.processCount, 'process')}</span>
                        <span>{formatCatalogStat(example.stats.threadCount, 'thread')}</span>
                        <span>{formatCatalogStat(example.stats.spanCount, 'span')}</span>
                        <span>
                          {formatCatalogStat(example.stats.dependencyCount, 'dependency')}
                        </span>
                      </span>
                    ) : null}
                  </details>
                </span>
              </div>
            );
          })}
        </div>
      ),
    },
    ...(onTrackManagerContainerChange
      ? [
          {
            id: 'tracks',
            title: 'Tracks',
            keepMounted: true,
            content: (
              <div ref={onTrackManagerContainerChange} data-testid="trace-track-manager-slot" />
            ),
          },
        ]
      : []),
    ...(onExtensionManagerContainerChange
      ? [
          {
            id: 'extensions',
            title: 'Extensions',
            keepMounted: true,
            content: (
              <div
                ref={onExtensionManagerContainerChange}
                data-testid="trace-extension-manager-slot"
              />
            ),
          },
        ]
      : []),
  ];
  const visiblePanels = panels.filter((panel) =>
    activeTab === 'demos' ? panel.id === 'feature-demos' : panel.id !== 'feature-demos',
  );

  return (
    <div style={PANEL_CONTENT_STYLE}>
      <div aria-label="traces.gl sidebar sections" role="group" style={SIDEBAR_TAB_LIST_STYLE}>
        <button
          aria-pressed={activeTab === 'traces'}
          data-sidebar-section="traces"
          onClick={() => setActiveTab('traces')}
          style={{
            ...SIDEBAR_TAB_STYLE,
            ...(activeTab === 'traces' ? SIDEBAR_ACTIVE_TAB_STYLE : null),
          }}
          type="button"
        >
          Traces
        </button>
        <button
          aria-pressed={activeTab === 'demos'}
          data-sidebar-section="demos"
          onClick={() => setActiveTab('demos')}
          style={{
            ...SIDEBAR_TAB_STYLE,
            ...(activeTab === 'demos' ? SIDEBAR_ACTIVE_TAB_STYLE : null),
          }}
          type="button"
        >
          Demos
        </button>
        <div
          ref={onSidebarActionsContainerChange}
          style={{ marginLeft: 'auto', flexShrink: 0, display: 'flex', alignItems: 'center' }}
        />
      </div>
      <div style={SIDEBAR_BODY_STYLE}>
        {activeTab === 'traces' ? (
          <div style={PANEL_HINT_STYLE}>
            Select one sample trace at a time. Use feature demos for comparisons and synchronized
            small multiples.
          </div>
        ) : null}
        {activeTab === 'traces'
          ? TRACEVIS_EXAMPLE_TRACES.filter(
              (example) => exampleTraceSelectionMap[example.traceId] && example.presets,
            ).map((example) => (
              <div key={example.traceId} style={SECTION_CONTENT_STYLE}>
                <label style={TRACE_NAME_STYLE} htmlFor={`dataset-preset-${example.traceId}`}>
                  Dataset preset
                </label>
                <select
                  id={`dataset-preset-${example.traceId}`}
                  aria-label="Dataset preset"
                  style={{
                    ...SIDEBAR_TAB_STYLE,
                    flex: 'none',
                    background: 'var(--background)',
                    color: 'inherit',
                    borderColor: 'color-mix(in srgb, currentColor 20%, transparent)',
                  }}
                  value={
                    state.tracevis.examplePresetRequest?.traceId === example.traceId
                      ? state.tracevis.examplePresetRequest.presetId
                      : ''
                  }
                  onChange={(event) =>
                    state.tracevis.applyExamplePreset(example.traceId, event.currentTarget.value)
                  }
                >
                  {state.tracevis.examplePresetRequest?.traceId !== example.traceId ? (
                    <option value="" disabled>
                      Restored view
                    </option>
                  ) : null}
                  {example.presets!.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
                <div style={PANEL_HINT_STYLE}>
                  {example.presets!.find(
                    (preset) => preset.id === state.tracevis.examplePresetRequest?.presetId,
                  )?.description ?? 'Saved view preserved. Choose a preset to replace its layout.'}
                </div>
                <button
                  type="button"
                  style={SIDEBAR_TAB_STYLE}
                  onClick={() =>
                    state.tracevis.applyExamplePreset(
                      example.traceId,
                      state.tracevis.examplePresetRequest?.traceId === example.traceId
                        ? state.tracevis.examplePresetRequest.presetId
                        : example.presets![0]!.id,
                    )
                  }
                >
                  {state.tracevis.examplePresetRequest?.traceId === example.traceId
                    ? 'Reapply preset'
                    : 'Apply default preset'}
                </button>
              </div>
            ))
          : null}
        {activeTab === 'traces' && traceSelectionOverflowCount > 0 ? (
          <div style={OVERFLOW_MESSAGE_STYLE}>
            Only the first {MAX_TRACE_SMALL_MULTIPLES} selected traces render. Deselect{' '}
            {traceSelectionOverflowCount} extra{' '}
            {traceSelectionOverflowCount === 1 ? 'trace' : 'traces'} to compare a different pair.
          </div>
        ) : null}
        {visiblePanels.map((panel) => {
          const isExpanded = expandedPanelIds.includes(panel.id);
          return (
            <TraceCatalogSection
              key={panel.id}
              panel={panel}
              isExpanded={isExpanded}
              onToggle={() =>
                setExpandedPanelIds((current) =>
                  current.includes(panel.id)
                    ? current.filter((panelId) => panelId !== panel.id)
                    : [...current, panel.id],
                )
              }
            />
          );
        })}
      </div>
    </div>
  );
}

/** Renders one full-width sidebar section with a compact disclosure heading. */
function TraceCatalogSection({
  panel,
  isExpanded,
  onToggle,
}: {
  /** Existing panel model whose content and title are preserved. */
  panel: Panel;
  /** Whether the section body is currently visible. */
  isExpanded: boolean;
  /** Toggles only this section while leaving sibling sections mounted. */
  onToggle: () => void;
}) {
  return (
    <section style={SIDEBAR_SECTION_STYLE}>
      <button
        aria-controls={panel.id + '-accordeon-content'}
        aria-expanded={isExpanded}
        disabled={panel.disabled}
        onClick={onToggle}
        style={SIDEBAR_SECTION_HEADING_STYLE}
        type="button"
      >
        <span>{panel.title}</span>
        <span
          aria-hidden="true"
          style={{
            display: 'inline-block',
            transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
            transition: 'transform 120ms ease',
          }}
        >
          ▸
        </span>
      </button>
      <div
        id={panel.id + '-accordeon-content'}
        style={{
          ...SIDEBAR_SECTION_CONTENT_STYLE,
          display: isExpanded ? 'block' : 'none',
        }}
      >
        {panel.keepMounted || isExpanded ? panel.content : null}
      </div>
    </section>
  );
}

/** Returns whether a featured workspace exactly matches the current trace selection. */
function isExampleWorkspaceActive(
  workspace: TracevisExampleWorkspace,
  selectedExampleTraceIds: readonly string[],
  selectedUploadedTraceIds: readonly string[],
): boolean {
  return (
    selectedUploadedTraceIds.length === 0 &&
    workspace.traceIds.length === selectedExampleTraceIds.length &&
    workspace.traceIds.every((traceId) => selectedExampleTraceIds.includes(traceId))
  );
}

/** Returns whether the current exact selection represents the curated local-SQL workspace. */
function isLocalSqlWorkspaceActive(
  selectedExampleTraceIds: readonly string[],
  selectedUploadedTraceIds: readonly string[],
): boolean {
  const workspace = TRACEVIS_EXAMPLE_WORKSPACES.find(
    (candidate) => candidate.feature === 'local-sql',
  );
  return workspace
    ? isExampleWorkspaceActive(workspace, selectedExampleTraceIds, selectedUploadedTraceIds)
    : false;
}

/** Formats one compact capability badge for a featured workspace. */
function formatWorkspaceFeature(feature: TracevisExampleWorkspace['feature']): string {
  if (feature === 'small-multiples') {
    return 'Multi-view';
  }
  if (feature === 'local-sql') {
    return 'SQL';
  }
  return 'Compare';
}

/** Formats one compact trace-catalog statistic with a correctly pluralized label. */
function formatCatalogStat(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

/** Formats byte metadata using compact binary units for catalog tiles. */
function formatByteSize(byteLength: number): string {
  if (byteLength < 1024 * 1024) {
    return `${(byteLength / 1024).toFixed(0)} KiB`;
  }
  return `${(byteLength / (1024 * 1024)).toFixed(1)} MiB`;
}

/** Converts bounded byte progress into a display percentage. */
function getLoadPercent(
  progress: AppState['tracevis']['traceLoadProgressMap'][string] | undefined,
): number | null {
  if (!progress?.totalBytes || progress.loadedBytes === undefined) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round((progress.loadedBytes / progress.totalBytes) * 100)));
}

/** Shows whole elapsed seconds only while one catalog loading row remains mounted. */
function TraceCatalogLoadingElapsedTime({
  startTimestampMs,
}: {
  /** Stable wall-clock timestamp when the visible trace load began. */
  startTimestampMs?: number;
}) {
  const [nowTimestampMs, setNowTimestampMs] = useState(() => Date.now());

  useEffect(() => {
    if (startTimestampMs == null || !Number.isFinite(startTimestampMs)) {
      return;
    }
    setNowTimestampMs(Date.now());
    const intervalId = window.setInterval(() => setNowTimestampMs(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, [startTimestampMs]);

  const elapsedLabel = formatLoadingElapsedTime(startTimestampMs, nowTimestampMs);
  return elapsedLabel ? (
    <span
      aria-hidden="true"
      data-testid="trace-catalog-loading-elapsed-time"
      style={TRACE_LOADING_TIME_STYLE}
    >
      · {elapsedLabel}
    </span>
  ) : null;
}

const PANEL_CONTENT_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  minHeight: '100%',
};

const TRACEVIS_DEMO_APPLICATIONS = [
  {
    id: 'embedded-viewer',
    name: 'Embedded viewer',
    description: 'Minimal application composed from the public React and engine APIs.',
  },
  {
    id: 'live-stream',
    name: 'Live streaming',
    description: 'Incrementally ingest Chrome Trace events without replacing the engine.',
  },
] as const;

const TRACE_LOADING_TIME_STYLE: JSX.CSSProperties = {
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
};

const SIDEBAR_TAB_LIST_STYLE: JSX.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '2px',
  minHeight: '48px',
  padding: '0 14px',
  borderBottom: '1px solid var(--ui-line)',
};

const SIDEBAR_TAB_STYLE: JSX.CSSProperties = {
  flex: '0 0 auto',
  height: '28px',
  padding: '0 10px',
  border: '1px solid transparent',
  borderRadius: '5px',
  background: 'transparent',
  color: 'var(--ui-muted)',
  cursor: 'pointer',
  fontFamily: 'inherit',
  fontSize: '12px',
  fontWeight: 600,
};

const SIDEBAR_ACTIVE_TAB_STYLE: JSX.CSSProperties = {
  background: 'var(--ui-brand-soft)',
  color: 'var(--ui-brand)',
};

const SIDEBAR_BODY_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  padding: '0 0 12px',
};

const SIDEBAR_SECTION_STYLE: JSX.CSSProperties = {
  borderBottom: '1px solid var(--ui-line)',
};

const SIDEBAR_SECTION_HEADING_STYLE: JSX.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  width: '100%',
  minHeight: '40px',
  padding: '0 14px',
  border: 0,
  background: 'transparent',
  color: 'var(--ui-ink)',
  cursor: 'pointer',
  fontFamily: 'inherit',
  fontSize: '12px',
  fontWeight: 700,
  textAlign: 'left',
};

const SIDEBAR_SECTION_CONTENT_STYLE: JSX.CSSProperties = {
  padding: '0 14px 12px',
};

const FILE_INPUT_STYLE: JSX.CSSProperties = {
  width: '100%',
  fontSize: '12px',
};

const PANEL_HINT_STYLE: JSX.CSSProperties = {
  fontSize: '11px',
  opacity: 0.8,
  padding: '10px 14px 0',
};

const SECTION_CONTENT_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
};

const EXAMPLE_TILE_LIST_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  border: '1px solid var(--ui-line)',
  borderRadius: 'var(--ui-control-radius)',
};

const EXAMPLE_TABLE_HEADER_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: '8px',
  alignItems: 'center',
  minHeight: '28px',
  padding: '0 8px',
  borderBottom: '1px solid var(--ui-line)',
  background: 'color-mix(in srgb, var(--ui-line) 35%, transparent)',
  color: 'var(--ui-muted)',
  fontSize: '10px',
  fontWeight: 700,
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
};

const FEATURED_WORKSPACE_SECTION_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
};

const FEATURED_WORKSPACE_INTRO_STYLE: JSX.CSSProperties = {
  fontSize: '11px',
  lineHeight: 1.4,
  opacity: 0.8,
};

const FEATURED_WORKSPACE_LIST_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '6px',
};

const DEMO_APPLICATION_SECTION_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '6px',
  marginTop: '8px',
  paddingTop: '10px',
  borderTop: '1px solid color-mix(in srgb, currentColor 15%, transparent)',
};

const DEMO_APPLICATION_HEADING_STYLE: JSX.CSSProperties = {
  fontSize: '11px',
  fontWeight: 700,
  opacity: 0.8,
};

const FEATURED_WORKSPACE_STYLE: JSX.CSSProperties = {
  background: 'color-mix(in srgb, currentColor 4%, transparent)',
  border: '1px solid color-mix(in srgb, currentColor 18%, transparent)',
  borderRadius: '6px',
  color: 'inherit',
  cursor: 'pointer',
  display: 'flex',
  flexDirection: 'column',
  fontFamily: 'inherit',
  fontSize: '12px',
  padding: '8px',
  textAlign: 'left',
};

const FEATURED_WORKSPACE_ACTIVE_STYLE: JSX.CSSProperties = {
  background: 'color-mix(in srgb, currentColor 12%, transparent)',
  borderColor: 'currentColor',
};

const FEATURED_WORKSPACE_TITLE_STYLE: JSX.CSSProperties = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 700,
  marginTop: '5px',
};

const FEATURED_WORKSPACE_BADGE_STYLE: JSX.CSSProperties = {
  alignSelf: 'flex-start',
  border: '1px solid color-mix(in srgb, currentColor 20%, transparent)',
  borderRadius: '999px',
  fontSize: '10px',
  fontWeight: 600,
  padding: '1px 5px',
  textTransform: 'uppercase',
};

const FEATURED_WORKSPACE_SOURCE_STYLE: JSX.CSSProperties = {
  fontSize: '11px',
  marginTop: '5px',
  opacity: 0.66,
};

const EXAMPLE_TILE_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '16px minmax(0, 1fr)',
  gap: '6px',
  alignItems: 'start',
  border: 0,
  borderBottom: '1px solid var(--ui-line)',
  borderRadius: 0,
  fontSize: '12px',
  padding: '7px 8px',
};

const TRACE_LIST_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
};

const EMPTY_STATE_STYLE: JSX.CSSProperties = {
  fontSize: '12px',
  opacity: 0.8,
};

const TRACE_ROW_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '16px minmax(0, 1fr)',
  gap: '8px',
  alignItems: 'start',
  fontSize: '12px',
  padding: '6px 0',
};

const TRACE_TEXT_STYLE: JSX.CSSProperties = {
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
};

const TRACE_NAME_STYLE: JSX.CSSProperties = {
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

const TRACE_TYPE_STYLE: JSX.CSSProperties = {
  opacity: 0.7,
};

const TRACE_DESCRIPTION_STYLE: JSX.CSSProperties = {
  lineHeight: 1.35,
  marginTop: '5px',
  opacity: 0.86,
};

const TRACE_DETAILS_DISCLOSURE_STYLE: JSX.CSSProperties = {
  gridColumn: '1 / -1',
  marginTop: '5px',
};

const TRACE_DETAILS_SUMMARY_STYLE: JSX.CSSProperties = {
  color: 'var(--ui-brand)',
  cursor: 'pointer',
  fontSize: '11px',
  fontWeight: 600,
  listStylePosition: 'inside',
};

const TRACE_SIZE_STYLE: JSX.CSSProperties = {
  fontVariantNumeric: 'tabular-nums',
  marginTop: '4px',
  opacity: 0.72,
};

const TRACE_LOADING_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
  fontWeight: 600,
  marginTop: '4px',
};

const TRACE_LOADING_ROW_STYLE: JSX.CSSProperties = {
  alignItems: 'center',
  display: 'flex',
  gap: '6px',
};

const TRACE_PROGRESS_TRACK_STYLE: JSX.CSSProperties = {
  background: 'color-mix(in srgb, currentColor 15%, transparent)',
  borderRadius: '999px',
  display: 'block',
  height: '3px',
  overflow: 'hidden',
  width: '100%',
};

const TRACE_PROGRESS_FILL_STYLE: JSX.CSSProperties = {
  background: 'currentColor',
  display: 'block',
  height: '100%',
  transition: 'width 160ms ease-out',
};

const TRACE_SOURCE_LINK_STYLE: JSX.CSSProperties = {
  marginTop: '3px',
};

const TRACE_STATS_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '2px 8px',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  lineHeight: 1.35,
  marginTop: '4px',
  opacity: 0.82,
};

const OVERFLOW_MESSAGE_STYLE: JSX.CSSProperties = {
  fontSize: '11px',
  fontWeight: 600,
  opacity: 0.9,
  padding: '10px 14px 0',
};
