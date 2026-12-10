import {
  ComponentProps,
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  getTraceSpanDescendants as buildTraceSpanDescendants,
  formatTimeMs,
  formatTS,
  getDependencyDurationMs,
} from '../../../../../trace';
import { getTraceSpanBadgeStyleForRef } from '../../../../utils/trace-span-badge-style';
import { Badge } from '../../../ui';
import { TraceSpanNameBadge } from '../trace-span-name-badge';
import { TraceSpanCommPill } from './trace-span-card-comm-pill';
import {
  buildTraceSpanCardConfiguration,
  TraceSpanCardConfiguration,
} from './trace-span-card-configuration';
import {
  TraceSpanCrossProcessDependencies,
  TraceSpanCrossProcessDependenciesHorizontal,
} from './trace-span-card-cross-dependencies';
import { TraceSpanChildrenTab } from './trace-span-card-tab-children';
import { TraceSpanDependenciesTab } from './trace-span-card-tab-dependencies';
import { TraceSpanHistogramsTab } from './trace-span-card-tab-histogram';
import {
  TraceSpanExternalSpanIdValue,
  TraceSpanSpanDataTab,
} from './trace-span-card-tab-span-data';
import { TraceSpanTimingsTab } from './trace-span-card-tab-timings';
import {
  TRACE_BLOCK_CARD_EMPTY_TAB_CLASS,
  TRACE_BLOCK_CARD_TAB_LABELS,
  TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX,
} from './trace-span-card-types';
import { TraceSpanInspectorVisibilityBadge } from './trace-span-inspector-visibility';

import type {
  SpanRef,
  TraceCardSpan,
  TraceDependency,
  TraceGraph,
  TraceLabels,
  TraceLayout,
  TracePath,
  TraceSpanCardDescendantResult,
  TraceSpanCardParentChainEntry,
  TraceSpanId,
  TraceStyle,
  TraceVisSettings,
} from '../../../../../trace';
import type { QueryStatus } from '../../../query-status';
import type { TraceSpanDoubleClickAction } from '../trace-span-name-badge';
import type {
  TraceSpanCardCustomTab,
  TraceSpanCardTab,
  TraceSpanCardTabId,
  TraceSpanCardTabOptions,
  TraceSpanDependencyMetricColumn,
  TraceSpanTableSpanVisibilityControl,
} from './trace-span-card-types';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react';

export { TraceSpanCrossProcessDependencies };
export { TraceSpanExternalSpanIdValue } from './trace-span-card-tab-span-data';
export type { TraceSpanExternalSpanIdValueProps } from './trace-span-card-tab-span-data';
export type { TraceSpanDoubleClickAction };
const TRACE_BLOCK_CHILDREN_TRAVERSAL_BUDGET = 1000;
/** Descendant rows resolved synchronously for the first Children-tab paint. */
const TRACE_BLOCK_CHILDREN_INITIAL_RESULT_LIMIT = 100;
/** Additional descendant rows resolved after each explicit reveal action. */
const TRACE_BLOCK_CHILDREN_RESULT_LIMIT_INCREMENT = 100;

/**
 * Props for the main TraceSpanCard surface.
 */
export type TraceSpanCardProps = {
  /** Exact span ref to render. */
  spanRef: SpanRef;
  /** Filtered graph wrapper used for related dependency and child lookups. */
  traceGraph: Readonly<TraceGraph>;
  /** Current rendered layout used to distinguish folded spans from filtered spans. */
  traceLayout?: Readonly<TraceLayout> | null;
  /** Optional compact app-owned action buttons displayed alongside the span name. */
  inspectorActions?: ReactNode;
  /** Trace labels supplied by the owning view. */
  traceLabels: TraceLabels;
  /** Trace style used for block badges and accents. */
  traceStyle: TraceStyle;
  /** Active visualization settings used for timing summaries and formatting. */
  traceSettings: TraceVisSettings;
  /** Optional tab and dependency-display overrides from the owning view. */
  tabOptions?: TraceSpanCardTabOptions;
  /** Optional caller-owned traversal controls rendered in a Traversal tab. */
  traversalContent?: ReactNode;
  /** Optional caller-owned tabs rendered after built-in TraceSpanCard tabs. */
  customTabs?: readonly TraceSpanCardCustomTab[];
  /** Whether the card should expose interactive tabs and tab-level controls. */
  interactive?: boolean;
  /** Whether the interactive card should fill the available parent height. */
  fillAvailableHeight?: boolean;
  /** Preserve visited tab subtrees until selection changes. Defaults to false. */
  retainVisitedTabs?: boolean;
  /** Optional caller-selected interactive tab restored ahead of localStorage state. */
  selectedTab?: TraceSpanCardTabId;
  /** Callback fired when the active interactive tab changes. */
  onSelectedTabChange?: (selectedTab: TraceSpanCardTabId) => void;
  /** Optional localStorage key used to persist the selected interactive tab. */
  selectedTabStorageKey?: string;
  /** Optional tab-body height override used by the Span Inspector shell. */
  tabBodyHeightPx?: number;
  /** Highlighted paths relevant to this block. */
  paths?: TracePath[];
  /** Callback when a rank in the cross-rank summary is clicked. */
  onRankClick?: (rankNum: number) => void;
  /** Callback when a cross-rank navigation action requests a target block. */
  onNavigateToBlock?: (spanId: TraceSpanId, rankNum: number) => void;
  /** Callback when a block badge is clicked for the exact span ref. */
  onSpanClick?: (spanRef: SpanRef) => void;
  /** Callback when a block badge is double-clicked for the exact span ref. */
  onSpanDoubleClick?: (spanRef: SpanRef, action: TraceSpanDoubleClickAction) => void;
  /** Callback when dependency hover should highlight exact span refs. */
  onBlockHover?: (spanRef: SpanRef | null) => void;
  /** Optional rank query statuses used by the cross-rank summary. */
  rankQueryStatusMap?: Readonly<Record<string, QueryStatus | undefined>>;
};

/**
 * Render the primary TraceSpanCard, including the header, summary, tabs, and cross-rank footer.
 */
