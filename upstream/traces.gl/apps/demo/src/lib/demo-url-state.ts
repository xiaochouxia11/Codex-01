const MAX_TRACE_ID_LENGTH = 256;
const MAX_SELECTED_SPANS = 16;
const MAX_TRACK_IDS = 256;
const MAX_TRACK_ID_LENGTH = 256;
const MAX_SPAN_ID_LENGTH = 4096;
const MAX_FILTER_QUERY_LENGTH = 4096;
const MAX_NUMERIC_PARAMETER_LENGTH = 32;
const MAX_MIN_DURATION_MS = 1_000_000_000;
const BOOKMARK_VERSION_PARAMETER = 'bookmark';
const LEGACY_BOOKMARK_PARAMETER = 'view';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_ENCODED_BOOKMARK_LENGTH = Math.ceil((MAX_TRACE_INVESTIGATION_BOOKMARK_LENGTH * 4) / 3);
const MAX_DEMO_URL_SEARCH_LENGTH = 16 * 1024;

/** Inspector placements supported by the standalone demo URL contract. */
export type TracevisDemoInspectorPresentation = 'overlay' | 'sidebar';

/** Theme modes supported by the standalone demo URL contract. */
export type TracevisDemoTheme = 'light' | 'dark' | 'auto';

/** Shareable trace and span state encoded by the standalone demo URL. */
export type TracevisDemoUrlState = {
  /** Ordered built-in example ids loaded into detailed comparison or small-multiples slots. */
  traceIds: readonly string[];
  /** Stable external span id selected after the primary trace loads. */
  spanId: string | null;
  /** Optional stable process rank used to disambiguate repeated span ids. */
  processRank: number | null;
  /** Whether the selected span should be restored in focused-selection mode. */
  focused: boolean;
  /** Optional inspector placement to restore after local preferences load. */
  inspectorPresentation: TracevisDemoInspectorPresentation | null;
  /** Optional viewer theme to restore. */
  theme: TracevisDemoTheme | null;
  /** Optional minimum displayed span duration in milliseconds. */
  minDurationMs: number | null;
  /** Presentation-only process order restored after the primary trace loads. */
  trackOrder: readonly string[];
  /** Stable process ids hidden from the primary timeline. */
  hiddenTrackIds: readonly string[];
  /** Valid portable investigation bookmark, or null when legacy parameters are used. */
  bookmark?: TraceInvestigationBookmarkV1 | null;
};

