import type { TraceGraph } from './trace-graph';
import type { TraceGraphSpanSearchRecord, TraceSpanSearchScope } from './trace-graph-types';
import type { SpanRef } from './trace-types';

const TRACE_SPAN_PLAIN_TEXT_QUERY = Symbol('trace-span-plain-text-query');
const TRACE_SPAN_EXACT_EXTERNAL_ID_QUERY = Symbol('trace-span-exact-external-id-query');
const TRACE_SPAN_EXACT_NAME_QUERY = Symbol('trace-span-exact-name-query');

/** Shared bounded result count for loaded-span search surfaces. */
export const DEFAULT_TRACE_SPAN_SEARCH_RESULT_LIMIT = 100;

/** One shared loaded-span candidate pass used by every interactive span search surface. */
export type TraceSpanSearchCandidates = {
  /** Duration-ranked records retained for bounded suggestion lists. */
  readonly records: readonly TraceGraphSpanSearchRecord[];
  /** Loaded matching span refs, or an empty set when ref collection was disabled. */
  readonly matchingSpanRefs: ReadonlySet<SpanRef>;
  /** Total number of loaded matches found by the complete scan. */
  readonly matchCount: number;
  /** Whether the bounded record list omits additional loaded matches. */
  readonly isCapped: boolean;
};

/** Optional memory policy for one loaded-span candidate scan. */
export type TraceSpanSearchCandidateOptions = {
  /** Whether to retain every matching ref for graph highlighting; defaults to true. */
  readonly collectMatchingSpanRefs?: boolean;
  /** Fields matched by suggestion queries; interactive searches default to span names. */
  readonly searchScope?: TraceSpanSearchScope;
};

/**
 * Searches one graph with the shared Omnibox matcher, candidate scope, cap, and ranking.
 *
 * @param traceGraph - Active graph whose ready stored spans are searched.
 * @param query - Plain substring, slash-delimited regular expression, or exact external span id.
 * @param limit - Maximum number of duration-ranked records retained for suggestions.
 * @param options - Optional search scope and policy controlling whether matching refs are retained.
 * @returns Bounded ranked records, total match metadata, and optionally every matching ref.
 */
export function searchTraceSpanCandidates(
  traceGraph: Readonly<TraceGraph>,
  query: string,
  limit = DEFAULT_TRACE_SPAN_SEARCH_RESULT_LIMIT,
  options: TraceSpanSearchCandidateOptions = {},
): TraceSpanSearchCandidates {
  const matchesQuery = createTraceSpanOmniBoxSearchPredicate(query);
  const normalizedLimit = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 0;
  if (!matchesQuery || normalizedLimit === 0) {
    return {
      records: [],
      matchingSpanRefs: new Set<SpanRef>(),
      matchCount: 0,
      isCapped: false,
    };
  }

  const matchingSpanRefs = new Set<SpanRef>();
  const matchCollector =
    options.collectMatchingSpanRefs === false ? new TraceSpanMatchCounter() : matchingSpanRefs;
  const records: TraceGraphSpanSearchRecord[] = [];
  traceGraph.searchSpans(
    matchesQuery,
    (record) => insertTraceSpanSearchRecordByDuration(records, record, normalizedLimit),
    normalizedLimit,
    matchCollector,
    { searchScope: options.searchScope ?? 'name' },
  );
  return {
    records,
    matchingSpanRefs,
    matchCount: matchCollector.size,
    isCapped: matchCollector.size > records.length,
  };
}

/** Counts the graph's unique span-match visits without retaining a potentially massive ref set. */
class TraceSpanMatchCounter extends Set<SpanRef> {
  private matchCount = 0;

  override add(_spanRef: SpanRef): this {
    this.matchCount += 1;
    return this;
  }

  override get size(): number {
    return this.matchCount;
  }
}

/**
 * Builds one span-name matcher shared by interactive Omnibox search and deep-link defaults.
 *
 * Plain text queries use case-insensitive substring matching. Slash-delimited queries such as
 * `/all_.*reduce/i` are treated as regular expressions; invalid expressions do not match.
 */
export function createTraceSpanNameSearchPredicate(
  query: string,
): ((searchText: string) => boolean) | null {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) {
    return null;
  }

  if (normalizedQuery.startsWith('/')) {
    const regex = parseTraceSpanNameRegexQuery(normalizedQuery);
    if (!regex) {
      return () => false;
    }
    return tagTraceSpanNameSearchPredicate((searchText) => {
      regex.lastIndex = 0;
      return regex.test(searchText);
    }, null);
  }

  const normalizedTextQuery = normalizedQuery.toLowerCase();
  return tagTraceSpanNameSearchPredicate(
    (searchText) => normalizeTraceSpanPlainSearchText(searchText).includes(normalizedTextQuery),
    normalizedTextQuery,
  );
}

