import {
  createTraceSearchFilterState,
  MAX_TRACE_SEARCH_FILTER_COUNT,
} from './trace-search-filter-state';

import type { TraceSearchFilterMode } from './trace-search-filter-state';
import type { TraceSpanSearchScope } from '../trace-graph/trace-graph-types';

/** Maximum UTF-16 length accepted for one serialized investigation bookmark. */
export const MAX_TRACE_INVESTIGATION_BOOKMARK_LENGTH = 16 * 1024;

const MAX_SELECTED_SPANS = 16;
const MAX_TRACK_IDS = 256;
const MAX_SPAN_ID_LENGTH = 4096;
const MAX_TRACK_ID_LENGTH = 256;
const MAX_FILTER_QUERY_LENGTH = 4096;
const MAX_MIN_DURATION_MS = 1_000_000_000;

/** Stable external identity for one selected span in a portable investigation bookmark. */
export type TraceInvestigationBookmarkSpan = {
  /** Stable external span identifier. */
  readonly spanId: string;
  /** Optional process rank used to disambiguate repeated external span identifiers. */
  readonly processRank: number | null;
};

/** Absolute trace-time window restored by a portable investigation bookmark. */
export type TraceInvestigationBookmarkTimeWindow = {
  /** Inclusive visible start time in milliseconds. */
  readonly startTimeMs: number;
  /** Inclusive visible end time in milliseconds. */
  readonly endTimeMs: number;
};

/** One bounded query definition retained by a portable investigation bookmark. */
export type TraceInvestigationBookmarkSearchFilter = {
  /** Plain text, exact external span id, or slash-delimited regular expression. */
  readonly query: string;
  /** Whether matching is limited to span names or includes every supported search field. */
  readonly searchScope: TraceSpanSearchScope;
  /** Whether matching spans are retained or hidden. */
  readonly mode: TraceSearchFilterMode;
  /** Whether this saved definition currently affects the trace view. */
  readonly enabled: boolean;
};

/** Allowlisted presentation settings retained by a portable investigation bookmark. */
export type TraceInvestigationBookmarkSettings = {
  /** Viewer theme preference. */
  readonly theme: 'light' | 'dark' | 'auto' | null;
  /** Selected-span inspector placement. */
  readonly inspectorPresentation: 'overlay' | 'sidebar' | null;
  /** Minimum displayed span duration in milliseconds. */
  readonly minDurationMs: number | null;
};

/** Version-one portable traces.gl investigation state without trace acquisition data. */
export type TraceInvestigationBookmarkV1 = {
  /** Bookmark schema version. */
  readonly version: 1;
  /** Ordered stable identities for selected spans. */
  readonly selectedSpans: readonly TraceInvestigationBookmarkSpan[];
  /** Index of the focused selected span, or null when focus mode is inactive. */
  readonly focusedSpanIndex: number | null;
  /** Visible absolute trace-time window, or null when the default view should be used. */
  readonly visibleTimeWindow: TraceInvestigationBookmarkTimeWindow | null;
  /** Presentation-only process order. */
  readonly trackOrder: readonly string[];
  /** Stable process ids hidden from the timeline. */
  readonly hiddenTrackIds: readonly string[];
  /** Bounded reusable query definitions in display order. */
  readonly searchFilters: readonly TraceInvestigationBookmarkSearchFilter[];
  /** Index of the query isolated by show-only mode, or null. */
  readonly isolatedSearchFilterIndex: number | null;
  /** Allowlisted viewer presentation settings. */
  readonly settings: TraceInvestigationBookmarkSettings;
};

/** Parses and validates one bounded, strict version-one investigation bookmark. */
export function parseTraceInvestigationBookmark(
  serializedBookmark: string,
): TraceInvestigationBookmarkV1 | null {
  if (
    serializedBookmark.length === 0 ||
    serializedBookmark.length > MAX_TRACE_INVESTIGATION_BOOKMARK_LENGTH
  ) {
    return null;
  }
  try {
    return normalizeTraceInvestigationBookmark(JSON.parse(serializedBookmark));
  } catch {
    return null;
  }
}

