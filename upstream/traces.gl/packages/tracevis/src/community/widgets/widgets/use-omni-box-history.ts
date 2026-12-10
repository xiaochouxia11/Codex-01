import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';

import type { OmniBoxOption } from './omni-box-widget';

/** Configuration for persisted OmniBox query history. */
export type UseOmniBoxHistoryOptions = {
  /** Whether selected search queries should be remembered. */
  readonly rememberQueries: boolean;
  /** Maximum number of distinct recent queries to retain. */
  readonly maxRememberedQueryCount: number;
  /** Local-storage key used to persist recent queries. */
  readonly queryHistoryStorageKey?: string;
};

/** State and actions for persisted OmniBox query history. */
export type UseOmniBoxHistoryResult = {
  /** Recent queries represented as selectable OmniBox options. */
  readonly queryHistoryOptions: ReadonlyArray<OmniBoxOption>;
  /** Records one query when query history is enabled. */
  readonly rememberQuery: (query: string) => void;
};

/** Manages persisted recent-query options for an OmniBox. */
export function useOmniBoxHistory({
  rememberQueries,
  maxRememberedQueryCount,
  queryHistoryStorageKey,
}: UseOmniBoxHistoryOptions): UseOmniBoxHistoryResult {
  const [rememberedQueries, setRememberedQueries] = useState<ReadonlyArray<string>>(() =>
    rememberQueries ? readRememberedQueries(queryHistoryStorageKey) : [],
  );

  useEffect(() => {
    setRememberedQueries(rememberQueries ? readRememberedQueries(queryHistoryStorageKey) : []);
  }, [queryHistoryStorageKey, rememberQueries]);

  const rememberQuery = useCallback(
    (queryToRemember: string) => {
      if (!rememberQueries) {
        return;
      }

      setRememberedQueries((currentQueries) => {
        const nextQueries = addRememberedQuery(
          currentQueries,
          queryToRemember,
          maxRememberedQueryCount,
        );
        writeRememberedQueries(queryHistoryStorageKey, nextQueries);
        return nextQueries;
      });
    },
    [maxRememberedQueryCount, queryHistoryStorageKey, rememberQueries],
  );

  const queryHistoryOptions = useMemo<ReadonlyArray<OmniBoxOption>>(
    () =>
      rememberedQueries.map((rememberedQuery, index) => ({
        id: `query-history-${index}`,
        label: rememberedQuery,
        value: rememberedQuery,
        description: 'Recent search',
      })),
    [rememberedQueries],
  );

  return { queryHistoryOptions, rememberQuery };
}

/** Reads valid query strings from local storage. */
function readRememberedQueries(storageKey: string | undefined): ReadonlyArray<string> {
  if (!storageKey || typeof window === 'undefined') {
    return [];
  }

  try {
    const storedValue = window.localStorage.getItem(storageKey);
    if (!storedValue) {
      return [];
    }

    const parsedValue = JSON.parse(storedValue);
    if (!Array.isArray(parsedValue)) {
      return [];
    }

    return parsedValue.filter((value): value is string => typeof value === 'string');
  } catch {
    return [];
  }
}

/** Persists query strings without allowing storage failures to break search. */
function writeRememberedQueries(
  storageKey: string | undefined,
  queries: ReadonlyArray<string>,
): void {
  if (!storageKey || typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(storageKey, JSON.stringify(queries));
  } catch {
    // Ignore storage failures so private browsing and full storage do not break search.
  }
}

/** Adds one normalized query to the front of a bounded distinct history. */
function addRememberedQuery(
  queries: ReadonlyArray<string>,
  query: string,
  maxQueryCount: number,
): ReadonlyArray<string> {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) {
    return queries;
  }

  const nextQueries = [
    normalizedQuery,
    ...queries.filter((rememberedQuery) => rememberedQuery !== normalizedQuery),
  ];
  return nextQueries.slice(0, Math.max(1, maxQueryCount));
}
