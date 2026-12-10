import {
  compareTraceTimingKeys,
  getPrimaryTiming,
  getTraceGraphSpanArrowColumnValues,
  getTraceSpanCardModel,
} from '../../../../../trace';
import { formatUserDataValue, resolveTraceSpanCardLabels } from '../trace-span-card-helpers';
import { getTraceSpanHistogramSpecs } from './trace-span-card-tab-histogram';
import { getSpanTimingsTableRows } from './trace-span-card-tab-timings';
import { TRACE_BLOCK_CARD_TAB_ORDER } from './trace-span-card-types';

import type {
  SpanRef,
  TraceGraph,
  TraceRenderSpan,
  TraceSpanCardModel,
  TraceSpanCardParentChainEntry,
  TraceSpanTiming,
  TraceVisSettings,
} from '../../../../../trace';
import type {
  ResolvedTraceLabels,
  TraceSpanCardLabelInput,
  TraceSpanCardTab,
  TraceSpanCardTabOptions,
  TraceSpanDataRow,
  TraceSpanHistogramSpec,
  TraceSpanRepresentativeTimingKey,
  TraceSpanTimingsTableData,
} from './trace-span-card-types';

/**
 * Explicit duration summary shown for one aggregated span.
 */
export type TraceSpanAggregatedDurationSummary = {
  /** Envelope timing spanning the earliest represented start through latest represented end. */
  envelopeTiming: TraceSpanTiming | null;
  /** Representative per-span timing used to contrast against the envelope. */
  representativeTiming: TraceSpanTiming | null;
  /** Timing key used for the representative per-span duration, when available. */
  representativeTimingKey: TraceSpanRepresentativeTimingKey | null;
};

/** Compact metadata field rendered in the selected-span header. */
export type TraceSpanCardHeaderMetadata = {
  /** Uppercase metadata label shown before the value. */
  label: 'COMPONENT' | 'SOURCE';
  /** Component or source value shown in the compact header slot. */
  value: string;
};

/**
 * Derived data consumed by the TraceSpanCard container and presentational sections.
 */