/** Parses bounded standalone-demo state from one URL query string. */
export function parseTracevisDemoUrlState(search: string): TracevisDemoUrlState {
  const searchParams = new URLSearchParams(search);
  const compactBookmarkDeclared = searchParams.has(BOOKMARK_VERSION_PARAMETER);
  const legacySerializedBookmark = searchParams.get(LEGACY_BOOKMARK_PARAMETER);
  const bookmark = compactBookmarkDeclared
    ? parseCompactBookmark(searchParams)
    : legacySerializedBookmark
      ? parseLegacyUrlBookmark(legacySerializedBookmark)
      : null;
  const traceIds: string[] = [];
  for (const traceId of searchParams.getAll('trace')) {
    if (
      traceId.length === 0 ||
      traceId.length > MAX_TRACE_ID_LENGTH ||
      traceIds.includes(traceId)
    ) {
      continue;
    }
    traceIds.push(traceId);
    if (traceIds.length === MAX_TRACE_SMALL_MULTIPLES) {
      break;
    }
  }

  const rawSpanId = compactBookmarkDeclared ? null : searchParams.get('span');
  const spanId = rawSpanId && rawSpanId.length <= MAX_SPAN_ID_LENGTH ? rawSpanId : null;
  const rawProcessRank = compactBookmarkDeclared ? null : searchParams.get('process');
  const parsedProcessRank = rawProcessRank === null ? Number.NaN : Number(rawProcessRank);
  const processRank =
    rawProcessRank !== '' && Number.isSafeInteger(parsedProcessRank) ? parsedProcessRank : null;
  const inspectorPresentation = compactBookmarkDeclared
    ? null
    : parseEnumParameter(searchParams.get('inspector'), ['overlay', 'sidebar']);
  const theme = compactBookmarkDeclared
    ? null
    : parseEnumParameter(searchParams.get('theme'), ['light', 'dark', 'auto']);
  const minDurationMs = parseBoundedNumberParameter(
    compactBookmarkDeclared ? null : searchParams.get('minDurationMs'),
    0,
    MAX_MIN_DURATION_MS,
  );
  const trackOrder = compactBookmarkDeclared
    ? []
    : parseBoundedUniqueStringParameters(
        searchParams,
        'trackOrder',
        MAX_TRACK_IDS,
        MAX_TRACK_ID_LENGTH,
      );
  const hiddenTrackIds = compactBookmarkDeclared
    ? []
    : parseBoundedUniqueStringParameters(
        searchParams,
        'hiddenTrack',
        MAX_TRACK_IDS,
        MAX_TRACK_ID_LENGTH,
      );

  const primaryBookmarkedSpan = bookmark
    ? (bookmark.selectedSpans[bookmark.focusedSpanIndex ?? 0] ?? null)
    : null;
  return {
    traceIds,
    spanId: primaryBookmarkedSpan?.spanId ?? spanId,
    processRank: primaryBookmarkedSpan?.processRank ?? (spanId === null ? null : processRank),
    focused:
      bookmark !== null
        ? bookmark.focusedSpanIndex !== null
        : !compactBookmarkDeclared && spanId !== null && searchParams.get('focus') === '1',
    inspectorPresentation: bookmark?.settings.inspectorPresentation ?? inspectorPresentation,
    theme: bookmark?.settings.theme ?? theme,
    minDurationMs: bookmark?.settings.minDurationMs ?? minDurationMs,
    trackOrder: bookmark?.trackOrder ?? trackOrder,
    hiddenTrackIds: bookmark?.hiddenTrackIds ?? hiddenTrackIds,
    bookmark,
  };
}

/** Serializes a portable bookmark beside demo-owned trace source selection. */
export function buildTracevisDemoBookmarkUrlSearch(
  currentSearch: string,
  traceIds: readonly string[],
  bookmark: Readonly<TraceInvestigationBookmarkV1>,
): string | null {
  const serializedBookmark = serializeTraceInvestigationBookmark(bookmark);
  if (!serializedBookmark) {
    return null;
  }
  const normalizedBookmark = parseTraceInvestigationBookmark(serializedBookmark);
  if (!normalizedBookmark) {
    return null;
  }
  const clearedSearch = buildTracevisDemoUrlSearch(currentSearch, {
    traceIds,
    spanId: null,
    processRank: null,
    focused: false,
    inspectorPresentation: null,
    theme: null,
    minDurationMs: null,
    trackOrder: [],
    hiddenTrackIds: [],
    bookmark: null,
  });
  const searchParams = new URLSearchParams(clearedSearch);
  searchParams.set(BOOKMARK_VERSION_PARAMETER, '1');
  for (const selectedSpan of normalizedBookmark.selectedSpans) {
    searchParams.append('span', `${selectedSpan.processRank ?? '-'}:${selectedSpan.spanId}`);
  }
  if (normalizedBookmark.focusedSpanIndex !== null) {
    searchParams.set('focus', String(normalizedBookmark.focusedSpanIndex));
  }
  if (normalizedBookmark.visibleTimeWindow) {
    searchParams.set('start', String(normalizedBookmark.visibleTimeWindow.startTimeMs));
    searchParams.set('end', String(normalizedBookmark.visibleTimeWindow.endTimeMs));
  }
  appendBoundedUniqueStringParameters(
    searchParams,
    'trackOrder',
    normalizedBookmark.trackOrder,
    MAX_TRACK_IDS,
    MAX_TRACK_ID_LENGTH,
  );
  appendBoundedUniqueStringParameters(
    searchParams,
    'hiddenTrack',
    normalizedBookmark.hiddenTrackIds,
    MAX_TRACK_IDS,
    MAX_TRACK_ID_LENGTH,
  );
  for (const filter of normalizedBookmark.searchFilters) {
    const scope = filter.searchScope === 'all-fields' ? 'all' : filter.searchScope;
    searchParams.append(
      'filter',
      `${filter.mode}:${scope}:${filter.enabled ? '1' : '0'}:${filter.query}`,
    );
  }
  if (normalizedBookmark.isolatedSearchFilterIndex !== null) {
    searchParams.set('isolate', String(normalizedBookmark.isolatedSearchFilterIndex));
  }
  if (normalizedBookmark.settings.inspectorPresentation) {
    searchParams.set('inspector', normalizedBookmark.settings.inspectorPresentation);
  }
  if (normalizedBookmark.settings.theme) {
    searchParams.set('theme', normalizedBookmark.settings.theme);
  }
  if (normalizedBookmark.settings.minDurationMs !== null) {
    searchParams.set('minDurationMs', String(normalizedBookmark.settings.minDurationMs));
  }
  const serializedSearch = serializeUrlSearchParams(searchParams);
  if (serializedSearch.length > MAX_DEMO_URL_SEARCH_LENGTH) {
    return null;
  }
  return serializedSearch ? `?${serializedSearch}` : '';
}