/** Serializes one bounded version-one investigation bookmark, returning null when invalid. */
export function serializeTraceInvestigationBookmark(
  bookmark: Readonly<TraceInvestigationBookmarkV1>,
): string | null {
  const normalizedBookmark = normalizeTraceInvestigationBookmark(bookmark);
  if (!normalizedBookmark) {
    return null;
  }
  const serializedBookmark = JSON.stringify(normalizedBookmark);
  return serializedBookmark.length <= MAX_TRACE_INVESTIGATION_BOOKMARK_LENGTH
    ? serializedBookmark
    : null;
}

/** Validates strict bookmark fields and returns an owned JSON-safe value. */
function normalizeTraceInvestigationBookmark(value: unknown): TraceInvestigationBookmarkV1 | null {
  if (!isStrictRecord(value, BOOKMARK_KEYS) || value.version !== 1) {
    return null;
  }
  const selectedSpans = normalizeSelectedSpans(value.selectedSpans);
  const visibleTimeWindow = normalizeVisibleTimeWindow(value.visibleTimeWindow);
  const trackOrder = normalizeBoundedUniqueStrings(value.trackOrder, MAX_TRACK_IDS);
  const hiddenTrackIds = normalizeBoundedUniqueStrings(value.hiddenTrackIds, MAX_TRACK_IDS);
  const searchFilters = normalizeSearchFilters(value.searchFilters);
  const settings = normalizeSettings(value.settings);
  if (
    !selectedSpans ||
    visibleTimeWindow === undefined ||
    !trackOrder ||
    !hiddenTrackIds ||
    !searchFilters ||
    !settings
  ) {
    return null;
  }
  const focusedSpanIndex = normalizeOptionalIndex(value.focusedSpanIndex, selectedSpans.length);
  const isolatedSearchFilterIndex = normalizeOptionalIndex(
    value.isolatedSearchFilterIndex,
    searchFilters.length,
  );
  if (focusedSpanIndex === undefined || isolatedSearchFilterIndex === undefined) {
    return null;
  }
  return {
    version: 1,
    selectedSpans,
    focusedSpanIndex,
    visibleTimeWindow,
    trackOrder,
    hiddenTrackIds,
    searchFilters,
    isolatedSearchFilterIndex,
    settings,
  };
}

/** Validates a bounded selected-span sequence. */
function normalizeSelectedSpans(value: unknown): TraceInvestigationBookmarkSpan[] | null {
  if (!Array.isArray(value) || value.length > MAX_SELECTED_SPANS) {
    return null;
  }
  const selectedSpans: TraceInvestigationBookmarkSpan[] = [];
  const selectedSpanKeys = new Set<string>();
  for (const candidate of value) {
    if (
      !isStrictRecord(candidate, SPAN_KEYS) ||
      !isBoundedNonemptyString(candidate.spanId, MAX_SPAN_ID_LENGTH) ||
      (candidate.processRank !== null && !Number.isSafeInteger(candidate.processRank))
    ) {
      return null;
    }
    const selectedSpanKey = `${candidate.processRank ?? ''}\u0000${candidate.spanId}`;
    if (selectedSpanKeys.has(selectedSpanKey)) {
      return null;
    }
    selectedSpans.push({
      spanId: candidate.spanId,
      processRank: candidate.processRank as number | null,
    });
    selectedSpanKeys.add(selectedSpanKey);
  }
  return selectedSpans;
}

/** Validates one optional visible trace-time window. */
function normalizeVisibleTimeWindow(
  value: unknown,
): TraceInvestigationBookmarkTimeWindow | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    !isStrictRecord(value, TIME_WINDOW_KEYS) ||
    !isFiniteNumber(value.startTimeMs) ||
    !isFiniteNumber(value.endTimeMs) ||
    value.endTimeMs <= value.startTimeMs ||
    !Number.isFinite(value.endTimeMs - value.startTimeMs)
  ) {
    return undefined;
  }
  return { startTimeMs: value.startTimeMs, endTimeMs: value.endTimeMs };
}