export type TraceSpanCardConfiguration = {
  /** Canonical span-card model from the current trace graph. */
  cardModel: TraceSpanCardModel;
  /** Canonical span row from the current trace graph. */
  span: TraceSpanCardModel['span'];
  /** Earliest graph-relative time shared by timings and histogram tabs. */
  traceMinTimeMs: number;
  /** Resolved singular, plural, upper-case, and lower-case labels for the card. */
  traceLabels: ResolvedTraceLabels;
  /** Normalized tab and display options resolved from caller input. */
  tabOptions: Required<TraceSpanCardTabOptions>;
  /** Whether this block represents an aggregate over multiple source spans. */
  isAggregatedSpan: boolean;
  /** Inline aggregate participant label shown beside the title, when available. */
  aggregateParticipantsLabel: string | null;
  /** Human-readable process label for the current block. */
  processName: string;
  /** Human-readable thread or stream label for the current block. */
  streamLabel: string;
  /** Deduplicated span-data rows with source provenance and compact bigint-safe values. */
  userDataRows: TraceSpanDataRow[];
  /** Stable external span id for URL deep links, when provided by the trace backend. */
  externalSpanId: string | null;
  /** Optional source label shown beside the selected span id. */
  spanSource: string | null;
  /** Compact component-first metadata shown after the selected span id. */
  headerMetadata: TraceSpanCardHeaderMetadata | null;
  /** Prepared timings-table content for the Timings tab, or null when unavailable. */
  spanTimings: TraceSpanTimingsTableData | null;
  /** Prepared histogram specifications derived from aggregate span distributions. */
  histogramSpecs: TraceSpanHistogramSpec[];
  /** Timing key currently active for summary display and duration-based metrics. */
  activeTimingKey: string;
  /** Timing object corresponding to the active timing key fallback chain. */
  blockTiming: TraceSpanCardModel['span']['timings'][string];
  /** Explicit aggregated duration metrics shown beside the selected span title. */
  aggregatedDurationSummary: TraceSpanAggregatedDurationSummary | null;
  /** Block start time relative to the trace origin, in milliseconds. */
  relativeStartTimeMs: number;
  /** Highlighted timings-table column index for the active timing key. */
  highlightedTimingColumnIndex: number;
  /** Ordered timing keys available to duration columns in dependency-style tables. */
  dependencyDurationTimingKeys: readonly string[];
  /** Default timing keys for the first and second duration columns. */
  defaultDependencyDurationTimingKeys: readonly [string, string];
  /** Incoming dependencies for the current block. */
  inDependencies: TraceSpanCardModel['visibleIncomingDependencyEntries'];
  /** Total visible incoming dependency count before card row capping. */
  inDependencyCount: TraceSpanCardModel['visibleIncomingDependencyEntryCount'];
  /** Whether visible incoming dependency rows were capped. */
  inDependenciesTruncated: TraceSpanCardModel['visibleIncomingDependencyEntriesTruncated'];
  /** Incoming dependencies for the current block, including filtered spans. */
  fullInDependencies: TraceSpanCardModel['fullIncomingDependencyEntries'];
  /** Total incoming dependency count including filtered spans before card row capping. */
  fullInDependencyCount: TraceSpanCardModel['fullIncomingDependencyEntryCount'];
  /** Whether incoming dependency rows including filtered spans were capped. */
  fullInDependenciesTruncated: TraceSpanCardModel['fullIncomingDependencyEntriesTruncated'];
  /** Outgoing dependencies for the current block. */
  outDependencies: TraceSpanCardModel['visibleOutgoingDependencyEntries'];
  /** Total visible outgoing dependency count before card row capping. */
  outDependencyCount: TraceSpanCardModel['visibleOutgoingDependencyEntryCount'];
  /** Whether visible outgoing dependency rows were capped. */
  outDependenciesTruncated: TraceSpanCardModel['visibleOutgoingDependencyEntriesTruncated'];
  /** Outgoing dependencies for the current block, including filtered spans. */
  fullOutDependencies: TraceSpanCardModel['fullOutgoingDependencyEntries'];
  /** Total outgoing dependency count including filtered spans before card row capping. */
  fullOutDependencyCount: TraceSpanCardModel['fullOutgoingDependencyEntryCount'];
  /** Whether outgoing dependency rows including filtered spans were capped. */
  fullOutDependenciesTruncated: TraceSpanCardModel['fullOutgoingDependencyEntriesTruncated'];
  /** Full parent chain regardless of filtering. */
  fullParentChain: TraceSpanCardParentChainEntry[];
  /** Visible parent chain after filtering. */
  visibleParentChain: TraceSpanCardParentChainEntry[];
  /** One-based parent index lookup for parent-chain rows. */
  parentIndexBySpanRef: ReadonlyMap<SpanRef, number>;
  /** Cross-process dependency endpoints for the compact cross-rank summary. */
  endpointsWithDeps: TraceSpanCardModel['endpointsWithDeps'];
  /** Total cross-rank endpoint count before card row capping. */
  endpointDependencyCount: TraceSpanCardModel['endpointDependencyEntryCount'];
  /** Whether cross-rank endpoint rows were capped. */
  endpointsWithDepsTruncated: TraceSpanCardModel['endpointsWithDepsTruncated'];
  /** Whether the default dependency tab has visible content. */
  hasDependencyTab: boolean;
  /** Whether the outgoing dependency tab has visible content. */
  hasOutgoingDependencyTab: boolean;
  /** Availability of each interactive tab keyed by tab id. */
  tabAvailability: Record<TraceSpanCardTab, boolean>;
  /** Ordered list of interactive tabs currently available for the card. */
  availableTabs: TraceSpanCardTab[];
  /** Caller-normalized communication operation label. */
  operation: string;
  /** Caller-normalized communication topology label. */
  topology: string;
  /** Caller-normalized received-byte count, when available. */
  recvBytes: number | undefined;
  /** Caller-normalized sent-byte count, when available. */
  sendBytes: number | undefined;
  /** Whether either receive or send byte metadata is present. */
  hasCommBytes: boolean;
  /** Whether caller-provided traversal content is available for this block. */
  hasTraversalContent: boolean;
};

/**
 * Parameters for building a TraceSpanCardConfiguration.
 */