/** Clears demo trace parameters while retaining unrelated host parameters and supplied preferences. */
export function buildTracevisDemoUiUrlSearch(
  currentSearch: string,
  preferences: Pick<TracevisDemoUrlState, 'inspectorPresentation' | 'theme' | 'minDurationMs'>,
): string {
  return buildTracevisDemoUrlSearch(currentSearch, {
    ...preferences,
    traceIds: [],
    spanId: null,
    processRank: null,
    focused: false,
    trackOrder: [],
    hiddenTrackIds: [],
    bookmark: null,
  });
}

/** Serializes standalone-demo state while preserving unrelated query parameters. */
export function buildTracevisDemoUrlSearch(
  currentSearch: string,
  state: TracevisDemoUrlState,
): string {
  const searchParams = new URLSearchParams(currentSearch);
  searchParams.delete('trace');
  searchParams.delete('span');
  searchParams.delete('process');
  searchParams.delete('focus');
  searchParams.delete('inspector');
  searchParams.delete('theme');
  searchParams.delete('minDurationMs');
  searchParams.delete('trackOrder');
  searchParams.delete('hiddenTrack');
  searchParams.delete('start');
  searchParams.delete('end');
  searchParams.delete('filter');
  searchParams.delete('isolate');
  searchParams.delete(BOOKMARK_VERSION_PARAMETER);
  searchParams.delete(LEGACY_BOOKMARK_PARAMETER);

  appendBoundedUniqueStringParameters(
    searchParams,
    'trace',
    state.traceIds,
    MAX_TRACE_SMALL_MULTIPLES,
    MAX_TRACE_ID_LENGTH,
  );
  if (state.spanId && state.spanId.length <= MAX_SPAN_ID_LENGTH) {
    searchParams.set('span', state.spanId);
    if (state.processRank !== null && Number.isSafeInteger(state.processRank)) {
      searchParams.set('process', String(state.processRank));
    }
    if (state.focused) {
      searchParams.set('focus', '1');
    }
  }
  if (state.inspectorPresentation) {
    searchParams.set('inspector', state.inspectorPresentation);
  }
  if (state.theme) {
    searchParams.set('theme', state.theme);
  }
  if (
    state.minDurationMs !== null &&
    Number.isFinite(state.minDurationMs) &&
    state.minDurationMs >= 0 &&
    state.minDurationMs <= MAX_MIN_DURATION_MS
  ) {
    searchParams.set('minDurationMs', String(state.minDurationMs));
  }
  appendBoundedUniqueStringParameters(
    searchParams,
    'trackOrder',
    state.trackOrder,
    MAX_TRACK_IDS,
    MAX_TRACK_ID_LENGTH,
  );
  appendBoundedUniqueStringParameters(
    searchParams,
    'hiddenTrack',
    state.hiddenTrackIds,
    MAX_TRACK_IDS,
    MAX_TRACK_ID_LENGTH,
  );

  const serializedSearch = searchParams.toString();
  return serializedSearch ? `?${serializedSearch}` : '';
}