export function TraceSpanCard(props: TraceSpanCardProps) {
  const tabBodyHeightPx = props.tabBodyHeightPx ?? TRACE_SPAN_CARD_STANDARD_TAB_HEIGHT_PX;
  const hasTraversalContent = Boolean(props.traversalContent);
  const configuration = useMemo(
    () =>
      buildTraceSpanCardConfiguration({
        spanRef: props.spanRef,
        traceGraph: props.traceGraph,
        traceLabels: props.traceLabels,
        traceSettings: props.traceSettings,
        interactive: props.interactive,
        tabOptions: props.tabOptions,
        hasTraversalContent,
      }),
    [
      props.spanRef,
      props.traceGraph,
      props.interactive,
      props.tabOptions,
      hasTraversalContent,
      props.traceLabels,
      props.traceSettings,
    ],
  );
  const badgeStyle = useMemo(
    () =>
      getTraceSpanBadgeStyleForRef(
        props.traceGraph,
        configuration.span.spanRef,
        props.traceSettings,
        props.traceStyle.colorScheme,
      ),
    [
      configuration.span.spanRef,
      props.traceGraph,
      props.traceSettings,
      props.traceStyle.colorScheme,
    ],
  );
  const [selectedDependencyDurationTimingKeys, setSelectedDependencyDurationTimingKeys] = useState<
    readonly [string, string]
  >(() => configuration.defaultDependencyDurationTimingKeys);
  useEffect(() => {
    setSelectedDependencyDurationTimingKeys((currentTimingKeys) =>
      resolveTraceSpanDependencyDurationTimingKeys({
        currentTimingKeys,
        defaultTimingKeys: configuration.defaultDependencyDurationTimingKeys,
        availableTimingKeys: configuration.dependencyDurationTimingKeys,
      }),
    );
  }, [
    configuration.defaultDependencyDurationTimingKeys,
    configuration.dependencyDurationTimingKeys,
  ]);
  const handleDependencyDurationTimingKeyChange = useCallback(
    (columnIndex: 0 | 1, timingKey: string) => {
      setSelectedDependencyDurationTimingKeys((currentTimingKeys) => {
        if (currentTimingKeys[columnIndex] === timingKey) {
          return currentTimingKeys;
        }
        return columnIndex === 0
          ? [timingKey, currentTimingKeys[1]]
          : [currentTimingKeys[0], timingKey];
      });
    },
    [],
  );
  const dependencyMetricColumns = useMemo(
    () =>
      getTraceSpanDependencyMetricColumns({
        dependencyMetric: configuration.tabOptions.dependencyMetric,
        selectedDurationTimingKeys: selectedDependencyDurationTimingKeys,
        durationTimingOptions: configuration.dependencyDurationTimingKeys,
        interactive: Boolean(props.interactive),
        onDurationTimingKeyChange: handleDependencyDurationTimingKeyChange,
      }),
    [
      configuration.dependencyDurationTimingKeys,
      configuration.tabOptions.dependencyMetric,
      handleDependencyDurationTimingKeyChange,
      props.interactive,
      selectedDependencyDurationTimingKeys,
    ],
  );
  const getDependencyBadgeStyle = useCallback(
    (targetSpan: TraceCardSpan): CSSProperties =>
      getTraceSpanBadgeStyleForRef(
        props.traceGraph,
        targetSpan.spanRef,
        props.traceSettings,
        props.traceStyle.colorScheme,
      ),
    [props.traceGraph, props.traceSettings, props.traceStyle.colorScheme],
  );
  const getDependencyMetricValues = useCallback(
    (params: TraceSpanDependencyMetricValueParams): string[] =>
      getTraceSpanDependencyMetricValues({
        span: params.span,
        dependency: params.dependency,
        rowKind: params.rowKind,
        metricColumns: dependencyMetricColumns,
        activeTimingKey: configuration.activeTimingKey,
      }),
    [configuration.activeTimingKey, dependencyMetricColumns],
  );
  const childrenDescendants = useRef<{
    spanRef: SpanRef | null;
    traceGraph: Readonly<TraceGraph> | null;
    limit: number;
    raw: TraceSpanCardDescendantResult | null;
    visible: TraceSpanCardDescendantResult | null;
  }>({
    spanRef: null,
    traceGraph: null,
    limit: TRACE_BLOCK_CHILDREN_INITIAL_RESULT_LIMIT,
    raw: null,
    visible: null,
  });
  const [childrenResultLimitState, setChildrenResultLimitState] = useState<{
    /** Span ref that owns the retained descendant result limit. */
    spanRef: SpanRef;
    /** Current bounded descendant result limit requested by the card. */
    limit: number;
  }>(() => ({
    spanRef: configuration.span.spanRef,
    limit: TRACE_BLOCK_CHILDREN_INITIAL_RESULT_LIMIT,
  }));
  const childrenResultLimit =
    childrenResultLimitState.spanRef === configuration.span.spanRef
      ? childrenResultLimitState.limit
      : TRACE_BLOCK_CHILDREN_INITIAL_RESULT_LIMIT;
  if (
    childrenDescendants.current.spanRef !== configuration.span.spanRef ||
    childrenDescendants.current.traceGraph !== props.traceGraph ||
    childrenDescendants.current.limit !== childrenResultLimit
  ) {
    childrenDescendants.current = {
      spanRef: configuration.span.spanRef,
      traceGraph: props.traceGraph,
      limit: childrenResultLimit,
      raw: null,
      visible: null,
    };
  }
  const getTraceSpanDescendants = useCallback<TraceSpanChildrenResultLoader>(
    (params) => {
      if (!childrenDescendants.current.raw) {
        childrenDescendants.current.raw = buildTraceSpanDescendants(
          props.traceGraph,
          configuration.span.spanRef,
          {
            includeHidden: true,
            limit: childrenResultLimit,
            computeExactTruncatedCount: false,
            maxTraversalNodes: TRACE_BLOCK_CHILDREN_TRAVERSAL_BUDGET,
          },
        );
      }

      if (params.includeHidden) {
        return childrenDescendants.current.raw;
      }

      if (!childrenDescendants.current.visible) {
        childrenDescendants.current.visible = filterHiddenTraceSpanDescendants(
          childrenDescendants.current.raw,
        );
      }
      return childrenDescendants.current.visible;
    },
    [childrenResultLimit, configuration.span.spanRef, props.traceGraph],
  );
  const showMoreChildren = useCallback(() => {
    setChildrenResultLimitState({
      spanRef: configuration.span.spanRef,
      limit: Math.min(
        childrenResultLimit + TRACE_BLOCK_CHILDREN_RESULT_LIMIT_INCREMENT,
        TRACE_BLOCK_CHILDREN_TRAVERSAL_BUDGET,
      ),
    });
  }, [childrenResultLimit, configuration.span.spanRef]);
  const visibleInitialTabIds = useMemo<TraceSpanCardTabId[]>(
    () =>
      insertTraceSpanCustomTabIds({
        builtInTabIds: configuration.availableTabs.filter((tab) => tab !== 'all'),
        customTabs: props.customTabs,
      }),
    [configuration.availableTabs, props.customTabs],
  );
  const defaultInteractiveTab = visibleInitialTabIds[0] ?? null;
  const preferredDefaultInteractiveTab = visibleInitialTabIds.includes('dependencies')
    ? 'dependencies'
    : defaultInteractiveTab;
  const initialTabSelection = getInitialTraceSpanTabSelection({
    availableTabs: visibleInitialTabIds,
    defaultTab: preferredDefaultInteractiveTab,
    selectedTab: props.selectedTab,
    storageKey: props.selectedTabStorageKey,
  });
  const [selectedInteractiveTab, setSelectedInteractiveTab] = useState<TraceSpanCardTabId | null>(
    () => initialTabSelection.selectedTab,
  );
  const showFilteredSpansByDefault = props.interactive !== false;
  const [showHiddenParents, setShowHiddenParents] = useState<boolean>(
    () => showFilteredSpansByDefault && initialTabSelection.showHiddenParents,
  );
  const [showHiddenChildren, setShowHiddenChildren] = useState<boolean>(
    () => showFilteredSpansByDefault,
  );
  const [showHiddenOutgoingDependencies, setShowHiddenOutgoingDependencies] = useState<boolean>(
    () => showFilteredSpansByDefault,
  );
  const tabDefinitions = useMemo(
    () =>
      createTraceSpanTabDefinitions({
        configuration,
        showHiddenParents,
        showHiddenChildren,
        showHiddenOutgoingDependencies,
        traceGraph: props.traceGraph,
        interactive: props.interactive,
        dependencyMetricColumns,
        getDependencyBadgeStyle,
        getDependencyMetricValues,
        getTraceSpanDescendants,
        onSpanClick: props.onSpanClick,
        onSpanDoubleClick: props.onSpanDoubleClick,
        onBlockHover: props.onBlockHover,
        onRankClick: props.onRankClick,
        onNavigateToBlock: props.onNavigateToBlock,
        rankQueryStatusMap: props.rankQueryStatusMap,
        traversalContent: props.traversalContent,
        customTabs: props.customTabs,
        traceStyle: props.traceStyle,
        tabBodyHeightPx,
        onShowHiddenParentsChange: setShowHiddenParents,
        onShowHiddenChildrenChange: setShowHiddenChildren,
        onShowHiddenOutgoingDependenciesChange: setShowHiddenOutgoingDependencies,
        onShowMoreChildren:
          childrenResultLimit < TRACE_BLOCK_CHILDREN_TRAVERSAL_BUDGET
            ? showMoreChildren
            : undefined,
      }),
    [
      configuration,
      showHiddenChildren,
      showHiddenOutgoingDependencies,
      showHiddenParents,
      props.traceGraph,
      props.interactive,
      dependencyMetricColumns,
      getDependencyBadgeStyle,
      getDependencyMetricValues,
      getTraceSpanDescendants,
      props.onSpanClick,
      props.onSpanDoubleClick,
      props.onBlockHover,
      props.onRankClick,
      props.onNavigateToBlock,
      props.rankQueryStatusMap,
      props.traversalContent,
      props.customTabs,
      props.traceStyle,
      tabBodyHeightPx,
      showHiddenParents,
      showHiddenChildren,
      showMoreChildren,
    ],
  );
  const availableTabs = useMemo(
    () => tabDefinitions.filter((definition) => definition.isAvailable),
    [tabDefinitions],
  );
  const availableTabIds = useMemo(
    () => tabDefinitions.filter((definition) => definition.isAvailable).map((tab) => tab.id),
    [tabDefinitions],
  );
  const defaultTabFromDefinitions = availableTabIds[0] ?? null;
  const preferredAvailableTab = availableTabIds.includes('dependencies')
    ? 'dependencies'
    : defaultTabFromDefinitions;
  const selectedInteractiveTabIsAvailable =
    selectedInteractiveTab != null && availableTabIds.includes(selectedInteractiveTab);
  const activeTabDefinition =
    availableTabs.find((definition) => definition.id === selectedInteractiveTab) ?? null;
  const dependencyTabDefinition = tabDefinitions.find(
    (definition) => definition.id === 'dependencies',
  );
  useEffect(() => {
    const nextSelection = getInitialTraceSpanTabSelection({
      availableTabs: availableTabIds,
      defaultTab: preferredAvailableTab,
      selectedTab: props.selectedTab,
      storageKey: props.selectedTabStorageKey,
    });
    // Resizing can recreate tab definitions without changing their ids, while a controlled tab
    // click changes local state before the parent publishes its new prop. Reconcile only when the
    // incoming prop or selection availability changes so the two states cannot overwrite each other.
    if (props.selectedTab != null) {
      setSelectedInteractiveTab((currentTab) =>
        currentTab === nextSelection.selectedTab ? currentTab : nextSelection.selectedTab,
      );
      return;
    }
    if (selectedInteractiveTabIsAvailable) {
      return;
    }

    setShowHiddenParents(showFilteredSpansByDefault && nextSelection.showHiddenParents);
    setSelectedInteractiveTab(nextSelection.selectedTab);
  }, [
    availableTabIds,
    preferredAvailableTab,
    props.selectedTab,
    props.selectedTabStorageKey,
    selectedInteractiveTabIsAvailable,
    showFilteredSpansByDefault,
  ]);

  useEffect(() => {
    persistTraceSpanTabSelection({
      selectedTab: selectedInteractiveTab,
      storageKey: props.selectedTabStorageKey,
    });
  }, [props.selectedTabStorageKey, selectedInteractiveTab]);

  useEffect(() => {
    if (selectedInteractiveTab != null) {
      props.onSelectedTabChange?.(selectedInteractiveTab);
    }
  }, [props.onSelectedTabChange, selectedInteractiveTab]);

  const viewProps = {
    configuration,
    traceGraph: props.traceGraph,
    badgeStyle,
    colorScheme: props.traceStyle.colorScheme,
    timezone: props.traceSettings.timezone,
    onSpanClick: props.onSpanClick,
    onSpanDoubleClick: props.onSpanDoubleClick,
    fillAvailableHeight: props.fillAvailableHeight,
  } satisfies TraceSpanCardViewProps;

  return props.interactive ? (
    <TraceSpanCardInteractiveView
      {...viewProps}
      retainVisitedTabs={props.retainVisitedTabs}
      availableTabs={availableTabs}
      selectedInteractiveTab={selectedInteractiveTab}
      activeTabDefinition={activeTabDefinition}
      onSelectedTabChange={setSelectedInteractiveTab}
      traceLayout={props.traceLayout}
      inspectorActions={props.inspectorActions}
    />
  ) : (
    <TraceSpanCardStaticView
      {...viewProps}
      dependencyTabDefinition={dependencyTabDefinition}
      onRankClick={props.onRankClick}
      onNavigateToBlock={props.onNavigateToBlock}
      rankQueryStatusMap={props.rankQueryStatusMap}
    />
  );
}

/** Props shared by the static hover and interactive inspector card views. */
type TraceSpanCardViewProps = {
  /** Prepared card configuration for the current span. */
  configuration: TraceSpanCardConfiguration;
  /** Current graph used by shared badge primitives. */
  traceGraph: Readonly<TraceGraph>;
  /** Precomputed badge style for the current span. */
  badgeStyle: CSSProperties;
  /** Active trace color scheme used by the main span badge. */
  colorScheme: TraceStyle['colorScheme'];
  /** Optional timezone used for wall-clock formatting. */
  timezone?: string;
  /** Callback when the main span badge is clicked. */
  onSpanClick?: (spanRef: SpanRef) => void;
  /** Callback when the main span badge is double-clicked. */
  onSpanDoubleClick?: (spanRef: SpanRef, action: TraceSpanDoubleClickAction) => void;
  /** Whether the interactive card should fill the available parent height. */
  fillAvailableHeight?: boolean;
};

/** Props needed only by the interactive selected-span inspector view. */
type TraceSpanCardInteractiveViewProps = TraceSpanCardViewProps & {
  /** Host-owned policy for retaining local state in visited tabs. */
  retainVisitedTabs?: boolean;
  /** Current rendered layout used to explain the selected span's rendered visibility. */
  traceLayout?: Readonly<TraceLayout> | null;
  /** Optional compact app-owned action buttons shown beside the inspected span name. */
  inspectorActions?: ReactNode;
  /** Available tab definitions rendered by the inspector. */
  availableTabs: TraceSpanCardTabDefinition[];
  /** Currently selected inspector tab id. */
  selectedInteractiveTab: TraceSpanCardTabId | null;
  /** Currently selected inspector tab definition. */
  activeTabDefinition: TraceSpanCardTabDefinition | null;
  /** Callback fired when the inspector selects another tab. */
  onSelectedTabChange: (tab: TraceSpanCardTabId) => void;
};