export type BuildTraceSpanCardConfigurationParams = {
  /** Exact span ref selected by the caller. */
  spanRef: SpanRef;
  /** Filtered graph wrapper used for dependency and child lookups. */
  traceGraph: Readonly<TraceGraph>;
  /** Optional trace labels supplied by the owning trace view. */
  traceLabels: TraceSpanCardLabelInput;
  /** Active visualization settings for timing selection and formatting. */
  traceSettings: TraceVisSettings;
  /** Whether the card is interactive and should render tabs. */
  interactive?: boolean;
  /** Optional caller-provided tab and dependency display options. */
  tabOptions?: TraceSpanCardTabOptions;
  /** Whether caller-provided traversal content is available for this block. */
  hasTraversalContent?: boolean;
};

/**
 * Resolve graph state and caller options into the stable TraceSpanCard configuration.
 */
export function buildTraceSpanCardConfiguration(
  params: BuildTraceSpanCardConfigurationParams,
): TraceSpanCardConfiguration {
  const traceLabels = resolveTraceSpanCardLabels(params.traceLabels);
  const tabOptions = resolveTraceSpanCardOptions(params.tabOptions);
  const cardModel = getTraceSpanCardModel(params.traceGraph, params.spanRef);
  if (!cardModel) {
    throw new Error(`Trace span not found: ${String(params.spanRef)}`);
  }
  const traceMinTimeMs = cardModel.traceMinTimeMs;
  const span = cardModel.span;
  let parentIndexBySpanRef: ReadonlyMap<SpanRef, number> | undefined;
  /** Builds parent-chain lookup indexes only after a visible dependency tab first needs them. */
  const getParentIndexBySpanRef = () => {
    parentIndexBySpanRef ??= new Map<SpanRef, number>(
      cardModel.fullParentChain.map((parentEntry) => [parentEntry.spanRef, parentEntry.chainIndex]),
    );
    return parentIndexBySpanRef;
  };
  const userData = span.userData ?? {};
  const communication = tabOptions.getSpanCommunicationDetails({
    spanRef: params.spanRef,
    traceGraph: params.traceGraph,
  });
  const aggregateParticipants = (
    span.userData as { aggregates?: { participants?: number } } | undefined
  )?.aggregates?.participants;
  const aggregateParticipantsLabel = getAggregateParticipantsLabel({
    aggregateParticipants,
    traceLabels,
  });
  const isAggregatedSpan = aggregateParticipantsLabel !== null;
  const operation = communication?.operation ?? '';
  const topology = communication?.topology ?? '';
  const recvBytes = getFiniteCommunicationByteCount(communication?.recvBytes);
  const sendBytes = getFiniteCommunicationByteCount(communication?.sendBytes);
  const hasCommBytes = recvBytes !== undefined || sendBytes !== undefined;
  const spanDataRows = buildTraceSpanDataRows({
    arrowColumnValues: getTraceGraphSpanArrowColumnValues(params.traceGraph, params.spanRef),
    userData,
  });
  const externalSpanId = params.traceGraph.getSpanExternalSpanId(params.spanRef);
  const spanSource = params.traceGraph.getSpanSource(params.spanRef);
  const spanComponent =
    params.traceGraph.getSpanAttribute(params.spanRef, ['component']) ?? userData['component'];
  const headerMetadata: TraceSpanCardHeaderMetadata | null =
    typeof spanComponent === 'string' && spanComponent.length > 0
      ? { label: 'COMPONENT', value: spanComponent }
      : spanSource
        ? {
            label: 'SOURCE',
            value: params.interactive ? spanSource : tabOptions.formatSpanSource(spanSource),
          }
        : null;
  const spanTimings = getSpanTimingsTableRows(span, traceMinTimeMs);
  const histogramSpecs = getTraceSpanHistogramSpecs(userData, traceMinTimeMs);
  const activeTimingKey = getActiveTraceSpanTimingKey(span, params.traceSettings);
  const blockTiming = span.timings[activeTimingKey] ?? getPrimaryTiming(span);
  const aggregatedDurationSummary = isAggregatedSpan ? getAggregatedDurationSummary(span) : null;
  const dependencyDurationTimingKeys = getDependencyDurationTimingKeys(span);
  const defaultDependencyDurationTimingKeys = getDefaultDependencyDurationTimingKeys({
    span,
    activeTimingKey,
    dependencyDurationTimingKeys,
  });
  const relativeStartTimeMs = Math.max(0, blockTiming.startTimeMs - traceMinTimeMs);
  const highlightedTimingColumnIndex = spanTimings?.timingKeys.indexOf(activeTimingKey) ?? -1;
  const tabAvailability = Object.fromEntries(
    TRACE_BLOCK_CARD_TAB_ORDER.map((tab) => [
      tab,
      isTraceSpanTabAvailable({
        tab,
        tabOptions,
        spanTimings,
        histogramCount: histogramSpecs.length,
        userDataRowCount: spanDataRows.length,
        crossRankEndpointCount: span.crossProcessDependencyEndpoints.length,
        hasCommBytes,
        hasCommOperation: Boolean(operation),
        hasTraversalContent: Boolean(params.hasTraversalContent),
      }),
    ]),
  ) as Record<TraceSpanCardTab, boolean>;
  const availableTabs = TRACE_BLOCK_CARD_TAB_ORDER.filter((tab) => tabAvailability[tab]);

  return {
    cardModel,
    span,
    traceMinTimeMs,
    traceLabels,
    tabOptions,
    isAggregatedSpan,
    aggregateParticipantsLabel,
    processName: cardModel.processName,
    streamLabel: cardModel.streamLabel,
    userDataRows: spanDataRows,
    externalSpanId,
    spanSource,
    headerMetadata,
    spanTimings,
    histogramSpecs,
    activeTimingKey,
    blockTiming,
    aggregatedDurationSummary,
    relativeStartTimeMs,
    highlightedTimingColumnIndex,
    dependencyDurationTimingKeys,
    defaultDependencyDurationTimingKeys,
    get inDependencies() {
      return cardModel.visibleIncomingDependencyEntries;
    },
    get inDependencyCount() {
      return cardModel.visibleIncomingDependencyEntryCount;
    },
    get inDependenciesTruncated() {
      return cardModel.visibleIncomingDependencyEntriesTruncated;
    },
    get fullInDependencies() {
      return cardModel.fullIncomingDependencyEntries;
    },
    get fullInDependencyCount() {
      return cardModel.fullIncomingDependencyEntryCount;
    },
    get fullInDependenciesTruncated() {
      return cardModel.fullIncomingDependencyEntriesTruncated;
    },
    get outDependencies() {
      return cardModel.visibleOutgoingDependencyEntries;
    },
    get outDependencyCount() {
      return cardModel.visibleOutgoingDependencyEntryCount;
    },
    get outDependenciesTruncated() {
      return cardModel.visibleOutgoingDependencyEntriesTruncated;
    },
    get fullOutDependencies() {
      return cardModel.fullOutgoingDependencyEntries;
    },
    get fullOutDependencyCount() {
      return cardModel.fullOutgoingDependencyEntryCount;
    },
    get fullOutDependenciesTruncated() {
      return cardModel.fullOutgoingDependencyEntriesTruncated;
    },
    get fullParentChain() {
      return cardModel.fullParentChain;
    },
    get visibleParentChain() {
      return cardModel.visibleParentChain;
    },
    get parentIndexBySpanRef() {
      return getParentIndexBySpanRef();
    },
    get endpointsWithDeps() {
      return cardModel.endpointsWithDeps;
    },
    get endpointDependencyCount() {
      return cardModel.endpointDependencyEntryCount;
    },
    get endpointsWithDepsTruncated() {
      return cardModel.endpointsWithDepsTruncated;
    },
    get hasDependencyTab() {
      return (
        cardModel.fullIncomingDependencyEntries.length > 0 ||
        cardModel.fullParentChain.length > 0 ||
        cardModel.visibleParentChain.length > 0
      );
    },
    get hasOutgoingDependencyTab() {
      return cardModel.fullOutgoingDependencyEntries.length > 0;
    },
    tabAvailability,
    availableTabs,
    operation,
    topology,
    recvBytes,
    sendBytes,
    hasCommBytes,
    hasTraversalContent: Boolean(params.hasTraversalContent),
  };
}