/** Reads a bounded, duplicate-free sequence of string query parameters. */
function parseBoundedUniqueStringParameters(
  searchParams: URLSearchParams,
  name: string,
  maximumValues: number,
  maximumValueLength: number,
): string[] {
  const values: string[] = [];
  for (const value of searchParams.getAll(name)) {
    if (value.length === 0 || value.length > maximumValueLength || values.includes(value)) {
      continue;
    }
    values.push(value);
    if (values.length === maximumValues) {
      break;
    }
  }
  return values;
}

/** Appends one bounded, duplicate-free sequence of string query parameters. */
function appendBoundedUniqueStringParameters(
  searchParams: URLSearchParams,
  name: string,
  values: readonly string[],
  maximumValues: number,
  maximumValueLength: number,
): void {
  const appendedValues = new Set<string>();
  for (const value of values) {
    if (appendedValues.size === maximumValues) {
      break;
    }
    if (value.length === 0 || value.length > maximumValueLength || appendedValues.has(value)) {
      continue;
    }
    searchParams.append(name, value);
    appendedValues.add(value);
  }
}

/** Resolves a URL span id against a loaded graph, preferring its process-scoped identity. */
export function resolveTracevisDemoUrlSpanRef(
  traceGraph: TraceGraph,
  spanId: TraceSpanId,
  processRank: number | null,
): SpanRef | null {
  if (processRank !== null) {
    for (const processRef of traceGraph.getProcessRefs()) {
      if (traceGraph.getProcessSourceByRef(processRef)?.rankNum !== processRank) {
        continue;
      }
      const spanRef = traceGraph.getProcessScopedSpanRef(processRef, spanId);
      if (spanRef !== null) {
        return spanRef;
      }
      break;
    }
  }
  return traceGraph.getSpanRefById(spanId);
}

/** Parses the legacy base64url bookmark while retaining the original JSON compatibility format. */
function parseLegacyUrlBookmark(value: string): TraceInvestigationBookmarkV1 | null {
  const decodedBookmark = decodeBase64Url(value);
  return (
    (decodedBookmark ? parseTraceInvestigationBookmark(decodedBookmark) : null) ??
    parseTraceInvestigationBookmark(value)
  );
}