/** Props needed only by the passive hover-card view. */
type TraceSpanCardStaticViewProps = TraceSpanCardViewProps & {
  /** Dependency tab reused as the optional static hover table. */
  dependencyTabDefinition: TraceSpanCardTabDefinition | undefined;
  /** Callback when a rank in the cross-rank summary is clicked. */
  onRankClick?: (rankNum: number) => void;
  /** Callback when cross-rank navigation requests a target span. */
  onNavigateToBlock?: (spanId: TraceSpanId, rankNum: number) => void;
  /** Optional rank query statuses used by the cross-rank summary. */
  rankQueryStatusMap?: Readonly<Record<string, QueryStatus | undefined>>;
};

/** Render the selected-span inspector without static hover-card conditionals. */
export function TraceSpanCardInteractiveView(props: TraceSpanCardInteractiveViewProps) {
  return (
    <div
      data-testid="trace-span-card-interactive"
      className={`min-w-0 w-full bg-[var(--ui-surface)] text-foreground text-narrow ${
        props.fillAvailableHeight ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden' : ''
      }`}
    >
      <TraceSpanCardHeader {...props} presentation={INTERACTIVE_HEADER_PRESENTATION} />
      {props.configuration.spanTimings ? (
        <div>
          <TraceSpanCardSummary
            configuration={props.configuration}
            timezone={props.timezone}
            presentation={INTERACTIVE_SUMMARY_PRESENTATION}
          />
        </div>
      ) : (
        <TraceSpanCardSummary
          configuration={props.configuration}
          timezone={props.timezone}
          presentation={INTERACTIVE_SUMMARY_PRESENTATION}
        />
      )}
      {props.activeTabDefinition ? (
        <TraceSpanCardSectionButtons
          key={String(props.configuration.span.spanRef)}
          retainVisitedSections={props.retainVisitedTabs}
          sections={props.availableTabs}
          selectedSection={props.selectedInteractiveTab}
          onSectionChange={props.onSelectedTabChange}
          activeContent={props.retainVisitedTabs ? null : props.activeTabDefinition.render()}
          fillAvailableHeight={props.fillAvailableHeight}
        />
      ) : null}
    </div>
  );
}

/** Render the passive hover card without interactive inspector conditionals. */
export function TraceSpanCardStaticView(props: TraceSpanCardStaticViewProps) {
  const { configuration } = props;
  return (
    <div className="w-fit max-w-[calc(100vw-1rem)] overflow-hidden rounded-md border border-border bg-background/95 text-foreground shadow-lg leading-tight">
      <TraceSpanCardHeader {...props} presentation={STATIC_HEADER_PRESENTATION} />
      <TraceSpanCardSummary
        configuration={configuration}
        timezone={props.timezone}
        presentation={STATIC_SUMMARY_PRESENTATION}
      />
      {configuration.tabOptions.showHoverDependencyTable &&
      props.dependencyTabDefinition?.isAvailable ? (
        props.dependencyTabDefinition.render()
      ) : configuration.tabOptions.showHoverDependencyTable ? (
        <div className="text-[11px] text-muted-foreground">
          {configuration.traceLabels.spanLabel} has no parents
        </div>
      ) : null}
      {configuration.hasCommBytes || configuration.operation ? (
        <div className="mt-1 px-2.5 pb-1">
          <TraceSpanCrossRankSection configuration={configuration} />
        </div>
      ) : null}
      {configuration.tabOptions.showCrossProcessDependencies &&
      configuration.endpointsWithDeps.length > 0 ? (
        <TraceSpanCrossProcessDependenciesHorizontal
          endpointsWithDeps={configuration.endpointsWithDeps}
          endpointCount={configuration.endpointDependencyCount}
          onRankClick={props.onRankClick}
          onNavigateToBlock={props.onNavigateToBlock}
          interactive={false}
          rankQueryStatusMap={props.rankQueryStatusMap}
          currentSpanId={configuration.span.spanId}
          traceLabels={configuration.traceLabels}
        />
      ) : null}
    </div>
  );
}

/** Removes filtered child rows from a raw descendant list while preserving row metadata. */
function filterHiddenTraceSpanDescendants(
  descendants: TraceSpanCardDescendantResult,
): TraceSpanCardDescendantResult {
  return {
    ...descendants,
    entries: descendants.entries.filter((entry) => !entry.childSpan.isFiltered),
  };
}

/**
 * Props for the header section at the top of the card.
 */
type TraceSpanCardHeaderProps = {
  /** Prepared card configuration for the current block. */
  configuration: TraceSpanCardConfiguration;
  /** Current graph used as the source of truth for header badge filter state. */
  traceGraph: Readonly<TraceGraph>;
  /** Current rendered layout used to explain the selected span's rendered visibility. */
  traceLayout?: Readonly<TraceLayout> | null;
  /** Precomputed badge style for the current block. */
  badgeStyle: CSSProperties;
  /** View-specific labels and classes used by the shared header primitive. */
  presentation: TraceSpanCardHeaderPresentation;
  /** Optional compact app-owned action buttons shown beside the inspected span name. */
  inspectorActions?: ReactNode;
  /** Callback when the main block badge is clicked. */
  onSpanClick?: (spanRef: SpanRef) => void;
  /** Callback when the main block badge is double-clicked. */
  onSpanDoubleClick?: (spanRef: SpanRef, action: TraceSpanDoubleClickAction) => void;
  /** Active trace color scheme used by the block badge. */
  colorScheme: TraceStyle['colorScheme'];
};

/** View-specific presentation values consumed by the shared card header. */
type TraceSpanCardHeaderPresentation = {
  /** Whether the badge should expose interactive behavior. */
  interactive: boolean;
  /** Class names for the title row. */
  titleClassName: string;
  /** Class names for the details container. */
  detailClassName: string;
  /** Class names for each detail row. */
  detailRowClassName: string;
  /** Class names for detail values. */
  detailValueClassName: string;
  /** Class names for detail labels. */
  detailLabelClassName: string;
  /** Whether to render the external span id when it exists. */
  showExternalSpanId: boolean;
  /** Optional class names applied to the main span badge. */
  badgeClassName?: string;
  /** Optional class names applied around the title and details. */
  contentClassName?: string;
};

const TRACE_SPAN_CARD_NAME_BADGE_RADIUS_CLASS_NAME = 'rounded';

const INTERACTIVE_HEADER_PRESENTATION: TraceSpanCardHeaderPresentation = {
  interactive: true,
  titleClassName: 'flex min-w-0 flex-1 flex-wrap items-center gap-1 text-xs font-medium',
  detailClassName: 'flex flex-wrap items-center gap-x-3 gap-y-0.5 px-2.5 py-1 text-xs font-normal',
  detailRowClassName:
    'flex min-h-4 max-w-full shrink-0 items-center justify-start gap-1.5 overflow-hidden',
  detailValueClassName: 'min-w-0 truncate text-xs font-semibold text-foreground',
  detailLabelClassName: 'text-xs capitalize text-muted-foreground',
  showExternalSpanId: true,
  badgeClassName: TRACE_SPAN_CARD_NAME_BADGE_RADIUS_CLASS_NAME,
};

const STATIC_HEADER_PRESENTATION: TraceSpanCardHeaderPresentation = {
  interactive: false,
  titleClassName:
    'flex flex-wrap items-center gap-1 border-b border-border px-2.5 py-1.5 text-[11px] font-medium',
  detailClassName:
    'flex flex-wrap items-center gap-x-3 gap-y-0.5 px-2.5 py-1 text-[11px] font-normal',
  detailRowClassName:
    'flex min-h-4 max-w-full shrink-0 items-center justify-start gap-1.5 overflow-hidden',
  detailValueClassName: 'min-w-0 truncate text-xs font-semibold text-foreground',
  detailLabelClassName: 'text-xs capitalize text-muted-foreground',
  showExternalSpanId: false,
  badgeClassName: TRACE_SPAN_CARD_NAME_BADGE_RADIUS_CLASS_NAME,
};

/**
 * Render the title, block badge, process/thread labels, and optional block id row.
 */