/** Validates bounded query definitions. */
function normalizeSearchFilters(value: unknown): TraceInvestigationBookmarkSearchFilter[] | null {
  if (!Array.isArray(value) || value.length > MAX_TRACE_SEARCH_FILTER_COUNT) {
    return null;
  }
  const filters: TraceInvestigationBookmarkSearchFilter[] = [];
  const filterKeys = new Set<string>();
  for (const candidate of value) {
    if (
      !isStrictRecord(candidate, SEARCH_FILTER_KEYS) ||
      !isBoundedNonemptyString(candidate.query, MAX_FILTER_QUERY_LENGTH) ||
      (candidate.searchScope !== 'name' && candidate.searchScope !== 'all-fields') ||
      (candidate.mode !== 'include' && candidate.mode !== 'exclude') ||
      typeof candidate.enabled !== 'boolean'
    ) {
      return null;
    }
    const filterKey = `${candidate.searchScope}\u0000${candidate.query}`;
    if (filterKeys.has(filterKey)) {
      return null;
    }
    filters.push({
      query: candidate.query,
      searchScope: candidate.searchScope,
      mode: candidate.mode,
      enabled: candidate.enabled,
    });
    filterKeys.add(filterKey);
  }
  const normalizedState = createTraceSearchFilterState(
    filters.map((filter) => ({ ...filter, id: '' })),
  );
  if (
    normalizedState.filters.length !== filters.length ||
    normalizedState.filters.some((filter, index) => {
      const candidate = filters[index];
      return (
        !candidate ||
        filter.query !== candidate.query ||
        filter.searchScope !== candidate.searchScope ||
        filter.mode !== candidate.mode ||
        filter.enabled !== candidate.enabled
      );
    })
  ) {
    return null;
  }
  return filters;
}

/** Validates the allowlisted presentation settings object. */
function normalizeSettings(value: unknown): TraceInvestigationBookmarkSettings | null {
  if (!isStrictRecord(value, SETTINGS_KEYS)) {
    return null;
  }
  if (
    value.theme !== null &&
    value.theme !== 'light' &&
    value.theme !== 'dark' &&
    value.theme !== 'auto'
  ) {
    return null;
  }
  if (
    value.inspectorPresentation !== null &&
    value.inspectorPresentation !== 'overlay' &&
    value.inspectorPresentation !== 'sidebar'
  ) {
    return null;
  }
  if (
    value.minDurationMs !== null &&
    (!isFiniteNumber(value.minDurationMs) ||
      value.minDurationMs < 0 ||
      value.minDurationMs > MAX_MIN_DURATION_MS)
  ) {
    return null;
  }
  return {
    theme: value.theme,
    inspectorPresentation: value.inspectorPresentation,
    minDurationMs: value.minDurationMs,
  } as TraceInvestigationBookmarkSettings;
}

/** Validates a bounded duplicate-free string sequence. */
function normalizeBoundedUniqueStrings(value: unknown, maximumValues: number): string[] | null {
  if (!Array.isArray(value) || value.length > maximumValues) {
    return null;
  }
  const values: string[] = [];
  const seenValues = new Set<string>();
  for (const candidate of value) {
    if (!isBoundedNonemptyString(candidate, MAX_TRACK_ID_LENGTH) || seenValues.has(candidate)) {
      return null;
    }
    values.push(candidate);
    seenValues.add(candidate);
  }
  return values;
}

/** Validates a nullable index against its owning array length. */
function normalizeOptionalIndex(value: unknown, length: number): number | null | undefined {
  if (value === null) {
    return null;
  }
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) < length
    ? (value as number)
    : undefined;
}

/** Returns whether a value is a finite JSON number. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Returns whether a value is a nonempty bounded string. */
function isBoundedNonemptyString(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximumLength;
}

/** Returns whether a plain object has exactly the expected keys. */
function isStrictRecord(
  value: unknown,
  expectedKeys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }
  const keys = Object.keys(value);
  return keys.length === expectedKeys.length && keys.every((key) => expectedKeys.includes(key));
}

const BOOKMARK_KEYS = [
  'version',
  'selectedSpans',
  'focusedSpanIndex',
  'visibleTimeWindow',
  'trackOrder',
  'hiddenTrackIds',
  'searchFilters',
  'isolatedSearchFilterIndex',
  'settings',
] as const;
const SPAN_KEYS = ['spanId', 'processRank'] as const;
const TIME_WINDOW_KEYS = ['startTimeMs', 'endTimeMs'] as const;
const SEARCH_FILTER_KEYS = ['query', 'searchScope', 'mode', 'enabled'] as const;
const SETTINGS_KEYS = ['theme', 'inspectorPresentation', 'minDurationMs'] as const;
