import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { getCommandOptions, isCommandQuery } from './omni-box-command-options';

import type { CommandManager } from '../../panels';
import type { OmniBoxOption, OmniBoxOptionProvider, OmniBoxOptionSorter } from './omni-box-widget';

/** Configuration for loading OmniBox search and command options. */
export type UseOmniBoxOptionsOptions = {
  /** Current input query; providers receive its trimmed form. */
  readonly query: string;
  /** Minimum query length required before loading options. */
  readonly minQueryLength: number;
  /** Idle delay before loading ordinary search options. */
  readonly searchDebounceMs: number;
  /** Stable identity that reloads options when backing search data changes. */
  readonly searchRefreshKey?: unknown;
  /** Optional command registry used for command-mode options. */
  readonly commandManager?: CommandManager;
  /** Query prefix that selects command mode. */
  readonly commandSearchPrefix: string;
  /** Provides ordinary search options. */
  readonly getOptions: OmniBoxOptionProvider;
  /** Reorders or bounds ordinary search options. */
  readonly sortOptions?: OmniBoxOptionSorter;
  /** Resets caller-owned option navigation when a result set changes. */
  readonly onResetActiveOption: () => void;
};

/** Loaded OmniBox option state and lifecycle controls. */
export type UseOmniBoxOptionsResult = {
  /** Options resolved for the current search. */
  readonly options: ReadonlyArray<OmniBoxOption>;
  /** Query corresponding to `options`, or null while replacement options are loading. */
  readonly resolvedOptionsQuery: string | null;
  /** Whether options are loading for the current query. */
  readonly isLoading: boolean;
  /** Cancels pending work while retaining the last resolved options. */
  readonly cancelLoading: () => void;
  /** Cancels pending work and clears all resolved options. */
  readonly clearResults: () => void;
  /** Reruns the current eligible query. */
  readonly refresh: () => void;
};

/** Loads debounced search options while rejecting stale asynchronous results. */
export function useOmniBoxOptions({
  query,
  minQueryLength,
  searchDebounceMs,
  searchRefreshKey,
  commandManager,
  commandSearchPrefix,
  getOptions,
  sortOptions,
  onResetActiveOption,
}: UseOmniBoxOptionsOptions): UseOmniBoxOptionsResult {
  const [options, setOptions] = useState<ReadonlyArray<OmniBoxOption>>([]);
  const [resolvedOptionsQuery, setResolvedOptionsQuery] = useState<string | null>('');
  const [isLoading, setIsLoading] = useState(false);
  const [searchRefreshVersion, setSearchRefreshVersion] = useState(0);
  const requestVersionRef = useRef(0);
  const searchDebounceTimeoutRef = useRef<number | null>(null);
  const normalizedQuery = query.trim();
  const normalizedSearchDebounceMs = normalizeSearchDebounceMs(searchDebounceMs);

  const clearSearchDebounceTimeout = useCallback(() => {
    if (searchDebounceTimeoutRef.current !== null) {
      window.clearTimeout(searchDebounceTimeoutRef.current);
      searchDebounceTimeoutRef.current = null;
    }
  }, []);

  const cancelLoading = useCallback(() => {
    clearSearchDebounceTimeout();
    requestVersionRef.current += 1;
    setIsLoading(false);
  }, [clearSearchDebounceTimeout]);

  const clearResults = useCallback(() => {
    cancelLoading();
    setOptions([]);
    setResolvedOptionsQuery('');
  }, [cancelLoading]);

  const refresh = useCallback(() => {
    if (
      normalizedQuery.length >= minQueryLength &&
      resolvedOptionsQuery !== normalizedQuery &&
      !isLoading &&
      searchDebounceTimeoutRef.current === null
    ) {
      setSearchRefreshVersion((version) => version + 1);
    }
  }, [isLoading, minQueryLength, normalizedQuery, resolvedOptionsQuery]);

  useEffect(() => {
    clearSearchDebounceTimeout();

    if (normalizedQuery.length < minQueryLength) {
      requestVersionRef.current += 1;
      setOptions([]);
      setResolvedOptionsQuery(normalizedQuery);
      onResetActiveOption();
      setIsLoading(false);
      return;
    }

    const requestVersion = requestVersionRef.current + 1;
    requestVersionRef.current = requestVersion;
    setResolvedOptionsQuery(null);
    onResetActiveOption();
    setIsLoading(true);

    const isCommandSearch =
      commandManager && isCommandQuery(normalizedQuery, commandManager, commandSearchPrefix);
    const loadOptions = () => {
      const nextOptions = isCommandSearch
        ? getCommandOptions(commandManager, normalizedQuery, commandSearchPrefix)
        : getOptions(normalizedQuery);

      Promise.resolve(nextOptions)
        .then((resolvedOptions) => {
          if (requestVersionRef.current !== requestVersion) {
            return;
          }
          setOptions(
            isCommandSearch || !sortOptions ? resolvedOptions : sortOptions(resolvedOptions),
          );
          setResolvedOptionsQuery(normalizedQuery);
          onResetActiveOption();
        })
        .catch(() => {
          if (requestVersionRef.current !== requestVersion) {
            return;
          }
          setOptions([]);
          setResolvedOptionsQuery(normalizedQuery);
          onResetActiveOption();
        })
        .finally(() => {
          if (requestVersionRef.current === requestVersion) {
            setIsLoading(false);
          }
        });
    };

    if (isCommandSearch || normalizedSearchDebounceMs === 0) {
      loadOptions();
      return;
    }

    searchDebounceTimeoutRef.current = window.setTimeout(() => {
      searchDebounceTimeoutRef.current = null;
      loadOptions();
    }, normalizedSearchDebounceMs);

    return clearSearchDebounceTimeout;
  }, [
    clearSearchDebounceTimeout,
    commandManager,
    commandSearchPrefix,
    getOptions,
    minQueryLength,
    normalizedSearchDebounceMs,
    onResetActiveOption,
    normalizedQuery,
    query,
    searchRefreshKey,
    searchRefreshVersion,
    sortOptions,
  ]);

  useEffect(() => clearSearchDebounceTimeout, [clearSearchDebounceTimeout]);

  return {
    options,
    resolvedOptionsQuery,
    isLoading,
    cancelLoading,
    clearResults,
    refresh,
  };
}

/** Returns a safe non-negative search debounce delay. */
function normalizeSearchDebounceMs(searchDebounceMs: number): number {
  return Number.isFinite(searchDebounceMs) ? Math.max(0, searchDebounceMs) : 0;
}