/**
 * Resolve optional caller input into the normalized internal tab configuration.
 */
export function resolveTraceSpanCardOptions(
  tabOptions?: TraceSpanCardTabOptions,
): Required<TraceSpanCardTabOptions> {
  return {
    renderSpanHeaderBadge: tabOptions?.renderSpanHeaderBadge ?? renderEmptySpanHeaderBadge,
    getSpanCommunicationDetails:
      tabOptions?.getSpanCommunicationDetails ?? getEmptySpanCommunicationDetails,
    dependencyLabel: tabOptions?.dependencyLabel ?? 'Dependencies',
    childrenLabel: tabOptions?.childrenLabel ?? 'Children',
    outgoingDependencyLabel: tabOptions?.outgoingDependencyLabel ?? 'Outgoing',
    showOutgoingDependencies: tabOptions?.showOutgoingDependencies ?? false,
    allDependencyLabel: tabOptions?.allDependencyLabel ?? '',
    alwaysShowAll: tabOptions?.alwaysShowAll ?? false,
    showChildren: tabOptions?.showChildren ?? false,
    showCrossProcessDependencies: tabOptions?.showCrossProcessDependencies ?? true,
    showHoverExternalSpanId: tabOptions?.showHoverExternalSpanId ?? true,
    showHoverDependencyTable: tabOptions?.showHoverDependencyTable ?? true,
    dependencyMetric: tabOptions?.dependencyMetric ?? 'wait',
    timingsEmptyMessage: tabOptions?.timingsEmptyMessage ?? '',
    formatSpanCopyText: tabOptions?.formatSpanCopyText ?? formatDefaultTraceSpanCopyText,
    formatSpanSource: tabOptions?.formatSpanSource ?? formatDefaultTraceSpanSource,
  };
}