/** Decodes one bounded unpadded base64url payload to UTF-8. */
function decodeBase64Url(value: string): string | null {
  if (
    value.length === 0 ||
    value.length > MAX_ENCODED_BOOKMARK_LENGTH ||
    !BASE64URL_PATTERN.test(value)
  ) {
    return null;
  }
  try {
    const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
    const paddedBase64 = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const binary = atob(paddedBase64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Parses the readable, default-omitting version-one bookmark query contract. */
function parseCompactBookmark(searchParams: URLSearchParams): TraceInvestigationBookmarkV1 | null {
  const bookmarkVersions = searchParams.getAll(BOOKMARK_VERSION_PARAMETER);
  if (bookmarkVersions.length === 0) {
    return null;
  }
  if (bookmarkVersions.length !== 1 || bookmarkVersions[0] !== '1') {
    return null;
  }

  const selectedSpans = parseCompactSelectedSpans(searchParams.getAll('span'));
  const trackOrder = parseStrictBoundedUniqueStringParameters(
    searchParams,
    'trackOrder',
    MAX_TRACK_IDS,
    MAX_TRACK_ID_LENGTH,
  );
  const hiddenTrackIds = parseStrictBoundedUniqueStringParameters(
    searchParams,
    'hiddenTrack',
    MAX_TRACK_IDS,
    MAX_TRACK_ID_LENGTH,
  );
  const searchFilters = parseCompactSearchFilters(searchParams.getAll('filter'));
  if (!selectedSpans || !trackOrder || !hiddenTrackIds || !searchFilters) {
    return null;
  }

  const focus = readOptionalSingleParameter(searchParams, 'focus');
  const start = readOptionalSingleParameter(searchParams, 'start');
  const end = readOptionalSingleParameter(searchParams, 'end');
  const isolate = readOptionalSingleParameter(searchParams, 'isolate');
  const theme = readOptionalSingleParameter(searchParams, 'theme');
  const inspector = readOptionalSingleParameter(searchParams, 'inspector');
  const minDuration = readOptionalSingleParameter(searchParams, 'minDurationMs');
  if (
    !focus.valid ||
    !start.valid ||
    !end.valid ||
    !isolate.valid ||
    !theme.valid ||
    !inspector.valid ||
    !minDuration.valid
  ) {
    return null;
  }

  const focusedSpanIndex = parseOptionalBoundedIndex(focus.value, selectedSpans.length);
  const isolatedSearchFilterIndex = parseOptionalBoundedIndex(isolate.value, searchFilters.length);
  const visibleTimeWindow = parseCompactTimeWindow(start.value, end.value);
  const parsedTheme = theme.value
    ? parseEnumParameter(theme.value, ['light', 'dark', 'auto'])
    : null;
  const inspectorPresentation = inspector.value
    ? parseEnumParameter(inspector.value, ['overlay', 'sidebar'])
    : null;
  const minDurationMs = minDuration.value
    ? parseBoundedNumberParameter(minDuration.value, 0, MAX_MIN_DURATION_MS)
    : null;
  if (
    focusedSpanIndex === undefined ||
    isolatedSearchFilterIndex === undefined ||
    visibleTimeWindow === undefined ||
    (theme.value !== null && parsedTheme === null) ||
    (inspector.value !== null && inspectorPresentation === null) ||
    (minDuration.value !== null && minDurationMs === null)
  ) {
    return null;
  }

  return parseTraceInvestigationBookmark(
    JSON.stringify({
      version: 1,
      selectedSpans,
      focusedSpanIndex,
      visibleTimeWindow,
      trackOrder,
      hiddenTrackIds,
      searchFilters,
      isolatedSearchFilterIndex,
      settings: { theme: parsedTheme, inspectorPresentation, minDurationMs },
    }),
  );
}

/** Parses readable process-scoped span identities from repeated `span` parameters. */
function parseCompactSelectedSpans(
  values: readonly string[],
): TraceInvestigationBookmarkV1['selectedSpans'] | null {
  if (values.length > MAX_SELECTED_SPANS) {
    return null;
  }
  const selectedSpans: Array<{ spanId: string; processRank: number | null }> = [];
  for (const value of values) {
    const separatorIndex = value.indexOf(':');
    if (separatorIndex <= 0) {
      return null;
    }
    const rawProcessRank = value.slice(0, separatorIndex);
    const spanId = value.slice(separatorIndex + 1);
    const parsedProcessRank = rawProcessRank === '-' ? null : Number(rawProcessRank);
    if (
      spanId.length === 0 ||
      spanId.length > MAX_SPAN_ID_LENGTH ||
      (parsedProcessRank !== null && !Number.isSafeInteger(parsedProcessRank))
    ) {
      return null;
    }
    selectedSpans.push({ spanId, processRank: parsedProcessRank });
  }
  return selectedSpans;
}

/** Parses compact mode, scope, enabled, and query tuples from repeated filter parameters. */
function parseCompactSearchFilters(
  values: readonly string[],
): TraceInvestigationBookmarkV1['searchFilters'] | null {
  if (values.length > MAX_TRACE_SEARCH_FILTER_COUNT) {
    return null;
  }
  const filters: Array<TraceInvestigationBookmarkV1['searchFilters'][number]> = [];
  for (const value of values) {
    const firstSeparator = value.indexOf(':');
    const secondSeparator = value.indexOf(':', firstSeparator + 1);
    const thirdSeparator = value.indexOf(':', secondSeparator + 1);
    if (
      firstSeparator <= 0 ||
      secondSeparator <= firstSeparator ||
      thirdSeparator <= secondSeparator
    ) {
      return null;
    }
    const mode = value.slice(0, firstSeparator);
    const rawScope = value.slice(firstSeparator + 1, secondSeparator);
    const rawEnabled = value.slice(secondSeparator + 1, thirdSeparator);
    const query = value.slice(thirdSeparator + 1);
    if (
      (mode !== 'include' && mode !== 'exclude') ||
      (rawScope !== 'name' && rawScope !== 'all') ||
      (rawEnabled !== '0' && rawEnabled !== '1') ||
      query.length === 0 ||
      query.length > MAX_FILTER_QUERY_LENGTH
    ) {
      return null;
    }
    filters.push({
      query,
      searchScope: rawScope === 'all' ? 'all-fields' : 'name',
      mode,
      enabled: rawEnabled === '1',
    });
  }
  return filters;
}

/** Parses the optional visible time window, requiring both finite endpoints together. */
function parseCompactTimeWindow(
  rawStart: string | null,
  rawEnd: string | null,
): TraceInvestigationBookmarkV1['visibleTimeWindow'] | undefined {
  if (rawStart === null && rawEnd === null) {
    return null;
  }
  if (rawStart === null || rawEnd === null) {
    return undefined;
  }
  const startTimeMs = parseFiniteNumberParameter(rawStart);
  const endTimeMs = parseFiniteNumberParameter(rawEnd);
  return startTimeMs !== null && endTimeMs !== null && endTimeMs > startTimeMs
    ? { startTimeMs, endTimeMs }
    : undefined;
}

/** Parses an optional array index and distinguishes malformed values from absence. */
function parseOptionalBoundedIndex(
  value: string | null,
  length: number,
): number | null | undefined {
  if (value === null) {
    return null;
  }
  const parsedValue = parseFiniteNumberParameter(value);
  return parsedValue !== null && Number.isSafeInteger(parsedValue) && parsedValue < length
    ? parsedValue
    : undefined;
}

/** Reads at most one instance of a scalar query parameter. */
function readOptionalSingleParameter(
  searchParams: URLSearchParams,
  name: string,
): { valid: boolean; value: string | null } {
  const values = searchParams.getAll(name);
  return values.length <= 1
    ? { valid: true, value: values[0] ?? null }
    : { valid: false, value: null };
}

/** Parses a strict bounded duplicate-free repeated string parameter. */
function parseStrictBoundedUniqueStringParameters(
  searchParams: URLSearchParams,
  name: string,
  maximumValues: number,
  maximumValueLength: number,
): string[] | null {
  const values = searchParams.getAll(name);
  if (values.length > maximumValues) {
    return null;
  }
  const uniqueValues = new Set(values);
  return uniqueValues.size === values.length &&
    values.every((value) => value.length > 0 && value.length <= maximumValueLength)
    ? values
    : null;
}

/** Parses one allowlisted URL enum value. */
function parseEnumParameter<const Value extends string>(
  value: string | null,
  allowedValues: readonly Value[],
): Value | null {
  return value !== null && allowedValues.some((allowedValue) => allowedValue === value)
    ? (value as Value)
    : null;
}

/** Parses one finite, bounded numeric URL value without accepting oversized input strings. */
function parseBoundedNumberParameter(
  value: string | null,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null || value.length === 0 || value.length > MAX_NUMERIC_PARAMETER_LENGTH) {
    return null;
  }
  const parsedValue = Number(value);
  return Number.isFinite(parsedValue) && parsedValue >= minimum && parsedValue <= maximum
    ? parsedValue
    : null;
}

/** Parses one finite number without accepting oversized input strings. */
function parseFiniteNumberParameter(value: string): number | null {
  if (value.length === 0 || value.length > MAX_NUMERIC_PARAMETER_LENGTH) {
    return null;
  }
  const parsedValue = Number(value);
  return Number.isFinite(parsedValue) ? parsedValue : null;
}
import {
  MAX_TRACE_INVESTIGATION_BOOKMARK_LENGTH,
  MAX_TRACE_SMALL_MULTIPLES,
  MAX_TRACE_SEARCH_FILTER_COUNT,
  parseTraceInvestigationBookmark,
  serializeTraceInvestigationBookmark,
} from 'traces.gl/trace-layers/trace';
import { serializeUrlSearchParams } from 'traces.gl/panels';

import type {
  SpanRef,
  TraceGraph,
  TraceInvestigationBookmarkV1,
  TraceSpanId,
} from 'traces.gl/trace-layers/trace';
