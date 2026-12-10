import { useEffect, useState } from 'react';
import { Filter, Trash2 } from 'lucide-react';

import {
  addTraceSearchFilters,
  clearTraceSearchFilters,
  removeTraceSearchFilter,
  showOnlyTraceSearchFilter,
  updateTraceSearchFilter,
} from '../../trace';
import { OMNI_BOX_QUERY_ACTION_EVENT } from '../../../widgets';

import type {
  TraceSearchFilterMode,
  TraceSearchFilterState,
  TraceSpanSearchScope,
} from '../../trace';
import type { OmniBoxQueryActionDetail } from '../../../widgets';
import type { FormEvent } from 'react';

/** OmniBox anchor action that promotes the current query into an inclusion filter. */
export const TRACE_SEARCH_FILTER_OMNIBOX_QUERY_ACTION = 'tracevis.search-filter.add';

/** Props for reusable scoped include/exclude search-filter controls. */
export type TraceSearchFilterControlsProps = {
  /** Optional classes appended to the controls root. */
  readonly className?: string;
  /** Whether query editing and filter actions are disabled. */
  readonly disabled?: boolean;
  /** Stable prefix used by form-control identifiers. */
  readonly id?: string;
  /** Current bounded filter catalog and show-only selection. */
  readonly state: Readonly<TraceSearchFilterState>;
  /** Publishes one complete immutable filter-state replacement. */
  readonly onChange: (state: TraceSearchFilterState) => void;
};

/** Parameters for promoting an OmniBox query into reusable search-filter state. */
export type UseTraceSearchFilterOmniBoxActionParams = {
  /** Mounted OmniBox anchor that dispatches the bubbling query action. */
  readonly anchorElement: HTMLElement | null;
  /** Current bounded filter catalog. */
  readonly state: Readonly<TraceSearchFilterState>;
  /** Publishes the state after adding one name-scoped inclusion query. */
  readonly onChange: (state: TraceSearchFilterState) => void;
  /** Action identifier declared on the OmniBox anchor. */
  readonly queryAction?: string;
};