/** Inserts one record into a bounded duration-descending result collection. */
function insertTraceSpanSearchRecordByDuration(
  records: TraceGraphSpanSearchRecord[],
  record: TraceGraphSpanSearchRecord,
  limit: number,
): void {
  const durationMs = normalizeSearchDurationMs(record.primaryTiming.durationMs);
  let low = 0;
  let high = records.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const middleDurationMs = normalizeSearchDurationMs(
      records[middle]?.primaryTiming.durationMs ?? Number.NaN,
    );
    if (middleDurationMs >= durationMs) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  if (low >= limit) {
    return;
  }
  records.splice(low, 0, record);
  if (records.length > limit) {
    records.pop();
  }
}

/** Normalizes invalid durations behind every finite duration during ranking. */
function normalizeSearchDurationMs(durationMs: number): number {
  return Number.isFinite(durationMs) ? durationMs : Number.NEGATIVE_INFINITY;
}

/**
 * Builds one Omnibox span matcher that preserves name search while carrying an exact external id.
 *
 * The callable matcher keeps the existing name/source/keyword substring and regexp behavior.
 * Trace search implementations read the attached raw query separately so external_span_id
 * matches remain case-sensitive equality checks instead of entering partial text search.
 */
export function createTraceSpanOmniBoxSearchPredicate(
  query: string,
): ((searchText: string) => boolean) | null {
  const normalizedQuery = query.trim();
  const predicate = createTraceSpanNameSearchPredicate(normalizedQuery);
  if (!predicate) {
    return null;
  }

  Object.defineProperty(predicate, TRACE_SPAN_EXACT_EXTERNAL_ID_QUERY, {
    value: normalizedQuery,
  });
  return predicate;
}

/**
 * Builds one exact span-name matcher for navigation that can use chunk UTF-8 indexes.
 *
 * The callable predicate preserves the lowercase name-only contract used by graph scans while
 * carrying the original case-sensitive name for Arrow exact-match fast paths.
 */
export function createTraceSpanExactNameSearchPredicate(
  spanName: string,
): (searchText: string) => boolean {
  const normalizedSpanName = spanName.toLowerCase();
  const predicate = (searchText: string) => searchText === normalizedSpanName;
  Object.defineProperty(predicate, TRACE_SPAN_EXACT_NAME_QUERY, {
    value: spanName,
  });
  return predicate;
}

/** Returns the lowercase plain-text query attached by the shared span-search predicate factory. */
export function getTraceSpanPlainTextQuery(
  predicate: (searchText: string) => boolean,
): string | null {
  const plainTextQuery = (
    predicate as {
      readonly [TRACE_SPAN_PLAIN_TEXT_QUERY]?: unknown;
    }
  )[TRACE_SPAN_PLAIN_TEXT_QUERY];
  return typeof plainTextQuery === 'string' ? plainTextQuery : null;
}

/** Returns the case-sensitive external id query attached by the Omnibox predicate factory. */
export function getTraceSpanExactExternalIdQuery(
  predicate: (searchText: string) => boolean,
): string | null {
  const externalIdQuery = (
    predicate as {
      readonly [TRACE_SPAN_EXACT_EXTERNAL_ID_QUERY]?: unknown;
    }
  )[TRACE_SPAN_EXACT_EXTERNAL_ID_QUERY];
  return typeof externalIdQuery === 'string' ? externalIdQuery : null;
}

/** Returns the case-sensitive exact name attached by the same-name navigation predicate. */
export function getTraceSpanExactNameQuery(
  predicate: (searchText: string) => boolean,
): string | null {
  const exactNameQuery = (
    predicate as {
      readonly [TRACE_SPAN_EXACT_NAME_QUERY]?: unknown;
    }
  )[TRACE_SPAN_EXACT_NAME_QUERY];
  return typeof exactNameQuery === 'string' ? exactNameQuery : null;
}

/** Parses slash-delimited span-name regex queries while defaulting to case-insensitive search. */
function parseTraceSpanNameRegexQuery(query: string): RegExp | null {
  const closingSlashIndex = query.lastIndexOf('/');
  if (closingSlashIndex <= 0) {
    return null;
  }

  const pattern = query.slice(1, closingSlashIndex);
  const requestedFlags = query.slice(closingSlashIndex + 1);
  const flags = addMissingTraceSpanRegexFlags(requestedFlags, 'im');
  try {
    return new RegExp(pattern, flags);
  } catch {
    return null;
  }
}

/** Adds default regex flags without duplicating caller-provided flags. */
function addMissingTraceSpanRegexFlags(flags: string, defaults: string): string {
  let nextFlags = flags;
  for (const defaultFlag of defaults) {
    if (!nextFlags.includes(defaultFlag)) {
      nextFlags += defaultFlag;
    }
  }
  return nextFlags;
}

/** Normalizes field-delimited search text for plain substring queries. */
function normalizeTraceSpanPlainSearchText(searchText: string): string {
  return searchText.toLowerCase().replace(/\s+/g, ' ');
}

/** Attaches non-enumerable lowercase plain-text metadata for field-wise search fast paths. */
function tagTraceSpanNameSearchPredicate(
  predicate: (searchText: string) => boolean,
  plainTextQuery: string | null,
): (searchText: string) => boolean {
  Object.defineProperty(predicate, TRACE_SPAN_PLAIN_TEXT_QUERY, {
    value: plainTextQuery,
  });
  return predicate;
}