function TraceSpanCardHeader(props: TraceSpanCardHeaderProps) {
  const { configuration, presentation } = props;
  const spanLabel = configuration.traceLabels.spanLabel;
  const titleLabel = configuration.isAggregatedSpan ? `Aggregated ${spanLabel}` : spanLabel;
  const headerBadge = configuration.tabOptions.renderSpanHeaderBadge?.({
    spanRef: configuration.span.spanRef,
    traceGraph: props.traceGraph,
  });

  return (
    <div
      data-tracevis-component={presentation.interactive ? 'trace-span-card-context' : undefined}
      data-testid={presentation.interactive ? 'trace-span-card-context' : undefined}
    >
      <div className={presentation.contentClassName}>
        <div
          data-tracevis-component="trace-span-card-title-row"
          data-testid="trace-span-card-title-row"
          className={
            presentation.interactive
              ? 'flex items-start justify-between gap-2 border-b border-border px-2.5 py-1.5'
              : ''
          }
        >
          <div
            className={presentation.titleClassName}
            data-tracevis-component="trace-span-card-title-content"
            data-testid="trace-span-card-title-content"
          >
            <div className="capitalize">{titleLabel}</div>
            <TraceSpanNameBadge
              appearance="context"
              traceGraph={props.traceGraph}
              spanRef={props.configuration.span.spanRef}
              span={props.configuration.span}
              colorScheme={props.colorScheme}
              interactive={presentation.interactive}
              onSpanClick={props.onSpanClick}
              onSpanDoubleClick={props.onSpanDoubleClick}
              style={props.badgeStyle}
              className={presentation.badgeClassName}
            />
            {headerBadge}
            {presentation.interactive ? (
              <TraceSpanInspectorVisibilityBadge
                spanRef={configuration.span.spanRef}
                traceGraph={props.traceGraph}
                traceLayout={props.traceLayout}
              />
            ) : null}
            {presentation.interactive && (configuration.hasCommBytes || configuration.operation) ? (
              <span className="rounded bg-[var(--ui-brand-soft)] px-1.5 py-0.5 text-xs text-[var(--ui-brand)]">
                COMM
              </span>
            ) : null}
            {props.configuration.aggregateParticipantsLabel && (
              <span className="font-normal text-muted-foreground">
                {props.configuration.aggregateParticipantsLabel}
              </span>
            )}
          </div>
          {presentation.interactive && props.inspectorActions ? (
            <div
              data-tracevis-component="trace-span-card-context-actions"
              data-testid="trace-span-card-context-actions"
              className="shrink-0"
            >
              {props.inspectorActions}
            </div>
          ) : null}
        </div>
        <div
          data-tracevis-component="trace-span-card-details"
          data-testid="trace-span-card-details"
          className={presentation.detailClassName}
        >
          <div className={presentation.detailRowClassName}>
            <span className={presentation.detailLabelClassName}>
              {configuration.traceLabels.processLabel}{' '}
            </span>
            <span
              data-testid="trace-span-card-process-value"
              className={presentation.detailValueClassName}
            >
              {configuration.processName}
            </span>
          </div>
          <div className={presentation.detailRowClassName}>
            <span className={presentation.detailLabelClassName}>
              {configuration.traceLabels.threadLabel}{' '}
            </span>
            <span
              data-testid="trace-span-card-thread-value"
              className={presentation.detailValueClassName}
            >
              {configuration.streamLabel}
            </span>
          </div>
          {configuration.externalSpanId &&
          (presentation.showExternalSpanId || configuration.tabOptions.showHoverExternalSpanId) ? (
            <div className={presentation.detailRowClassName}>
              <span className="text-muted-foreground">ID </span>
              <span
                data-testid="trace-span-card-external-id-value"
                className={`inspector-span-id font-mono ${presentation.detailValueClassName}`}
              >
                <TraceSpanExternalSpanIdValue value={configuration.externalSpanId} />
              </span>
            </div>
          ) : presentation.interactive ? (
            <div className={presentation.detailRowClassName}>
              <span className="text-muted-foreground">ID </span>
              <span
                className="inspector-span-id min-w-0 truncate font-mono text-xs font-semibold"
                title={String(configuration.span.spanId)}
              >
                {String(configuration.span.spanId)}
              </span>
            </div>
          ) : null}
          {configuration.headerMetadata ? (
            <div className={`min-w-0 max-w-full ${presentation.detailRowClassName}`}>
              <span className={`shrink-0 ${presentation.detailLabelClassName}`}>
                {configuration.headerMetadata.label.toLowerCase()}{' '}
              </span>
              <span
                data-testid="trace-span-card-metadata-value"
                className={`min-w-0 truncate ${presentation.detailValueClassName}`}
                title={configuration.headerMetadata.value}
              >
                {configuration.headerMetadata.value}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Props for the compact summary row beneath the card header.
 */
type TraceSpanCardSummaryProps = {
  /** Prepared card configuration containing the active timing and labels. */
  configuration: TraceSpanCardConfiguration;
  /** Optional timezone used for wall-clock formatting. */
  timezone?: string;
  /** View-specific labels and classes used by the shared summary primitive. */
  presentation: TraceSpanCardSummaryPresentation;
};

/** View-specific presentation values consumed by the shared timing summary. */
type TraceSpanCardSummaryPresentation = {
  /** Class names for the summary container. */
  containerClassName: string;
  /** Class names for the active timing label. */
  activeTimingClassName?: string;
  /** Visible relative-start label. */
  startLabel: string;
};

const INTERACTIVE_SUMMARY_PRESENTATION: TraceSpanCardSummaryPresentation = {
  containerClassName:
    'flex flex-wrap items-center gap-2 border-t border-border px-2.5 py-1 text-xs text-muted-foreground',
  activeTimingClassName: 'capitalize',
  startLabel: 'start',
};

const STATIC_SUMMARY_PRESENTATION: TraceSpanCardSummaryPresentation = {
  containerClassName:
    'flex flex-wrap items-center gap-2 border-t border-border px-2.5 py-1 text-[11px] text-muted-foreground',
  activeTimingClassName: 'capitalize',
  startLabel: 'Start',
};

/**
 * Render the compact timing summary shown above the tab content.
 */
function TraceSpanCardSummary(props: TraceSpanCardSummaryProps) {
  if (
    props.presentation === INTERACTIVE_SUMMARY_PRESENTATION &&
    !props.configuration.isAggregatedSpan
  ) {
    const fields = [
      ['Timing', props.configuration.activeTimingKey],
      ['Duration', props.configuration.blockTiming.durationMsAsString],
      [
        'Trace start',
        formatTimeMs(props.configuration.relativeStartTimeMs, { space: false, roundDigits: 3 }),
      ],
      [
        'Timestamp',
        formatTS(new Date(props.configuration.blockTiming.startTimeMs), props.timezone, 3),
      ],
    ];
    return (
      <div data-testid="trace-span-card-summary" className="inspector-timing-grid">
        {fields.map(([label, value]) => (
          <div key={label}>
            <span className="text-[10px] text-muted-foreground">{label}</span>
            <strong
              className={`text-xs font-semibold ${label === 'Timing' ? '' : 'font-mono'}`}
              title={value}
            >
              {value}
            </strong>
          </div>
        ))}
      </div>
    );
  }
  if (props.configuration.isAggregatedSpan) {
    const aggregatedDurationSummary = props.configuration.aggregatedDurationSummary;
    return (
      <div data-testid="trace-span-card-summary" className={props.presentation.containerClassName}>
        {aggregatedDurationSummary?.envelopeTiming ? (
          <TraceSpanDurationSummaryMetric
            label="Envelope duration"
            timing={aggregatedDurationSummary.envelopeTiming}
          />
        ) : null}
        {aggregatedDurationSummary?.representativeTiming &&
        aggregatedDurationSummary.representativeTimingKey ? (
          <TraceSpanDurationSummaryMetric
            label={`${formatTraceSpanTimingMetricLabel(aggregatedDurationSummary.representativeTimingKey)} duration`}
            timing={aggregatedDurationSummary.representativeTiming}
          />
        ) : null}
        <span>
          Start Time:{' '}
          <span className="text-foreground">
            {formatTimeMs(props.configuration.relativeStartTimeMs, {
              space: false,
              roundDigits: 3,
            })}
          </span>
        </span>
        <span className={`${props.presentation.activeTimingClassName ?? ''} text-foreground`}>
          {props.configuration.activeTimingKey}
        </span>
        <span>{formatTS(props.configuration.blockTiming.startTimeMs, props.timezone)}</span>
      </div>
    );
  }

  return (
    <div data-testid="trace-span-card-summary" className={props.presentation.containerClassName}>
      <span className={props.presentation.activeTimingClassName}>
        {props.configuration.activeTimingKey}
      </span>
      <b className="font-bold text-foreground">
        {props.configuration.blockTiming.durationMsAsString}
      </b>
      <span>
        {props.presentation.startLabel}{' '}
        <b className="font-bold text-foreground">
          {formatTimeMs(props.configuration.relativeStartTimeMs, {
            space: false,
            roundDigits: 3,
          })}
        </b>
      </span>
      <span>
        {formatTS(new Date(props.configuration.blockTiming.startTimeMs), props.timezone, 3)}
      </span>
    </div>
  );
}

/**
 * Render one labeled duration metric in the aggregated span summary.
 */
function TraceSpanDurationSummaryMetric(props: {
  /** Visible metric label preceding the duration value. */
  label: string;
  /** Timing whose duration should be displayed. */
  timing: TraceSpanCardConfiguration['blockTiming'];
}) {
  return (
    <span>
      {props.label}:{' '}
      <span className="text-foreground">
        {props.timing.durationMsAsString ||
          formatTimeMs(props.timing.durationMs, { space: false, roundDigits: 3 })}
      </span>
    </span>
  );
}

/**
 * Props for the cross-rank communication metadata section.
 */
type TraceSpanCrossRankSectionProps = {
  /** Prepared card configuration for the current block. */
  configuration: TraceSpanCardConfiguration;
};

/**
 * Render the communication metadata shown with the cross-rank table.
 */
function TraceSpanCrossRankSection(props: TraceSpanCrossRankSectionProps): ReactNode {
  const { configuration } = props;

  if (!configuration.hasCommBytes && !configuration.operation) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {configuration.hasCommBytes ? (
        <TraceSpanCommPill
          traceLabels={configuration.traceLabels}
          operation={configuration.operation}
          processCount={configuration.endpointDependencyCount + 1}
          durationMs={configuration.blockTiming.durationMs}
          recvBytes={
            typeof configuration.recvBytes === 'number' && configuration.recvBytes >= 0
              ? configuration.recvBytes
              : null
          }
          sendBytes={
            typeof configuration.sendBytes === 'number' && configuration.sendBytes >= 0
              ? configuration.sendBytes
              : null
          }
        />
      ) : (
        <>
          <Badge variant="outline" className="my-px rounded-xl py-px text-foreground">
            COMM OP &nbsp;<b>{configuration.operation}</b>&nbsp;
          </Badge>
          {configuration.endpointDependencyCount > 0 && (
            <Badge variant="outline" className="my-px rounded-xl py-px text-foreground">
              # {configuration.traceLabels.processLabelPlural}:{' '}
              <b>{configuration.endpointDependencyCount + 1}</b>
            </Badge>
          )}
          {configuration.topology && (
            <Badge variant="outline" className="my-px rounded-xl py-px text-foreground">
              <b>{configuration.topology}</b>&nbsp;
            </Badge>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Props for the interactive inspector section button group.
 */
type TraceSpanCardSectionButtonsProps = {
  /** Ordered section definitions currently available for the card. */
  sections: TraceSpanCardTabDefinition[];
  /** Currently selected interactive section. */
  selectedSection: TraceSpanCardTabId | null;
  /** Callback when the selected interactive section changes. */
  onSectionChange: (section: TraceSpanCardTabId) => void;
  /** Content controlled by the currently selected section tab. */
  activeContent: ReactNode;
  /** Lazily mount sections on first visit and preserve their state until this card unmounts. */
  retainVisitedSections?: boolean;
  /** Whether the active section should fill the remaining card height. */
  fillAvailableHeight?: boolean;
};

/**
 * Render a compact segmented button group when more than one inspector section is available.
 */
export function TraceSpanCardSectionButtons(props: TraceSpanCardSectionButtonsProps) {
  const sectionIdPrefix = useId();
  const requestedSectionIndex = props.sections.findIndex(
    (section) => section.id === props.selectedSection,
  );
  const selectedSectionIndex = requestedSectionIndex >= 0 ? requestedSectionIndex : 0;
  const selectedSectionId = props.sections[selectedSectionIndex]?.id ?? null;

  // Reconcile a missing or stale selection after the available tabs change so the parent content,
  // selected button, and tabpanel labelling converge on the first available section.
  useEffect(() => {
    if (selectedSectionId && props.selectedSection !== selectedSectionId) {
      props.onSectionChange(selectedSectionId);
    }
  }, [props.onSectionChange, props.selectedSection, selectedSectionId]);

  const showSectionTabs = props.sections.length > 1;
  const panelId = `${sectionIdPrefix}-panel`;
  const selectedTabId = `${sectionIdPrefix}-tab-${selectedSectionIndex}`;

  return (
    <div
      className={props.fillAvailableHeight ? 'flex min-h-0 flex-1 flex-col' : undefined}
      data-tracevis-component="trace-span-card-sections"
      data-testid="trace-span-card-sections"
    >
      {showSectionTabs ? (
        <div
          data-tracevis-component="trace-span-card-section-scroller"
          data-testid="trace-span-card-section-scroller"
          className="ui-scrollbar ui-scrollbar-compact-x overflow-x-auto px-2 py-1"
        >
          <div
            aria-label="Inspector sections"
            className="inline-flex min-w-max flex-nowrap gap-0.5 rounded-md bg-[var(--ui-brand-soft)] p-0.5"
            role="tablist"
          >
            {props.sections.map((section, sectionIndex) => {
              const isSelectedSection = section.id === selectedSectionId;
              const tabId = `${sectionIdPrefix}-tab-${sectionIndex}`;

              return (
                <button
                  key={section.id}
                  id={tabId}
                  type="button"
                  aria-controls={panelId}
                  aria-selected={isSelectedSection}
                  className={`shrink-0 appearance-none whitespace-nowrap rounded-sm border-0 px-1.5 py-0.5 text-xs font-medium leading-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                    isSelectedSection
                      ? 'bg-[var(--ui-brand)] text-primary-foreground shadow-sm ring-1 ring-[var(--ui-brand)]'
                      : 'bg-transparent text-[var(--ui-brand)] hover:bg-[var(--ui-surface)] hover:text-[var(--ui-brand)]'
                  }`}
                  data-state={isSelectedSection ? 'active' : 'inactive'}
                  role="tab"
                  tabIndex={isSelectedSection ? 0 : -1}
                  onClick={() => props.onSectionChange(section.id)}
                  onKeyDown={(event) =>
                    handleTraceSpanCardSectionKeyDown({
                      event,
                      sectionIndex,
                      sections: props.sections,
                      onSectionChange: props.onSectionChange,
                    })
                  }
                >
                  {section.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <div
        id={panelId}
        aria-labelledby={showSectionTabs ? selectedTabId : undefined}
        role={showSectionTabs ? 'tabpanel' : undefined}
        className={
          props.fillAvailableHeight
            ? 'flex min-h-0 flex-1 flex-col [&>[data-testid=trace-span-card-tab-body]]:min-h-0 [&>[data-testid=trace-span-card-tab-body]]:flex-1'
            : undefined
        }
      >
        {props.retainVisitedSections
          ? props.sections.map((section) => (
              <RetainedInspectorSection
                key={section.id}
                active={section.id === selectedSectionId}
                renderContent={section.render}
                fillAvailableHeight={props.fillAvailableHeight}
              />
            ))
          : props.activeContent}
      </div>
    </div>
  );
}

/** Keeps only visited tab subtrees mounted; hidden tabs retain local state without taking space. */
function RetainedInspectorSection({
  active,
  renderContent,
  fillAvailableHeight,
}: {
  active: boolean;
  renderContent: () => ReactNode;
  fillAvailableHeight?: boolean;
}) {
  const [visited, setVisited] = useState(active);
  // This bounded UI flag stores no trace data and resets with the selected-span card key.
  if (active && !visited) setVisited(true);
  return (
    <div
      hidden={!active}
      style={active ? undefined : { display: 'none' }}
      className={
        fillAvailableHeight
          ? 'flex min-h-0 flex-1 flex-col [&>[data-testid=trace-span-card-tab-body]]:min-h-0 [&>[data-testid=trace-span-card-tab-body]]:flex-1'
          : undefined
      }
    >
      {active || visited ? renderContent() : null}
    </div>
  );
}

/** Parameters for moving focus and selection within the inspector section tablist. */
type TraceSpanCardSectionKeyDownParams = {
  /** Keyboard event emitted by the focused section tab. */
  event: ReactKeyboardEvent<HTMLButtonElement>;
  /** Index of the currently focused section tab. */
  sectionIndex: number;
  /** Ordered section definitions represented by the tablist. */
  sections: TraceSpanCardTabDefinition[];
  /** Callback used to select the keyboard navigation target. */
  onSectionChange: (section: TraceSpanCardTabId) => void;
};

/** Moves section selection and focus with standard tablist arrow, Home, and End keys. */
function handleTraceSpanCardSectionKeyDown(params: TraceSpanCardSectionKeyDownParams): void {
  let nextSectionIndex: number;
  switch (params.event.key) {
    case 'ArrowLeft':
      nextSectionIndex =
        (params.sectionIndex - 1 + params.sections.length) % params.sections.length;
      break;
    case 'ArrowRight':
      nextSectionIndex = (params.sectionIndex + 1) % params.sections.length;
      break;
    case 'Home':
      nextSectionIndex = 0;
      break;
    case 'End':
      nextSectionIndex = params.sections.length - 1;
      break;
    default:
      return;
  }

  const nextSection = params.sections[nextSectionIndex];
  if (!nextSection) {
    return;
  }

  params.event.preventDefault();
  params.onSectionChange(nextSection.id);
  params.event.currentTarget.parentElement
    ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    [nextSectionIndex]?.focus();
}

type TraceSpanCombinedDependencySectionProps = {
  /** Visible section title shown above one dependency table. */
  title: string;
  /** Section body rendered below the heading row. */
  children: ReactNode;
};

/**
 * Render one labeled section inside the combined All tab.
 */
function TraceSpanCombinedDependencySection(
  props: TraceSpanCombinedDependencySectionProps,
): ReactNode {
  return (
    <section className="space-y-1">
      <div className="text-xs font-medium text-muted-foreground">{props.title}</div>
      {props.children}
    </section>
  );
}

/**
 * Shared parameters for building dependency tab props.
 */
type TraceSpanDependencyTabPropsBuilderParams = {
  /** Prepared card configuration for the current block. */
  configuration: TraceSpanCardConfiguration;
  /** Dependency rows to render for the current visibility mode. */
  dependencies: TraceSpanCardConfiguration['inDependencies'];
  /** Total directional dependency count before card row capping. */
  dependencyCount: number;
  /** Whether directional dependency rows were capped before card render. */
  dependenciesTruncated: boolean;
  /** Directional peer span rendered by each dependency row. */
  direction: 'incoming' | 'outgoing';
  /** Filtered graph wrapper used by the dependency table. */
  traceGraph: Readonly<TraceGraph>;
  /** Parent-chain rows visible in the table. */
  parentChain: readonly TraceSpanCardParentChainEntry[];
  /** Whether the dependency table should be interactive. */
  interactive?: boolean;
  /** Leading metric columns rendered by dependency-style tables. */
  dependencyMetricColumns: readonly TraceSpanDependencyMetricColumn[];
  /** Optional filtered-span selector rendered in the span column header. */
  spanVisibilityControl?: TraceSpanTableSpanVisibilityControl | null;
  /** Optional label enabling one compact row filter above the dependency table. */
  filterLabel?: string | null;
  /** Callback used to compute dependency badge styles. */
  getDependencyBadgeStyle: (dependencySpan: TraceCardSpan) => CSSProperties;
  /** Callback used to compute the leading metric cells for dependency rows. */
  getDependencyMetricValues: (params: TraceSpanDependencyMetricValueParams) => string[];
  /** Active trace style for dependency badges. */
  traceStyle: TraceStyle;
  /** Callback when a dependency-target span is clicked. */
  onSpanClick?: (spanRef: SpanRef) => void;
  /** Callback when a dependency-target span is double-clicked. */
  onSpanDoubleClick?: (spanRef: SpanRef, action: TraceSpanDoubleClickAction) => void;
  /** Callback when dependency hover should highlight exact span refs. */
  onBlockHover?: (spanRef: SpanRef | null) => void;
};

type TraceSpanChildrenResultLoaderParams = {
  /** Whether filtered spans should be included in descendants. */
  includeHidden: boolean;
};

type TraceSpanChildrenResultLoader = (
  params: TraceSpanChildrenResultLoaderParams,
) => TraceSpanCardDescendantResult;

/**
 * Parameters for computing the leading dependency-table metric cell.
 */
type TraceSpanDependencyMetricValueParams = {
  /** Span whose duration or dependency wait should be shown. */
  span: TraceCardSpan;
  /** Dependency associated with the row, when the row represents an edge. */
  dependency: TraceDependency | null;
  /** Logical row kind used to choose the metric source. */
  rowKind: 'dependency' | 'parent' | 'child';
};

/**
 * Parameters for creating the complete tab registry for one card render.
 */
type TraceSpanTabDefinitionFactoryParams = {
  /** Prepared card configuration for the current block. */
  configuration: TraceSpanCardConfiguration;
  /** Filtered graph wrapper used by the dependency and child tabs. */
  traceGraph: Readonly<TraceGraph>;
  /** Whether the card should render interactive dependency tables. */
  interactive?: boolean;
  /** Leading metric columns rendered by dependency-style tables. */
  dependencyMetricColumns: readonly TraceSpanDependencyMetricColumn[];
  /** Callback used to compute dependency badge styles. */
  getDependencyBadgeStyle: (dependencySpan: TraceCardSpan) => CSSProperties;
  /** Callback used to compute the leading metric cells for dependency rows. */
  getDependencyMetricValues: (params: TraceSpanDependencyMetricValueParams) => string[];
  /** Active trace style for dependency badges. */
  traceStyle: TraceStyle;
  /** Whether to include hidden parent rows in the parents tab. */
  showHiddenParents: boolean;
  /** Whether to include hidden child rows in the children tab. */
  showHiddenChildren: boolean;
  /** Whether to include hidden outgoing rows in the outgoing dependency tab. */
  showHiddenOutgoingDependencies: boolean;
  /** Callback when the parents hidden-rows toggle changes. */
  onShowHiddenParentsChange: (showHidden: boolean) => void;
  /** Callback when the children hidden-rows toggle changes. */
  onShowHiddenChildrenChange: (showHidden: boolean) => void;
  /** Callback that asks the card to resolve the next bounded descendant page. */
  onShowMoreChildren?: () => void;
  /** Callback when the outgoing hidden-rows toggle changes. */
  onShowHiddenOutgoingDependenciesChange: (showHidden: boolean) => void;
  /** Callback used to resolve descendants for the current block. */
  getTraceSpanDescendants: TraceSpanChildrenResultLoader;
  /** Callback when a dependency-target span is clicked. */
  onSpanClick?: (spanRef: SpanRef) => void;
  /** Callback when a dependency-target span is double-clicked. */
  onSpanDoubleClick?: (spanRef: SpanRef, action: TraceSpanDoubleClickAction) => void;
  /** Callback when dependency hover should highlight exact span refs. */
  onBlockHover?: (spanRef: SpanRef | null) => void;
  /** Callback when a rank in the cross-rank tab is clicked. */
  onRankClick?: (rankNum: number) => void;
  /** Callback when cross-rank navigation requests a target block. */
  onNavigateToBlock?: (spanId: TraceSpanId, rankNum: number) => void;
  /** Optional rank query statuses used by the cross-rank tab. */
  rankQueryStatusMap?: Readonly<Record<string, QueryStatus | undefined>>;
  /** Optional caller-owned traversal controls rendered in a Traversal tab. */
  traversalContent?: ReactNode;
  /** Optional caller-owned tabs rendered after built-in tabs. */
  customTabs?: readonly TraceSpanCardCustomTab[];
  /** Resolved tab-body height shared across all interactive tab panes. */
  tabBodyHeightPx: number;
};

/**
 * Props for the shared fixed-height tab-body wrapper.
 */
type TraceSpanCardTabBodyProps = {
  /** Exact tab-body height in pixels. */
  heightPx: number;
  /** Optional extra classes applied to the tab wrapper. */
  className?: string;
  /** Tab content rendered inside the fixed-height wrapper. */
  children: ReactNode;
};

/**
 * One tab entry in the card-local tab registry.
 */
type TraceSpanCardTabDefinition = {
  /** Stable tab id. */
  id: TraceSpanCardTabId;
  /** Visible tab label. */
  label: string;
  /** Whether the tab is currently available. */
  isAvailable: boolean;
  /** Render function for the tab body or non-interactive fallback. */
  render: () => ReactNode;
};

/**
 * Render the shared fixed-height wrapper used by interactive TraceSpanCard tabs.
 */
function TraceSpanCardTabBody(props: TraceSpanCardTabBodyProps): ReactNode {
  return (
    <div
      data-tracevis-component="trace-span-card-tab-body"
      data-testid="trace-span-card-tab-body"
      className={props.className ? `overflow-hidden ${props.className}` : 'overflow-hidden'}
      style={{ height: `${props.heightPx}px` }}
    >
      {props.children}
    </div>
  );
}

/**
 * Build the same-process dependency tab props for one of the two parent/dependency surfaces.
 */
function getTraceSpanDependencyTabProps(
  params: TraceSpanDependencyTabPropsBuilderParams,
): ComponentProps<typeof TraceSpanDependenciesTab> {
  const onDependencyClick = (targetSpanRef: SpanRef) => params.onSpanClick?.(targetSpanRef);

  return {
    dependencies: params.dependencies,
    dependencyCount: params.dependencyCount,
    dependenciesTruncated: params.dependenciesTruncated,
    direction: params.direction,
    currentSpan: params.configuration.span,
    parentChain: params.parentChain,
    parentIndexBySpanRef: params.configuration.parentIndexBySpanRef,
    metricColumns: params.dependencyMetricColumns,
    spanVisibilityControl: params.spanVisibilityControl,
    filterLabel: params.filterLabel,
    getMetricValues: (metricParams) =>
      params.getDependencyMetricValues({
        span: metricParams.span,
        dependency: metricParams.dependency,
        rowKind: metricParams.rowKind,
      }),
    getDependencyBadgeStyle: params.getDependencyBadgeStyle,
    interactive: params.interactive,
    onSpanClick: params.onSpanClick,
    onSpanDoubleClick: params.onSpanDoubleClick,
    onBlockHover: params.onBlockHover,
    onDependencyClick,
    traceLabels: params.configuration.traceLabels,
    traceStyle: params.traceStyle,
  };
}

/**
 * Build the optional filtered-span selector state for one dependency-style table.
 */
function getTraceSpanTableSpanVisibilityControl(params: {
  /** Whether the surrounding card should render interactive controls. */
  interactive?: boolean;
  /** Whether filtered spans are currently included in the table rows. */
  showHiddenSpans: boolean;
  /** Callback fired when the table visibility selector changes. */
  onShowHiddenSpansChange: (showHiddenSpans: boolean) => void;
}): TraceSpanTableSpanVisibilityControl | null {
  return params.interactive
    ? {
        showHiddenSpans: params.showHiddenSpans,
        onShowHiddenSpansChange: params.onShowHiddenSpansChange,
      }
    : null;
}

/**
 * Build the tab registry used for both the interactive tab strip and the fallback rendering path.
 */
function createTraceSpanTabDefinitions(
  params: TraceSpanTabDefinitionFactoryParams,
): TraceSpanCardTabDefinition[] {
  const parentSpanVisibilityControl = getTraceSpanTableSpanVisibilityControl({
    interactive: params.interactive,
    showHiddenSpans: params.showHiddenParents,
    onShowHiddenSpansChange: params.onShowHiddenParentsChange,
  });
  const outgoingSpanVisibilityControl = getTraceSpanTableSpanVisibilityControl({
    interactive: params.interactive,
    showHiddenSpans: params.showHiddenOutgoingDependencies,
    onShowHiddenSpansChange: params.onShowHiddenOutgoingDependenciesChange,
  });
  const childSpanVisibilityControl = getTraceSpanTableSpanVisibilityControl({
    interactive: params.interactive,
    showHiddenSpans: params.showHiddenChildren,
    onShowHiddenSpansChange: params.onShowHiddenChildrenChange,
  });
  const parentFilterLabel =
    params.interactive && params.configuration.tabOptions.dependencyLabel === 'Parents'
      ? getTraceSpanTableFilterLabel(params.configuration.tabOptions.dependencyLabel)
      : null;
  /** Builds incoming dependency props only when an active tab renders that table. */
  const getIncomingDependencyTabProps = (includeHidden: boolean) =>
    getTraceSpanDependencyTabProps({
      configuration: params.configuration,
      dependencies: includeHidden
        ? params.configuration.fullInDependencies
        : params.configuration.inDependencies,
      dependencyCount: includeHidden
        ? params.configuration.fullInDependencyCount
        : params.configuration.inDependencyCount,
      dependenciesTruncated: includeHidden
        ? params.configuration.fullInDependenciesTruncated
        : params.configuration.inDependenciesTruncated,
      direction: 'incoming',
      parentChain: includeHidden
        ? params.configuration.fullParentChain
        : params.configuration.visibleParentChain,
      traceGraph: params.traceGraph,
      interactive: params.interactive,
      dependencyMetricColumns: params.dependencyMetricColumns,
      spanVisibilityControl: parentSpanVisibilityControl,
      filterLabel: parentFilterLabel,
      getDependencyBadgeStyle: params.getDependencyBadgeStyle,
      getDependencyMetricValues: params.getDependencyMetricValues,
      traceStyle: params.traceStyle,
      onSpanClick: params.onSpanClick,
      onSpanDoubleClick: params.onSpanDoubleClick,
      onBlockHover: params.onBlockHover,
    });
  /** Builds outgoing dependency props only when an active tab renders that table. */
  const getOutgoingDependencyTabProps = (includeHidden: boolean) =>
    getTraceSpanDependencyTabProps({
      configuration: params.configuration,
      dependencies: includeHidden
        ? params.configuration.fullOutDependencies
        : params.configuration.outDependencies,
      dependencyCount: includeHidden
        ? params.configuration.fullOutDependencyCount
        : params.configuration.outDependencyCount,
      dependenciesTruncated: includeHidden
        ? params.configuration.fullOutDependenciesTruncated
        : params.configuration.outDependenciesTruncated,
      direction: 'outgoing',
      parentChain: [],
      traceGraph: params.traceGraph,
      interactive: params.interactive,
      dependencyMetricColumns: params.dependencyMetricColumns,
      spanVisibilityControl: outgoingSpanVisibilityControl,
      getDependencyBadgeStyle: params.getDependencyBadgeStyle,
      getDependencyMetricValues: params.getDependencyMetricValues,
      traceStyle: params.traceStyle,
      onSpanClick: params.onSpanClick,
      onSpanDoubleClick: params.onSpanDoubleClick,
      onBlockHover: params.onBlockHover,
    });

  const builtInTabs: TraceSpanCardTabDefinition[] = [
    {
      id: 'all',
      label: getTraceSpanTabLabel(params.configuration, 'all'),
      isAvailable: params.configuration.tabAvailability['all'],
      render: () => {
        const descendants = params.getTraceSpanDescendants({
          includeHidden: params.showHiddenChildren,
        });
        return (
          <TraceSpanCardTabBody
            heightPx={params.tabBodyHeightPx}
            className="space-y-3 overflow-y-auto"
          >
            <TraceSpanCombinedDependencySection
              title={params.configuration.tabOptions.dependencyLabel}
            >
              {params.configuration.hasDependencyTab ? (
                <TraceSpanDependenciesTab
                  key={params.configuration.span.spanRef}
                  {...getIncomingDependencyTabProps(params.showHiddenParents)}
                  scrollable={false}
                />
              ) : (
                <div className="text-[11px] text-muted-foreground">
                  {params.configuration.traceLabels.spanLabel} has no parents
                </div>
              )}
            </TraceSpanCombinedDependencySection>
            <TraceSpanCombinedDependencySection title={TRACE_BLOCK_CARD_TAB_LABELS['children']}>
              {descendants.entries.length > 0 ? (
                <TraceSpanChildrenTab
                  key={params.configuration.span.spanRef}
                  descendants={descendants}
                  currentSpan={params.configuration.span}
                  metricColumns={params.dependencyMetricColumns}
                  spanVisibilityControl={childSpanVisibilityControl}
                  getMetricValues={(metricParams) =>
                    params.getDependencyMetricValues({
                      span: metricParams.span,
                      dependency: metricParams.dependency,
                      rowKind: 'child',
                    })
                  }
                  getDependencyBadgeStyle={params.getDependencyBadgeStyle}
                  onSpanClick={params.onSpanClick}
                  onSpanDoubleClick={params.onSpanDoubleClick}
                  onBlockHover={params.onBlockHover}
                  traceLabels={params.configuration.traceLabels}
                  traceStyle={params.traceStyle}
                  scrollable={false}
                  onShowMore={params.onShowMoreChildren}
                />
              ) : (
                <div className="text-xs text-muted-foreground">
                  {params.configuration.traceLabels.spanLabel} has no children
                </div>
              )}
            </TraceSpanCombinedDependencySection>
          </TraceSpanCardTabBody>
        );
      },
    },
    {
      id: 'dependencies',
      label: getTraceSpanTabLabel(params.configuration, 'dependencies'),
      isAvailable: params.configuration.tabAvailability['dependencies'],
      render: () =>
        params.configuration.hasDependencyTab ? (
          params.interactive ? (
            <TraceSpanCardTabBody heightPx={params.tabBodyHeightPx} className="flex flex-col">
              <TraceSpanDependenciesTab
                key={params.configuration.span.spanRef}
                {...getIncomingDependencyTabProps(params.showHiddenParents)}
              />
            </TraceSpanCardTabBody>
          ) : (
            <TraceSpanDependenciesTab
              key={params.configuration.span.spanRef}
              {...getIncomingDependencyTabProps(params.showHiddenParents)}
              scrollable={false}
            />
          )
        ) : (
          renderTraceSpanTabEmptyState(
            `${params.configuration.traceLabels.spanLabel} has no parents`,
            params.tabBodyHeightPx,
          )
        ),
    },
    {
      id: 'outgoing-dependencies',
      label: getTraceSpanTabLabel(params.configuration, 'outgoing-dependencies'),
      isAvailable: params.configuration.tabAvailability['outgoing-dependencies'],
      render: () =>
        params.configuration.hasOutgoingDependencyTab ? (
          <TraceSpanCardTabBody heightPx={params.tabBodyHeightPx} className="flex flex-col">
            <TraceSpanDependenciesTab
              key={params.configuration.span.spanRef}
              {...getOutgoingDependencyTabProps(params.showHiddenOutgoingDependencies)}
            />
          </TraceSpanCardTabBody>
        ) : (
          renderTraceSpanTabEmptyState(
            `${params.configuration.traceLabels.spanLabel} has no outgoing dependencies`,
            params.tabBodyHeightPx,
          )
        ),
    },
    {
      id: 'cross-rank',
      label: getTraceSpanTabLabel(params.configuration, 'cross-rank'),
      isAvailable: params.configuration.tabAvailability['cross-rank'],
      render: () => (
        <TraceSpanCardTabBody
          heightPx={params.tabBodyHeightPx}
          className="flex flex-col gap-2 overflow-hidden"
        >
          <TraceSpanCrossRankSection configuration={params.configuration} />
          <div
            data-testid="trace-span-card-cross-rank-table"
            className="min-h-0 flex-1 overflow-auto"
          >
            {params.configuration.endpointsWithDeps.length > 0 ? (
              <TraceSpanCrossProcessDependenciesHorizontal
                endpointsWithDeps={params.configuration.endpointsWithDeps}
                endpointCount={params.configuration.endpointDependencyCount}
                onRankClick={params.onRankClick}
                onNavigateToBlock={params.onNavigateToBlock}
                interactive={params.interactive}
                rankQueryStatusMap={params.rankQueryStatusMap}
                currentSpanId={params.configuration.span.spanId}
                traceLabels={params.configuration.traceLabels}
              />
            ) : (
              <div className={TRACE_BLOCK_CARD_EMPTY_TAB_CLASS}>
                {params.configuration.traceLabels.spanLabel} has no cross-rank endpoints
              </div>
            )}
          </div>
        </TraceSpanCardTabBody>
      ),
    },
    {
      id: 'traversal',
      label: getTraceSpanTabLabel(params.configuration, 'traversal'),
      isAvailable: params.configuration.tabAvailability['traversal'],
      render: () =>
        params.traversalContent ? (
          // The traversal tab is a caller-owned slot so OSS traces.gl can host domain-specific
          // controls without depending on any particular trace backend or API client.
          <TraceSpanCardTabBody
            heightPx={params.tabBodyHeightPx}
            className="flex flex-col overflow-hidden"
          >
            {params.traversalContent}
          </TraceSpanCardTabBody>
        ) : (
          renderTraceSpanTabEmptyState(
            `${params.configuration.traceLabels.spanLabel} has no traversal controls`,
            params.tabBodyHeightPx,
          )
        ),
    },
    {
      id: 'children',
      label: getTraceSpanTabLabel(params.configuration, 'children'),
      isAvailable: params.configuration.tabAvailability['children'],
      render: () => {
        const descendants = params.getTraceSpanDescendants({
          includeHidden: params.showHiddenChildren,
        });
        return descendants.entries.length > 0 ? (
          <TraceSpanCardTabBody heightPx={params.tabBodyHeightPx} className="flex flex-col">
            <TraceSpanChildrenTab
              key={params.configuration.span.spanRef}
              descendants={descendants}
              currentSpan={params.configuration.span}
              metricColumns={params.dependencyMetricColumns}
              spanVisibilityControl={childSpanVisibilityControl}
              getMetricValues={(metricParams) =>
                params.getDependencyMetricValues({
                  span: metricParams.span,
                  dependency: metricParams.dependency,
                  rowKind: 'child',
                })
              }
              getDependencyBadgeStyle={params.getDependencyBadgeStyle}
              onSpanClick={params.onSpanClick}
              onSpanDoubleClick={params.onSpanDoubleClick}
              onBlockHover={params.onBlockHover}
              traceLabels={params.configuration.traceLabels}
              traceStyle={params.traceStyle}
              onShowMore={params.onShowMoreChildren}
            />
          </TraceSpanCardTabBody>
        ) : (
          renderTraceSpanTabEmptyState(
            `${params.configuration.traceLabels.spanLabel} has no children`,
            params.tabBodyHeightPx,
          )
        );
      },
    },
    {
      id: 'histogram',
      label: getTraceSpanTabLabel(params.configuration, 'histogram'),
      isAvailable: params.configuration.tabAvailability['histogram'],
      render: () =>
        params.configuration.histogramSpecs.length > 0 ? (
          <TraceSpanCardTabBody heightPx={params.tabBodyHeightPx}>
            <TraceSpanHistogramsTab
              histograms={params.configuration.histogramSpecs}
              interactive={params.interactive}
            />
          </TraceSpanCardTabBody>
        ) : (
          renderTraceSpanTabEmptyState(
            `${params.configuration.traceLabels.spanLabel} has no histogram data`,
            params.tabBodyHeightPx,
          )
        ),
    },
    {
      id: 'timings',
      label: getTraceSpanTabLabel(params.configuration, 'timings'),
      isAvailable: params.configuration.tabAvailability['timings'],
      render: () =>
        params.configuration.spanTimings ? (
          <TraceSpanCardTabBody heightPx={params.tabBodyHeightPx}>
            <TraceSpanTimingsTab
              timings={params.configuration.spanTimings}
              highlightedColumnIndexes={
                params.configuration.highlightedTimingColumnIndex >= 0
                  ? [params.configuration.highlightedTimingColumnIndex]
                  : undefined
              }
            />
          </TraceSpanCardTabBody>
        ) : (
          renderTraceSpanTabEmptyState(
            params.configuration.tabOptions.timingsEmptyMessage ||
              `${params.configuration.traceLabels.spanLabel} has no aggregated timings`,
            params.tabBodyHeightPx,
          )
        ),
    },
    {
      id: 'span-data',
      label: getTraceSpanTabLabel(params.configuration, 'span-data'),
      isAvailable: params.configuration.tabAvailability['span-data'],
      render: () =>
        params.configuration.userDataRows.length > 0 ? (
          <TraceSpanCardTabBody heightPx={params.tabBodyHeightPx}>
            <TraceSpanSpanDataTab rows={params.configuration.userDataRows} />
          </TraceSpanCardTabBody>
        ) : (
          renderTraceSpanTabEmptyState(
            `${params.configuration.traceLabels.spanLabel} has no span data`,
            params.tabBodyHeightPx,
          )
        ),
    },
  ];

  // Keep the combined dependency surface hidden so app-level custom tabs keep the inspector compact.
  const visibleBuiltInTabs = builtInTabs.filter((tab) => tab.id !== 'all');

  const customTabDefinitions = (params.customTabs ?? []).map((tab) => ({
    id: tab.id,
    label: tab.label,
    isAvailable: tab.isAvailable ?? true,
    render: () => (
      <TraceSpanCardTabBody
        heightPx={Math.max(params.tabBodyHeightPx, tab.minimumBodyHeightPx ?? 0)}
        className="flex flex-col overflow-hidden"
      >
        {tab.content}
      </TraceSpanCardTabBody>
    ),
  }));

  return insertTraceSpanCustomTabDefinitions({
    builtInTabs: visibleBuiltInTabs,
    customTabs: params.customTabs,
    customTabDefinitions,
  });
}

/**
 * Inserts available caller-owned tab ids at their requested positions in the built-in tab order.
 */
function insertTraceSpanCustomTabIds(params: {
  /** Built-in tab ids already filtered for visibility. */
  builtInTabIds: readonly TraceSpanCardTabId[];
  /** Caller-owned tabs that may request an insertion point. */
  customTabs?: readonly TraceSpanCardCustomTab[];
}): TraceSpanCardTabId[] {
  const tabIds = [...params.builtInTabIds];
  for (const customTab of params.customTabs ?? []) {
    if (customTab.isAvailable === false) {
      continue;
    }
    insertTraceSpanCustomTabItem({
      items: tabIds,
      item: customTab.id,
      insertBeforeTabId: customTab.insertBeforeTabId,
      getId: (tabId) => tabId,
    });
  }
  return tabIds;
}

/**
 * Inserts caller-owned tab definitions at their requested positions in the built-in tab order.
 */
function insertTraceSpanCustomTabDefinitions(params: {
  /** Built-in tab definitions already filtered for visibility. */
  builtInTabs: readonly TraceSpanCardTabDefinition[];
  /** Caller-owned tabs that may request an insertion point. */
  customTabs?: readonly TraceSpanCardCustomTab[];
  /** Renderable tab definitions derived from `customTabs` in matching order. */
  customTabDefinitions: readonly TraceSpanCardTabDefinition[];
}): TraceSpanCardTabDefinition[] {
  const tabDefinitions = [...params.builtInTabs];
  for (const [index, customTabDefinition] of params.customTabDefinitions.entries()) {
    const customTab = params.customTabs?.[index];
    insertTraceSpanCustomTabItem({
      items: tabDefinitions,
      item: customTabDefinition,
      insertBeforeTabId: customTab?.insertBeforeTabId,
      getId: (definition) => definition.id,
    });
  }
  return tabDefinitions;
}

/**
 * Inserts one custom tab item before its requested tab id, or appends it when no target exists.
 */
function insertTraceSpanCustomTabItem<T>(params: {
  /** Mutable tab item list being assembled for render order. */
  items: T[];
  /** Item to insert into the tab list. */
  item: T;
  /** Optional tab id before which the item should be inserted. */
  insertBeforeTabId: TraceSpanCardTabId | undefined;
  /** Returns the stable tab id for one existing item. */
  getId: (item: T) => TraceSpanCardTabId;
}): void {
  const insertIndex = params.insertBeforeTabId
    ? params.items.findIndex((item) => params.getId(item) === params.insertBeforeTabId)
    : -1;
  if (insertIndex === -1) {
    params.items.push(params.item);
    return;
  }
  params.items.splice(insertIndex, 0, params.item);
}

/**
 * Resolve the visible tab label, including caller-provided dependency tab overrides.
 */
function getTraceSpanTabLabel(
  configuration: TraceSpanCardConfiguration,
  tab: TraceSpanCardTab,
): string {
  if (tab === 'dependencies') {
    return configuration.tabOptions.dependencyLabel;
  }
  if (tab === 'outgoing-dependencies') {
    return configuration.tabOptions.outgoingDependencyLabel;
  }
  if (tab === 'children') return configuration.tabOptions.childrenLabel;
  return TRACE_BLOCK_CARD_TAB_LABELS[tab];
}

/**
 * Builds one accessible filter label from a visible table tab label.
 */
function getTraceSpanTableFilterLabel(tabLabel: string): string {
  return `Filter ${tabLabel.toLowerCase()}`;
}

/**
 * Render a standard empty-state panel for one interactive tab body.
 */
function renderTraceSpanTabEmptyState(message: string, tabBodyHeightPx: number): ReactNode {
  return (
    <TraceSpanCardTabBody heightPx={tabBodyHeightPx} className={TRACE_BLOCK_CARD_EMPTY_TAB_CLASS}>
      {message}
    </TraceSpanCardTabBody>
  );
}

/**
 * Compute the leading dependency-table metric texts for one row.
 */
function getTraceSpanDependencyMetricValues(params: {
  /** Span whose duration or dependency wait should be shown. */
  span: TraceCardSpan;
  /** Dependency associated with the row, when the row represents an edge. */
  dependency: TraceDependency | null;
  /** Logical row kind used to choose the metric source. */
  rowKind: 'dependency' | 'parent' | 'child';
  /** Leading metric columns requested by the owning dependency table. */
  metricColumns: readonly TraceSpanDependencyMetricColumn[];
  /** Active timing key used for duration-based rows. */
  activeTimingKey: string;
}): string[] {
  return params.metricColumns.map((column) => {
    if (column.metric === 'duration') {
      return getTraceSpanDurationLabel({
        span: params.span,
        timingKey: column.timingKey,
        activeTimingKey: params.activeTimingKey,
        fallbackToActiveTiming: column.fallbackToActiveTiming,
      });
    }
    if (params.rowKind === 'parent' || !params.dependency) {
      return '-';
    }
    return formatTimeMs(Math.abs(getDependencyDurationMs(params.dependency)), {
      space: false,
      roundDigits: 3,
    });
  });
}

/**
 * Format a block duration using the requested timing fallback chain.
 */
function getTraceSpanDurationLabel(params: {
  /** Span whose duration should be formatted. */
  span: TraceCardSpan;
  /** Preferred timing key for the duration lookup, or null to use no preferred timing. */
  timingKey: string | null;
  /** Active timing key selected by the owning trace view. */
  activeTimingKey: string;
  /** Whether missing preferred timings may fall back to the active or primary timing. */
  fallbackToActiveTiming: boolean;
}): string {
  const timing =
    (params.timingKey ? params.span.timings[params.timingKey] : null) ??
    (params.fallbackToActiveTiming
      ? (params.span.timings[params.activeTimingKey] ??
        params.span.timings[params.span.primaryTimingKey])
      : null);
  if (!timing) {
    return '-';
  }
  return (
    timing.durationMsAsString || formatTimeMs(timing.durationMs, { space: false, roundDigits: 3 })
  );
}

/**
 * Parameters for resolving duration-column selections against available timing keys.
 */
type ResolveTraceSpanDependencyDurationTimingKeysParams = {
  /** Timing keys currently selected by the two duration columns. */
  currentTimingKeys: readonly [string, string];
  /** Default timing keys derived from the selected span. */
  defaultTimingKeys: readonly [string, string];
  /** Timing keys available on the selected span. */
  availableTimingKeys: readonly string[];
};

/**
 * Parameters for building dependency-table metric columns.
 */
type TraceSpanDependencyMetricColumnsParams = {
  /** Active dependency metric mode chosen by the owning view. */
  dependencyMetric: NonNullable<TraceSpanCardTabOptions['dependencyMetric']>;
  /** Timing keys selected by the two duration columns. */
  selectedDurationTimingKeys: readonly [string, string];
  /** Timing keys available to the duration-column pickers. */
  durationTimingOptions: readonly string[];
  /** Whether interactive timing pickers should be shown. */
  interactive: boolean;
  /** Callback fired when one duration-column timing key changes. */
  onDurationTimingKeyChange: (columnIndex: 0 | 1, timingKey: string) => void;
};

/**
 * Keep duration-column selections when they remain meaningful for the next selected span.
 */
function resolveTraceSpanDependencyDurationTimingKeys(
  params: ResolveTraceSpanDependencyDurationTimingKeysParams,
): readonly [string, string] {
  const availableTimingKeys = new Set(params.availableTimingKeys);
  const currentTimingKeysRemainAvailable = params.currentTimingKeys.every((timingKey) =>
    availableTimingKeys.has(timingKey),
  );
  const currentTimingKeysMatchDefaults = params.currentTimingKeys.every(
    (timingKey, index) => timingKey === params.defaultTimingKeys[index],
  );
  return currentTimingKeysRemainAvailable || currentTimingKeysMatchDefaults
    ? params.currentTimingKeys
    : params.defaultTimingKeys;
}

/**
 * Build dependency-table metric columns for the active wait or duration mode.
 */
function getTraceSpanDependencyMetricColumns(
  params: TraceSpanDependencyMetricColumnsParams,
): readonly TraceSpanDependencyMetricColumn[] {
  if (params.dependencyMetric === 'wait') {
    return [
      {
        id: 'wait',
        label: 'Wait',
        metric: 'wait',
        timingKey: null,
        timingOptions: [],
        timingPickerAriaLabel: null,
        fallbackToActiveTiming: false,
      },
    ];
  }

  return [getTraceSpanDurationMetricColumn(params, 0), getTraceSpanDurationMetricColumn(params, 1)];
}

/**
 * Build one selectable duration metric column.
 */
function getTraceSpanDurationMetricColumn(
  params: TraceSpanDependencyMetricColumnsParams,
  columnIndex: 0 | 1,
): TraceSpanDependencyMetricColumn {
  const timingKey = params.selectedDurationTimingKeys[columnIndex];
  return {
    id: `duration-${columnIndex}`,
    label: formatTraceSpanTimingMetricLabel(timingKey),
    metric: 'duration',
    timingKey,
    timingOptions: getTraceSpanDurationTimingPickerOptions({
      timingKey,
      durationTimingOptions: params.durationTimingOptions,
    }),
    timingPickerAriaLabel: params.interactive
      ? `${columnIndex === 0 ? 'First' : 'Second'} duration metric`
      : null,
    onTimingKeyChange: params.interactive
      ? (nextTimingKey: string) => params.onDurationTimingKeyChange(columnIndex, nextTimingKey)
      : undefined,
    fallbackToActiveTiming: timingKey === 'envelope',
  };
}

/**
 * Keep the selected duration timing visible in its picker even when it is absent on this span.
 */
function getTraceSpanDurationTimingPickerOptions(params: {
  /** Timing key selected for one duration column. */
  timingKey: string;
  /** Timing keys available on the selected span. */
  durationTimingOptions: readonly string[];
}): readonly string[] {
  return params.durationTimingOptions.includes(params.timingKey)
    ? params.durationTimingOptions
    : [params.timingKey, ...params.durationTimingOptions];
}

/**
 * Convert one timing key into the compact label used by duration summaries and column headers.
 */
function formatTraceSpanTimingMetricLabel(timingKey: string): string {
  return timingKey
    .split('_')
    .map((segment) => {
      if (/^p\d+$/i.test(segment)) {
        return segment.toUpperCase();
      }
      return segment.charAt(0).toUpperCase() + segment.slice(1);
    })
    .join(' ');
}

/**
 * Parameters for restoring the initial selected tab from local storage.
 */
type InitialTraceSpanTabSelectionParams = {
  /** Ordered tab definitions currently available for the card. */
  availableTabs: ReadonlyArray<TraceSpanCardTabId>;
  /** Fallback tab when no persisted selection is available. */
  defaultTab: TraceSpanCardTabId | null;
  /** Optional caller-selected tab restored ahead of localStorage state. */
  selectedTab?: TraceSpanCardTabId;
  /** Optional localStorage key used to restore the selected tab. */
  storageKey?: string;
};

type InitialTraceSpanTabSelectionResult = {
  /** Restored interactive tab. */
  selectedTab: TraceSpanCardTabId | null;
  /** Whether to show filtered spans in the parents tab after restoring state. */
  showHiddenParents: boolean;
};

/**
 * Parameters for persisting the selected tab into local storage.
 */
type PersistTraceSpanTabSelectionParams = {
  /** Currently selected interactive tab. */
  selectedTab: TraceSpanCardTabId | null;
  /** Optional localStorage key used to persist the selected tab. */
  storageKey?: string;
};

/**
 * Restore the initial selected tab from local storage when the stored tab is still available.
 */
function getInitialTraceSpanTabSelection(
  params: InitialTraceSpanTabSelectionParams,
): InitialTraceSpanTabSelectionResult {
  if (params.selectedTab != null) {
    return {
      selectedTab: params.availableTabs.includes(params.selectedTab)
        ? params.selectedTab
        : params.defaultTab,
      showHiddenParents: true,
    };
  }

  if (!params.storageKey || typeof window === 'undefined') {
    return {
      selectedTab: params.defaultTab,
      showHiddenParents: true,
    };
  }

  try {
    const storedValue = window.localStorage.getItem(params.storageKey);
    if (storedValue === 'dependencies-all') {
      return {
        selectedTab: 'dependencies',
        showHiddenParents: true,
      };
    }
    if (storedValue && params.availableTabs.includes(storedValue)) {
      return {
        selectedTab: storedValue,
        showHiddenParents: true,
      };
    }
  } catch {
    return {
      selectedTab: params.defaultTab,
      showHiddenParents: true,
    };
  }

  return {
    selectedTab: params.defaultTab,
    showHiddenParents: true,
  };
}

/**
 * Persist the currently selected interactive tab into local storage.
 */
function persistTraceSpanTabSelection(params: PersistTraceSpanTabSelectionParams): void {
  if (!params.storageKey || !params.selectedTab || typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(params.storageKey, params.selectedTab);
  } catch {
    // Ignore storage failures so card rendering stays resilient in restricted environments.
  }
}