/** Renders bounded query creation, scope, include/exclude, show-only, and removal controls. */
export function TraceSearchFilterControls({
  className,
  disabled = false,
  id = 'tracevis-search-filter',
  onChange,
  state,
}: TraceSearchFilterControlsProps) {
  const [draftQuery, setDraftQuery] = useState('');
  const [draftMode, setDraftMode] = useState<TraceSearchFilterMode>('include');
  const [draftScope, setDraftScope] = useState<TraceSpanSearchScope>('name');

  const addDraft = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextState = addTraceSearchFilters(state, {
      query: draftQuery,
      mode: draftMode,
      searchScope: draftScope,
    });
    if (nextState !== state) {
      onChange(nextState);
      setDraftQuery('');
    }
  };

  return (
    <section aria-label="Span search filters" className={`min-w-0 space-y-2 ${className ?? ''}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Filter aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h3 className="text-xs font-medium text-foreground">Span search filters</h3>
            <p className="truncate text-xs text-muted-foreground">
              Use plain text, exact span IDs, or /regular expressions/i.
            </p>
          </div>
        </div>
        {state.filters.length > 0 ? (
          <button
            type="button"
            className="h-7 shrink-0 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            disabled={disabled}
            onClick={() => onChange(clearTraceSearchFilters(state))}
          >
            Clear all
          </button>
        ) : null}
      </div>

      <form
        className="grid gap-2 sm:grid-cols-[minmax(10rem,1fr)_auto_auto_auto]"
        onSubmit={addDraft}
      >
        <input
          id={`${id}-query`}
          aria-label="Search filter query"
          className="h-8 min-w-0 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
          disabled={disabled}
          placeholder="Span name, ID, or /regex/i"
          value={draftQuery}
          onChange={(event) => setDraftQuery(event.currentTarget.value)}
        />
        <select
          aria-label="Search filter scope"
          className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
          disabled={disabled}
          value={draftScope}
          onChange={(event) => setDraftScope(event.currentTarget.value as TraceSpanSearchScope)}
        >
          <option value="name">Name only</option>
          <option value="all-fields">All fields</option>
        </select>
        <select
          aria-label="Search filter mode"
          className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
          disabled={disabled}
          value={draftMode}
          onChange={(event) => setDraftMode(event.currentTarget.value as TraceSearchFilterMode)}
        >
          <option value="include">Include</option>
          <option value="exclude">Exclude</option>
        </select>
        <button
          type="submit"
          className="h-8 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-40"
          disabled={disabled || !draftQuery.trim()}
        >
          Add
        </button>
      </form>

      {state.filters.length > 0 ? (
        <ul aria-label="Active search filters" className="grid gap-1 xl:grid-cols-2">
          {state.filters.map((filter) => {
            const isIsolated = state.isolatedFilterId === filter.id;
            return (
              <li
                key={filter.id}
                className={`flex min-w-0 items-center gap-1 rounded-md border border-border bg-background px-1 py-1 ${
                  filter.enabled || isIsolated ? '' : 'opacity-55'
                }`}
              >
                <label className="flex min-w-0 flex-1 items-center gap-2 px-1 text-xs text-foreground">
                  <input
                    aria-label={`Enable filter ${filter.query}`}
                    checked={filter.enabled}
                    disabled={disabled}
                    type="checkbox"
                    onChange={(event) =>
                      onChange(
                        updateTraceSearchFilter(state, filter.id, {
                          enabled: event.currentTarget.checked,
                        }),
                      )
                    }
                  />
                  <span className="min-w-0 truncate font-mono" title={filter.query}>
                    {filter.query}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {filter.searchScope === 'all-fields' ? 'All fields' : 'Name'}
                  </span>
                </label>
                <select
                  aria-label={`Mode for filter ${filter.query}`}
                  className="h-7 rounded-md border border-border bg-card px-1 text-xs text-foreground"
                  disabled={disabled}
                  value={filter.mode}
                  onChange={(event) =>
                    onChange(
                      updateTraceSearchFilter(state, filter.id, {
                        mode: event.currentTarget.value as TraceSearchFilterMode,
                      }),
                    )
                  }
                >
                  <option value="include">Include</option>
                  <option value="exclude">Exclude</option>
                </select>
                <button
                  type="button"
                  aria-label={isIsolated ? 'Show all filters' : `Show only ${filter.query}`}
                  aria-pressed={isIsolated}
                  className="h-7 rounded-md border border-border bg-card px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                  disabled={disabled}
                  onClick={() => onChange(showOnlyTraceSearchFilter(state, filter.id))}
                >
                  {isIsolated ? 'All' : 'Only'}
                </button>
                <button
                  type="button"
                  aria-label={`Remove filter ${filter.query}`}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                  disabled={disabled}
                  onClick={() => onChange(removeTraceSearchFilter(state, filter.id))}
                >
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          Add a filter here, or promote the current OmniBox query with its filter action.
        </p>
      )}
    </section>
  );
}

/** Promotes matching OmniBox query actions into name-scoped inclusion filters. */
export function useTraceSearchFilterOmniBoxAction({
  anchorElement,
  onChange,
  queryAction = TRACE_SEARCH_FILTER_OMNIBOX_QUERY_ACTION,
  state,
}: UseTraceSearchFilterOmniBoxActionParams): void {
  useEffect(() => {
    if (!anchorElement) {
      return;
    }
    const handleQueryAction = (event: Event) => {
      const detail = (event as CustomEvent<OmniBoxQueryActionDetail>).detail;
      if (detail?.action !== queryAction) {
        return;
      }
      const nextState = addTraceSearchFilters(state, {
        query: detail.query,
        mode: 'include',
        searchScope: 'name',
      });
      if (nextState !== state) {
        onChange(nextState);
      }
    };
    anchorElement.addEventListener(OMNI_BOX_QUERY_ACTION_EVENT, handleQueryAction);
    return () => anchorElement.removeEventListener(OMNI_BOX_QUERY_ACTION_EVENT, handleQueryAction);
  }, [anchorElement, onChange, queryAction, state]);
}