/** Keeps normalized card options callable when a host does not provide a title badge. */
function renderEmptySpanHeaderBadge(): null {
  return null;
}

/** Leaves specialized communication presentation disabled unless a caller supplies it. */
function getEmptySpanCommunicationDetails(): null {
  return null;
}

/** Accepts only displayable byte counts while preserving an explicitly known zero. */
function getFiniteCommunicationByteCount(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Preserve the complete source label when callers do not provide display formatting. */
function formatDefaultTraceSpanSource(source: string): string {
  return source;
}

/**
 * Parameters for merging selected-span Arrow columns with their retained source payload.
 */
type BuildTraceSpanDataRowsParams = {
  /** Row-aligned Arrow values available for the selected span. */
  arrowColumnValues: ReturnType<typeof getTraceGraphSpanArrowColumnValues>;
  /** Retained source/compatibility payload fields attached to the selected span. */
  userData: Record<string, unknown>;
};

/**
 * Parameters for the aggregate participant label helper.
 */
type AggregateParticipantsLabelParams = {
  /** Raw participant count extracted from the aggregate metadata. */
  aggregateParticipants: unknown;
  /** Resolved trace labels used to pick the singular or plural block term. */
  traceLabels: ResolvedTraceLabels;
};

/**
 * Parameters for defaulting the two dependency-table duration timing columns.
 */
type DefaultDependencyDurationTimingKeysParams = {
  /** Span whose timings seed the duration-column defaults. */
  span: TraceSpanCardModel['span'];
  /** Active timing key selected by the owning trace view. */
  activeTimingKey: string;
  /** Ordered timing keys available to duration-column pickers. */
  dependencyDurationTimingKeys: readonly string[];
};

/**
 * Parameters for resolving whether one tab is available.
 */
type TraceSpanTabAvailabilityParams = {
  /** Tab id being evaluated. */
  tab: TraceSpanCardTab;
  /** Fully resolved tab options. */
  tabOptions: Required<TraceSpanCardTabOptions>;
  /** Prepared timings data, when available. */
  spanTimings: TraceSpanTimingsTableData | null;
  /** Number of histogram specs available for the block. */
  histogramCount: number;
  /** Number of formatted Span Data rows available for the block. */
  userDataRowCount: number;
  /** Number of cross-rank endpoints attached to the block. */
  crossRankEndpointCount: number;
  /** Whether communication byte metadata exists for the block. */
  hasCommBytes: boolean;
  /** Whether a communication operation label exists for the block. */
  hasCommOperation: boolean;
  /** Whether caller-provided traversal content is available for this block. */
  hasTraversalContent: boolean;
};

/** Common span fields appear first; remaining source-specific fields sort alphabetically. */
const TRACE_SPAN_DATA_FIELD_ORDER = [
  'name',
  'internal_span_id',
  'external_span_id',
  'trace_id',
  'parent_span_id',
  'component',
  'source',
  'span_kind',
  'node_type',
  'success',
  'status_code',
  'process_name',
  'process_id',
  'process_role',
  'pod_id',
  'pid',
  'thread_name',
  'thread_id',
  'tid',
  'start_time_ms',
  'end_time_ms',
  'duration_ms',
  'primary_timing_key',
  'keywords',
] as const;

/**
 * Merge Arrow and source fields into one ordered, deduplicated inspector payload.
 */
function buildTraceSpanDataRows(params: BuildTraceSpanDataRowsParams): TraceSpanDataRow[] {
  const rowsByKey = new Map<string, TraceSpanDataRow>();

  for (const entry of params.arrowColumnValues) {
    if (isInternalTraceSpanDataField(entry.columnName)) {
      continue;
    }

    const key =
      entry.tableName === 'spanTable' && entry.columnName === 'span_id'
        ? 'internal_span_id'
        : entry.columnName;
    const sourceKey =
      key === 'internal_span_id'
        ? null
        : key === 'external_span_id' && !Object.hasOwn(params.userData, 'external_span_id')
          ? 'span_id'
          : key;
    const sourceValue = sourceKey === null ? undefined : params.userData[sourceKey];
    const isPresentInSourcePayload =
      sourceKey !== null && Object.hasOwn(params.userData, sourceKey) && sourceValue !== undefined;
    if (entry.value == null && !isPresentInSourcePayload) {
      continue;
    }

    if (!rowsByKey.has(key)) {
      rowsByKey.set(key, {
        key,
        value: formatUserDataValue(isPresentInSourcePayload ? sourceValue : entry.value),
        isPresentInSourcePayload,
      });
    }
  }

  for (const [key, value] of Object.entries(params.userData)) {
    const normalizedKey = key === 'span_id' ? 'external_span_id' : key;
    if (value === undefined || isInternalTraceSpanDataField(key) || rowsByKey.has(normalizedKey)) {
      continue;
    }

    rowsByKey.set(normalizedKey, {
      key: normalizedKey,
      value: formatUserDataValue(value),
      isPresentInSourcePayload: true,
    });
  }

  return Array.from(rowsByKey.values()).sort(compareTraceSpanDataRows);
}

/**
 * Keep internal references, layout details, and redundant serialized payloads out of the UI.
 */
function isInternalTraceSpanDataField(key: string): boolean {
  return (
    key === 'userDataJson' ||
    key.startsWith('layout_') ||
    /(?:^|_)(?:ref|refs)$/iu.test(key) ||
    /(?:Ref|Refs)$/u.test(key)
  );
}

/**
 * Order recognizable span fields semantically before alphabetizing custom source fields.
 */
function compareTraceSpanDataRows(left: TraceSpanDataRow, right: TraceSpanDataRow): number {
  const leftIndex = TRACE_SPAN_DATA_FIELD_ORDER.indexOf(
    left.key as (typeof TRACE_SPAN_DATA_FIELD_ORDER)[number],
  );
  const rightIndex = TRACE_SPAN_DATA_FIELD_ORDER.indexOf(
    right.key as (typeof TRACE_SPAN_DATA_FIELD_ORDER)[number],
  );
  const leftPriority = leftIndex === -1 ? Number.POSITIVE_INFINITY : leftIndex;
  const rightPriority = rightIndex === -1 ? Number.POSITIVE_INFINITY : rightIndex;

  return leftPriority - rightPriority || left.key.localeCompare(right.key);
}

/**
 * Resolve the active timing key used for summary display and duration-based metrics.
 */
function getActiveTraceSpanTimingKey(
  span: TraceSpanCardModel['span'],
  traceSettings: TraceVisSettings,
): string {
  const aggregationTimingKey = (
    traceSettings as TraceVisSettings & { traceRunSummaryAggregationKey?: string }
  ).traceRunSummaryAggregationKey;
  if (typeof aggregationTimingKey === 'string' && span.timings[aggregationTimingKey]) {
    return aggregationTimingKey;
  }
  if (span.timings[span.primaryTimingKey]) {
    return span.primaryTimingKey;
  }
  return 'default';
}

/**
 * Build the inline aggregate participant label for aggregated spans.
 */
function getAggregateParticipantsLabel(params: AggregateParticipantsLabelParams): string | null {
  if (
    typeof params.aggregateParticipants !== 'number' ||
    !Number.isFinite(params.aggregateParticipants)
  ) {
    return null;
  }

  const sourceLabel =
    params.aggregateParticipants === 1
      ? params.traceLabels.spanLabelLower
      : params.traceLabels.spanLabelPlural.toLowerCase();
  return `(${params.aggregateParticipants} source ${sourceLabel})`;
}

/**
 * Build the explicit aggregated duration metrics shown in the compact summary.
 */
function getAggregatedDurationSummary(
  span: TraceSpanCardModel['span'],
): TraceSpanAggregatedDurationSummary {
  const representativeTimingKey = getTraceSpanRepresentativeTimingKey(span);
  return {
    envelopeTiming: span.timings.envelope ?? null,
    representativeTiming:
      representativeTimingKey === null ? null : (span.timings[representativeTimingKey] ?? null),
    representativeTimingKey,
  };
}

/**
 * Return ordered timing keys available to duration-column pickers.
 */
function getDependencyDurationTimingKeys(span: TraceSpanCardModel['span']): readonly string[] {
  return Object.keys(span.timings).sort(compareTraceTimingKeys);
}

/**
 * Resolve default timing keys for the two duration columns.
 */
function getDefaultDependencyDurationTimingKeys(
  params: DefaultDependencyDurationTimingKeysParams,
): readonly [string, string] {
  const activeTimingKey = params.span.timings[params.activeTimingKey]
    ? params.activeTimingKey
    : params.span.primaryTimingKey;
  const envelopeTimingKey = params.span.timings.envelope ? 'envelope' : activeTimingKey;
  const representativeTimingKey =
    getTraceSpanRepresentativeTimingKey(params.span) ??
    params.dependencyDurationTimingKeys.find((timingKey) => timingKey !== envelopeTimingKey) ??
    'p50';

  return [envelopeTimingKey, representativeTimingKey];
}

/**
 * Resolve the preferred representative timing key for one span.
 */
function getTraceSpanRepresentativeTimingKey(
  span: TraceSpanCardModel['span'],
): TraceSpanRepresentativeTimingKey | null {
  if (span.timings.mean) {
    return 'mean';
  }
  if (span.timings.p50) {
    return 'p50';
  }
  return null;
}

/**
 * Decide whether a tab should be present for the current block and normalized options.
 */
function isTraceSpanTabAvailable(params: TraceSpanTabAvailabilityParams): boolean {
  switch (params.tab) {
    case 'all':
      return params.tabOptions.showChildren;
    case 'dependencies':
      return true;
    case 'outgoing-dependencies':
      return params.tabOptions.showOutgoingDependencies;
    case 'cross-rank':
      return (
        params.tabOptions.showCrossProcessDependencies &&
        (params.crossRankEndpointCount > 0 || params.hasCommBytes || params.hasCommOperation)
      );
    case 'traversal':
      return params.hasTraversalContent;
    case 'children':
      return params.tabOptions.showChildren;
    case 'histogram':
      return params.tabOptions.alwaysShowAll || params.histogramCount > 0;
    case 'timings':
      return params.tabOptions.alwaysShowAll || Boolean(params.spanTimings);
    case 'span-data':
      return params.tabOptions.alwaysShowAll || params.userDataRowCount > 0;
  }
}

/**
 * Preserves the existing bounded identity-only payload when no copy formatter was supplied.
 *
 * @param span - Lightweight hovered span whose identity can already be read without graph scans.
 * @returns Existing human-readable JSON containing only span ref, span id, and display name.
 */
function formatDefaultTraceSpanCopyText(span: TraceRenderSpan): string {
  return JSON.stringify(
    {
      spanRef: span.spanRef,
      spanId: span.spanId,
      name: span.name,
    },
    null,
    2,
  );
}
