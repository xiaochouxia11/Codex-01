/** @jsxImportSource preact */
import { Widget } from '@deck.gl/core';
import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import {
  DEFAULT_COMMAND_SEARCH_PREFIX,
  executeCommandOption,
  isCommandOption,
  isCommandQuery,
} from './omni-box-command-options';
import {
  OMNI_BOX_OPTION_ROW_HEIGHT_PX,
  OMNI_BOX_SEARCH_RESULT_ROW_GAP_PX,
  OMNI_BOX_SEARCH_RESULT_ROW_HEIGHT_PX,
  OmniBoxControls,
  OmniBoxDropdown,
  OmniBoxWidgetStyles,
} from './omni-box-view';
import { useOmniBoxHistory } from './use-omni-box-history';
import { useOmniBoxOptions } from './use-omni-box-options';

import type { CommandManager } from '../../panels';
import type { Deck, Viewport, WidgetPlacement, WidgetProps } from '@deck.gl/core';
import type { ComponentChildren, JSX } from 'preact';

const BLUR_CLOSE_DELAY_MS = 100;
const OMNIBOX_MAX_WIDTH_PX = 520;
const OMNIBOX_HORIZONTAL_MARGIN_PX = 12;
const FALLBACK_WIDGET_MARGIN_PX = 8;
const DEFAULT_MAX_REMEMBERED_QUERY_COUNT = 8;
const EMPTY_OMNIBOX_OPTIONS: ReadonlyArray<OmniBoxOption> = [];
// Keep the search surface above ordinary deck widgets and inline inspectors, but below dialogs.
const OMNI_BOX_SURFACE_Z_INDEX = '40';

/** Anchor attribute that opts an embedded omnibox into promoting its current search query. */
export const OMNI_BOX_QUERY_ACTION_ATTRIBUTE = 'data-omni-box-query-action';

/** Bubbling anchor event emitted when an embedded omnibox promotes its current query. */
export const OMNI_BOX_QUERY_ACTION_EVENT = 'tracevis:omni-box-query-action';

/** Details emitted when a caller-owned omnibox anchor accepts a query action. */
export type OmniBoxQueryActionDetail = {
  /** Caller-owned action identifier declared on the omnibox anchor. */
  readonly action: string;
  /** Trimmed search query promoted by the user. */
  readonly query: string;
};

const ROOT_STYLE: Partial<CSSStyleDeclaration> = {
  position: 'fixed',
  transform: 'translateX(-50%)',
  margin: '0',
  zIndex: OMNI_BOX_SURFACE_Z_INDEX,
  pointerEvents: 'none',
};

/** Tracks the active omnibox owners of one deck.gl placement stacking context. */
type OmniBoxPlacementPromotion = {
  /** Inline z-index that was present before the first omnibox promoted this placement. */
  readonly originalZIndex: string;
  /** Number of mounted omniboxes currently promoting this same placement. */
  ownerCount: number;
};

/** Weakly owns placement promotions without retaining removed deck.gl containers. */
const OMNI_BOX_PLACEMENT_PROMOTIONS = new WeakMap<HTMLElement, OmniBoxPlacementPromotion>();

const WRAPPER_STYLE: JSX.CSSProperties = {
  width: '100%',
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--menu-gap, 4px)',
  pointerEvents: 'none',
};

function stopEventPropagation(event: Event): void {
  event.stopPropagation();
  if (
    typeof (event as { stopImmediatePropagation?: () => void }).stopImmediatePropagation ===
    'function'
  ) {
    (event as { stopImmediatePropagation: () => void }).stopImmediatePropagation();
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }

  if (target instanceof HTMLInputElement) {
    return target.type !== 'button' && target.type !== 'checkbox' && target.type !== 'radio';
  }

  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return true;
  }

  return target instanceof HTMLElement ? target.isContentEditable : false;
}

function getWidgetMarginPx(element: HTMLElement): number {
  const value = window.getComputedStyle(element).getPropertyValue('--widget-margin').trim();
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : FALLBACK_WIDGET_MARGIN_PX;
}

function getDeckCanvasRect(deck: Deck | undefined): DOMRect | null {
  const canvas = (deck as (Deck & { canvas?: HTMLCanvasElement | null }) | undefined)?.canvas;
  if (!canvas) {
    return null;
  }
  return canvas.getBoundingClientRect();
}

/** Moves keyboard focus back to the deck canvas without scrolling the page. */
function restoreDeckCanvasFocus(deck: Deck | undefined): void {
  const canvas = (deck as (Deck & { canvas?: HTMLCanvasElement | null }) | undefined)?.canvas;
  if (!canvas) {
    return;
  }
  queueMicrotask(() => {
    if (canvas.isConnected) {
      canvas.focus({ preventScroll: true });
    }
  });
}

export type OmniBoxOption = {
  id: string;
  label: string;
  value?: string;
  description?: string;
  data?: unknown;
};

export type OmniBoxOptionProvider =
  | ((query: string) => Promise<ReadonlyArray<OmniBoxOption>>)
  | ((query: string) => ReadonlyArray<OmniBoxOption>);

/** Query text behavior after a suggestion is selected. */
export type OmniBoxQueryAfterSelect = 'selected-value' | 'preserve' | 'clear';

/** Keyboard focus destination after the query is cleared. */
export type OmniBoxFocusAfterClear = 'input' | 'deck' | 'none';

/** Keyboard focus destination after a suggestion is selected. */
export type OmniBoxFocusAfterSelect = 'current' | 'deck';

/** Reorders or bounds caller-provided search options before they are displayed. */
export type OmniBoxOptionSorter = (
  options: ReadonlyArray<OmniBoxOption>,
) => ReadonlyArray<OmniBoxOption>;

export type OmniBoxRenderOptionArgs = {
  option: OmniBoxOption;
  index: number;
  isActive: boolean;
  query: string;
};

export type OmniBoxResultsSummaryArgs = {
  /** Current trimmed query used to produce the visible dropdown options. */
  readonly query: string;
  /** Options currently rendered in the dropdown. */
  readonly options: ReadonlyArray<OmniBoxOption>;
  /** Zero-based active option index, or -1 before navigation begins. */
  readonly activeOptionIndex: number;
  /** Dropdown mode that produced the visible options. */
  readonly mode: 'search' | 'command' | 'history';
};

/** Current result/dropdown state emitted to callers that coordinate external highlighting. */
export type OmniBoxResultsState = {
  /** Current trimmed query used to produce the visible dropdown options. */
  readonly query: string;
  /** Options currently rendered in the dropdown. */
  readonly options: ReadonlyArray<OmniBoxOption>;
  /** Dropdown mode that produced the visible options. */
  readonly mode: 'search' | 'command' | 'history';
  /** Whether async option loading is still in progress for the current query. */
  readonly isLoading: boolean;
  /** Whether the result dropdown is currently visible. */
  readonly isOpen: boolean;
};

export type OmniBoxWidgetProps = WidgetProps & {
  placement?: WidgetPlacement;
  /** Optional external element whose bounds position and size the omnibox. */
  anchorElement?: HTMLElement | null;
  placeholder?: string;
  minQueryLength?: number;
  /** Idle delay before loading non-command search options. */
  searchDebounceMs?: number;
  /** Stable identity that reruns the current query when its backing search data changes. */
  searchRefreshKey?: unknown;
  defaultOpen?: boolean;
  /** Whether selecting a suggestion should close the dropdown and copy the selected label into the input. */
  closeOnSelect?: boolean;
  /** Query text behavior after a non-command suggestion is selected. */
  queryAfterSelect?: OmniBoxQueryAfterSelect;
  /** Keyboard focus destination after a suggestion is selected. */
  focusAfterSelect?: OmniBoxFocusAfterSelect;
  /** Keyboard focus destination after the query is cleared. */
  focusAfterClear?: OmniBoxFocusAfterClear;
  /** Whether to remember selected search queries for later reuse. */
  rememberQueries?: boolean;
  /** Maximum number of recent search queries to remember. */
  maxRememberedQueryCount?: number;
  /** Local storage key used to persist remembered search queries across reloads. */
  queryHistoryStorageKey?: string;
  /** Whether the omnibox can be hidden into a compact anchor button. */
  showAnchorButton?: boolean;
  topOffsetPx?: number;
  /** Optional command registry used to expose no-argument commands in command mode. */
  commandManager?: CommandManager;
  /** Query prefix that switches the omnibox from search mode into command mode. */
  commandSearchPrefix?: string;
  getOptions?: OmniBoxOptionProvider;
  /** Reorders or bounds ordinary search results without affecting command or history options. */
  sortOptions?: OmniBoxOptionSorter;
  renderOption?: (args: OmniBoxRenderOptionArgs) => ComponentChildren;
  /** Optional renderer for a compact row above the current dropdown results. */
  renderResultsSummary?: (args: OmniBoxResultsSummaryArgs) => ComponentChildren;
  onSelectOption?: (option: OmniBoxOption) => void;
  onActiveOptionChange?: (option: OmniBoxOption | null) => void;
  /** Called when Escape cancels temporary search-result navigation. */
  onCancelNavigation?: () => void;
  /** Called when hovering or navigating to a search result without selecting it. */
  onNavigateOption?: (option: OmniBoxOption) => void;
  onQueryChange?: (query: string) => void;
  /** Called when the visible dropdown result state changes. */
  onResultsStateChange?: (state: OmniBoxResultsState) => void;
};

type OmniBoxWidgetViewProps = {
  /** Placeholder text shown when the search input is empty. */
  placeholder: string;
  /** Minimum trimmed query length required before suggestions are loaded. */
  minQueryLength: number;
  /** Idle delay before loading non-command search options. */
  searchDebounceMs: number;
  /** Stable identity that reruns the current query when its backing search data changes. */
  searchRefreshKey?: unknown;
  /** Whether the input row is open when the widget first renders. */
  defaultOpen: boolean;
  /** Whether selecting a suggestion should close the dropdown and copy the selected label into the input. */
  closeOnSelect: boolean;
  /** Query text behavior after a non-command suggestion is selected. */
  queryAfterSelect: OmniBoxQueryAfterSelect;
  /** Keyboard focus destination after the query is cleared. */
  focusAfterClear: OmniBoxFocusAfterClear;
  /** Whether to remember selected search queries for later reuse. */
  rememberQueries: boolean;
  /** Maximum number of recent search queries to remember. */
  maxRememberedQueryCount: number;
  /** Local storage key used to persist remembered search queries across reloads. */
  queryHistoryStorageKey?: string;
  /** Whether the omnibox can be hidden into a compact anchor button. */
  showAnchorButton: boolean;
  /** Optional command registry used to expose no-argument commands in command mode. */
  commandManager?: CommandManager;
  /** Query prefix that switches the omnibox from search mode into command mode. */
  commandSearchPrefix: string;
  /** Provides suggestion options for the current trimmed query. */
  getOptions: OmniBoxOptionProvider;
  /** Reorders or bounds ordinary search results without affecting command or history options. */
  sortOptions?: OmniBoxOptionSorter;
  /** Custom renderer for a suggestion row. */
  renderOption?: (args: OmniBoxRenderOptionArgs) => ComponentChildren;
  /** Optional renderer for a compact row above the current dropdown results. */
  renderResultsSummary?: (args: OmniBoxResultsSummaryArgs) => ComponentChildren;
  /** Called when a suggestion is selected by click or Enter. */
  onSelectOption?: (option: OmniBoxOption) => void;
  /** Called after either a search result or command option has been committed. */
  onSelectionCommitted?: () => void;
  /** Called when keyboard navigation changes the active suggestion. */
  onActiveOptionChange?: (option: OmniBoxOption | null) => void;
  /** Called when Escape cancels temporary search-result navigation. */
  onCancelNavigation?: () => void;
  /** Called when hover, arrow keys, or previous/next controls preview a suggestion. */
  onNavigateOption?: (option: OmniBoxOption) => void;
  /** Called whenever the input query changes. */
  onQueryChange?: (query: string) => void;
  /** Called after an explicit query-clear action deactivates the input. */
  onClearQuery?: () => void;
  /** Called when the visible dropdown result state changes. */
  onResultsStateChange?: (state: OmniBoxResultsState) => void;
  /** Called when focus activates or deactivates the omnibox. */
  onActiveChange?: (isActive: boolean) => void;
  /** Optional caller-owned action identifier declared by the embedded anchor. */
  queryAction?: string;
  /** Called when the current query is promoted into the configured anchor action. */
  onQueryAction?: (query: string) => void;
};

function OmniBoxWidgetView({
  placeholder,
  minQueryLength,
  searchDebounceMs,
  searchRefreshKey,
  defaultOpen,
  closeOnSelect,
  queryAfterSelect,
  focusAfterClear,
  rememberQueries,
  maxRememberedQueryCount,
  queryHistoryStorageKey,
  showAnchorButton,
  commandManager,
  commandSearchPrefix,
  getOptions,
  sortOptions,
  renderOption,
  renderResultsSummary,
  onSelectOption,
  onSelectionCommitted,
  onActiveOptionChange,
  onCancelNavigation,
  onNavigateOption,
  onQueryChange,
  onClearQuery,
  onResultsStateChange,
  onActiveChange,
  queryAction,
  onQueryAction,
}: OmniBoxWidgetViewProps) {
  const [query, setQuery] = useState('');
  const [activeOptionIndex, setActiveOptionIndex] = useState<number>(-1);
  const [isFocused, setIsFocused] = useState(false);
  const [isHidden, setIsHidden] = useState(() => !defaultOpen);
  const [isQueryHistoryOpen, setIsQueryHistoryOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const optionElementRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const blurTimeoutRef = useRef<number | null>(null);
  const hasNavigationPreviewRef = useRef(false);
  const onCancelNavigationRef = useRef(onCancelNavigation);
  onCancelNavigationRef.current = onCancelNavigation;
  const normalizedQuery = query.trim();
  const cancelNavigationPreview = useCallback(() => {
    if (!hasNavigationPreviewRef.current) {
      return;
    }
    hasNavigationPreviewRef.current = false;
    onCancelNavigationRef.current?.();
  }, []);
  const resetActiveOption = useCallback(() => {
    setActiveOptionIndex(-1);
  }, []);
  const { queryHistoryOptions, rememberQuery } = useOmniBoxHistory({
    rememberQueries,
    maxRememberedQueryCount,
    queryHistoryStorageKey,
  });
  const { options, resolvedOptionsQuery, isLoading, cancelLoading, clearResults, refresh } =
    useOmniBoxOptions({
      query,
      minQueryLength,
      searchDebounceMs,
      searchRefreshKey,
      commandManager,
      commandSearchPrefix,
      getOptions,
      sortOptions,
      onResetActiveOption: resetActiveOption,
    });

  useEffect(() => {
    onActiveChange?.(isFocused && !isHidden);
    return () => {
      onActiveChange?.(false);
    };
  }, [isFocused, isHidden, onActiveChange]);

  const clearBlurTimeout = useCallback(() => {
    if (blurTimeoutRef.current !== null) {
      window.clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    return clearBlurTimeout;
  }, [clearBlurTimeout]);

  useEffect(() => () => cancelNavigationPreview(), [cancelNavigationPreview]);

  const handleShow = useCallback(
    (event?: Event) => {
      clearBlurTimeout();
      setIsHidden(false);
      setIsFocused(true);

      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });

      if (event) {
        event.preventDefault();
        stopEventPropagation(event);
      }
    },
    [clearBlurTimeout],
  );

  useEffect(() => {
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }

      if (isEditableTarget(event.target)) {
        return;
      }

      handleShow(event);
    };

    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown, true);
    };
  }, [handleShow]);

  useEffect(() => {
    setIsHidden(!defaultOpen);
  }, [defaultOpen]);

  useEffect(() => {
    onQueryChange?.(query);
  }, [onQueryChange, query]);

  useEffect(() => {
    if (isQueryHistoryOpen || resolvedOptionsQuery !== normalizedQuery) {
      onActiveOptionChange?.(null);
      return;
    }

    if (activeOptionIndex < 0 || activeOptionIndex >= options.length) {
      onActiveOptionChange?.(null);
      return;
    }
    onActiveOptionChange?.(options[activeOptionIndex] ?? null);
  }, [
    activeOptionIndex,
    isQueryHistoryOpen,
    normalizedQuery,
    onActiveOptionChange,
    options,
    resolvedOptionsQuery,
  ]);

  const isShowingQueryHistory = isQueryHistoryOpen && queryHistoryOptions.length > 0;
  const hasSettledOptionsForQuery = resolvedOptionsQuery === normalizedQuery;
  const settledOptions = hasSettledOptionsForQuery ? options : EMPTY_OMNIBOX_OPTIONS;
  const visibleOptions = isShowingQueryHistory ? queryHistoryOptions : settledOptions;

  useEffect(() => {
    optionElementRefs.current = optionElementRefs.current.slice(0, visibleOptions.length);
  }, [visibleOptions.length]);

  useEffect(() => {
    if (!isFocused || activeOptionIndex < 0 || activeOptionIndex >= visibleOptions.length) {
      return;
    }

    const dropdownElement = dropdownRef.current;
    const optionElement = optionElementRefs.current[activeOptionIndex];
    if (!dropdownElement || !optionElement) {
      return;
    }

    const optionTop = optionElement.offsetTop;
    const optionBottom = optionTop + optionElement.offsetHeight;
    const viewportTop = dropdownElement.scrollTop;
    const viewportBottom = dropdownElement.scrollTop + dropdownElement.clientHeight;

    if (optionTop < viewportTop) {
      dropdownElement.scrollTop = optionTop;
      return;
    }

    if (optionBottom > viewportBottom) {
      dropdownElement.scrollTop = optionBottom - dropdownElement.clientHeight;
    }
  }, [activeOptionIndex, isFocused, visibleOptions.length]);

  const selectOption = useCallback(
    (option: OmniBoxOption, nextActiveOptionIndex?: number) => {
      hasNavigationPreviewRef.current = false;
      if (!isCommandOption(option)) {
        rememberQuery(query);
      }
      if (closeOnSelect) {
        const shouldPreserveQuery = queryAfterSelect === 'preserve' && !isCommandOption(option);
        if (!shouldPreserveQuery) {
          setQuery(
            queryAfterSelect === 'clear' && !isCommandOption(option)
              ? ''
              : (option.value ?? option.label),
          );
        }
        setIsFocused(false);
        if (!shouldPreserveQuery) {
          clearResults();
        }
        setActiveOptionIndex(-1);
      } else {
        setIsQueryHistoryOpen(false);
        setIsFocused(true);
        if (nextActiveOptionIndex !== undefined) {
          setActiveOptionIndex(nextActiveOptionIndex);
        }
        window.requestAnimationFrame(() => {
          inputRef.current?.focus();
        });
      }

      const isCommandSelection = executeCommandOption(option, commandManager);
      if (!isCommandSelection) {
        onSelectOption?.(option);
      }
      onSelectionCommitted?.();
    },
    [
      clearResults,
      closeOnSelect,
      commandManager,
      onSelectOption,
      onSelectionCommitted,
      query,
      queryAfterSelect,
      rememberQuery,
    ],
  );

  const selectRememberedQuery = useCallback((option: OmniBoxOption) => {
    setQuery(option.value ?? option.label);
    setIsQueryHistoryOpen(false);
    setIsFocused(true);
    setActiveOptionIndex(-1);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, []);

  const moveActiveOptionBy = useCallback(
    (delta: -1 | 1, { navigate = false }: { navigate?: boolean } = {}) => {
      if (!visibleOptions.length) {
        return;
      }
      const nextIndex =
        activeOptionIndex >= 0
          ? (activeOptionIndex + delta + visibleOptions.length) % visibleOptions.length
          : delta > 0
            ? 0
            : visibleOptions.length - 1;
      const nextOption = visibleOptions[nextIndex];
      if (!nextOption) {
        return;
      }
      setActiveOptionIndex(nextIndex);
      setIsFocused(true);
      if (navigate && !isShowingQueryHistory && !isCommandOption(nextOption) && onNavigateOption) {
        hasNavigationPreviewRef.current = true;
        onNavigateOption(nextOption);
      }
    },
    [activeOptionIndex, isShowingQueryHistory, onNavigateOption, visibleOptions],
  );

  const handleHide = useCallback(
    (event?: Event) => {
      if (event) {
        stopEventPropagation(event);
      }

      clearBlurTimeout();
      cancelNavigationPreview();
      rememberQuery(query);
      clearResults();
      setQuery('');
      setActiveOptionIndex(-1);
      setIsFocused(false);
      setIsQueryHistoryOpen(false);
      setIsHidden(true);
    },
    [cancelNavigationPreview, clearBlurTimeout, clearResults, query, rememberQuery],
  );

  const handleInput: JSX.GenericEventHandler<HTMLInputElement> = useCallback(
    (event) => {
      stopEventPropagation(event as unknown as Event);
      cancelNavigationPreview();
      setQuery((event.currentTarget as HTMLInputElement).value);
      setIsFocused(true);
      setIsQueryHistoryOpen(false);
    },
    [cancelNavigationPreview],
  );

  const handleClearQuery = useCallback(
    (event: Event) => {
      event.preventDefault();
      stopEventPropagation(event);
      clearBlurTimeout();
      cancelNavigationPreview();
      clearResults();
      setQuery('');
      setActiveOptionIndex(-1);
      setIsQueryHistoryOpen(false);
      if (focusAfterClear === 'input') {
        setIsFocused(true);
        window.requestAnimationFrame(() => {
          inputRef.current?.focus();
        });
      } else {
        setIsFocused(false);
        inputRef.current?.blur();
        onClearQuery?.();
      }
    },
    [cancelNavigationPreview, clearBlurTimeout, clearResults, focusAfterClear, onClearQuery],
  );

  const handleQueryAction = useCallback(
    (event: Event) => {
      const promotedQuery = normalizedQuery;
      handleClearQuery(event);
      onQueryAction?.(promotedQuery);
    },
    [handleClearQuery, normalizedQuery, onQueryAction],
  );

  const handleFocus: JSX.FocusEventHandler<HTMLInputElement> = useCallback(() => {
    clearBlurTimeout();
    setIsFocused(true);
    refresh();
  }, [clearBlurTimeout, refresh]);

  const handleBlur: JSX.FocusEventHandler<HTMLInputElement> = useCallback(() => {
    clearBlurTimeout();
    blurTimeoutRef.current = window.setTimeout(() => {
      cancelNavigationPreview();
      setIsFocused(false);
      setActiveOptionIndex(-1);
    }, BLUR_CLOSE_DELAY_MS);
  }, [cancelNavigationPreview, clearBlurTimeout]);

  const hasMatches = settledOptions.length > 0;
  const shouldShowNavigationControls = isFocused && !isShowingQueryHistory && hasMatches;
  const hasQueryHistory = queryHistoryOptions.length > 0;
  const dropdownMode: OmniBoxResultsSummaryArgs['mode'] = isShowingQueryHistory
    ? 'history'
    : isCommandQuery(normalizedQuery, commandManager, commandSearchPrefix)
      ? 'command'
      : 'search';
  const visibleOptionRowHeightPx =
    dropdownMode === 'search'
      ? OMNI_BOX_SEARCH_RESULT_ROW_HEIGHT_PX
      : OMNI_BOX_OPTION_ROW_HEIGHT_PX;
  const visibleOptionRowGapPx = dropdownMode === 'search' ? OMNI_BOX_SEARCH_RESULT_ROW_GAP_PX : 0;
  const isResultsLoading =
    !isShowingQueryHistory &&
    normalizedQuery.length >= minQueryLength &&
    (isLoading || !hasSettledOptionsForQuery);
  const renderedOptions = isResultsLoading && options.length > 0 ? options : visibleOptions;
  const resultsSummary =
    !isResultsLoading && renderResultsSummary
      ? renderResultsSummary({
          query: normalizedQuery,
          options: visibleOptions,
          activeOptionIndex,
          mode: dropdownMode,
        })
      : null;
  const shouldShowDropdown =
    !isHidden &&
    (isShowingQueryHistory ||
      (isFocused &&
        normalizedQuery.length >= minQueryLength &&
        (isResultsLoading || visibleOptions.length > 0)));

  useEffect(() => {
    onResultsStateChange?.({
      query: normalizedQuery,
      options: visibleOptions,
      mode: dropdownMode,
      isLoading: isResultsLoading,
      isOpen: shouldShowDropdown,
    });
  }, [
    dropdownMode,
    isResultsLoading,
    normalizedQuery,
    onResultsStateChange,
    shouldShowDropdown,
    visibleOptions,
  ]);

  useEffect(
    () => () => {
      onResultsStateChange?.({
        query: '',
        options: [],
        mode: 'search',
        isLoading: false,
        isOpen: false,
      });
    },
    [onResultsStateChange],
  );

  const handleKeyDown: JSX.KeyboardEventHandler<HTMLInputElement> = useCallback(
    (event) => {
      stopEventPropagation(event as unknown as Event);

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        moveActiveOptionBy(1, { navigate: true });
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        moveActiveOptionBy(-1, { navigate: true });
        return;
      }

      if (event.key === 'Enter') {
        const canSelectVisibleOption =
          isShowingQueryHistory || (!isLoading && hasSettledOptionsForQuery);
        if (
          canSelectVisibleOption &&
          activeOptionIndex >= 0 &&
          activeOptionIndex < visibleOptions.length
        ) {
          event.preventDefault();
          const option = visibleOptions[activeOptionIndex];
          if (option) {
            if (isShowingQueryHistory) {
              selectRememberedQuery(option);
            } else {
              selectOption(option, activeOptionIndex);
            }
          }
        }
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        if (isShowingQueryHistory || shouldShowDropdown) {
          if (!isShowingQueryHistory && shouldShowDropdown) {
            cancelNavigationPreview();
          }
          cancelLoading();
          setIsFocused(false);
          setIsQueryHistoryOpen(false);
          setActiveOptionIndex(-1);
          if (!showAnchorButton) {
            inputRef.current?.blur();
          }
          return;
        }
        if (!showAnchorButton) {
          inputRef.current?.blur();
          return;
        }
        handleHide(event as unknown as Event);
      }
    },
    [
      activeOptionIndex,
      cancelNavigationPreview,
      cancelLoading,
      handleHide,
      hasSettledOptionsForQuery,
      isLoading,
      isShowingQueryHistory,
      moveActiveOptionBy,
      selectOption,
      selectRememberedQuery,
      showAnchorButton,
      shouldShowDropdown,
      visibleOptions,
    ],
  );

  const handleToggleQueryHistory = useCallback(
    (event: Event) => {
      event.preventDefault();
      stopEventPropagation(event);
      clearBlurTimeout();

      if (!queryHistoryOptions.length) {
        return;
      }

      cancelNavigationPreview();
      setIsQueryHistoryOpen((currentValue) => !currentValue);
      setIsFocused(true);
      setActiveOptionIndex(0);
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    },
    [cancelNavigationPreview, clearBlurTimeout, queryHistoryOptions.length],
  );

  const handleMoveActiveOption = useCallback(
    (delta: -1 | 1) => {
      moveActiveOptionBy(delta, { navigate: true });
    },
    [moveActiveOptionBy],
  );

  const handleSelectVisibleOption = useCallback(
    (option: OmniBoxOption, index: number) => {
      if (isShowingQueryHistory) {
        selectRememberedQuery(option);
      } else {
        selectOption(option, index);
      }
    },
    [isShowingQueryHistory, selectOption, selectRememberedQuery],
  );

  /** Activates and previews one hovered search result without committing its selection. */
  const handleNavigateVisibleOption = useCallback(
    (option: OmniBoxOption, index: number) => {
      setActiveOptionIndex(index);
      if (onNavigateOption) {
        hasNavigationPreviewRef.current = true;
        onNavigateOption(option);
      }
    },
    [onNavigateOption],
  );

  const handlePointerEvent: JSX.PointerEventHandler<HTMLElement> = useCallback((event) => {
    stopEventPropagation(event as unknown as Event);
  }, []);

  const handleMouseEvent: JSX.MouseEventHandler<HTMLElement> = useCallback((event) => {
    stopEventPropagation(event as unknown as Event);
  }, []);

  const handleWheelEvent: JSX.WheelEventHandler<HTMLElement> = useCallback((event) => {
    stopEventPropagation(event as unknown as Event);
  }, []);

  if (isHidden && !showAnchorButton) {
    return null;
  }

  return (
    <div
      style={WRAPPER_STYLE}
      onPointerDown={handlePointerEvent}
      onPointerMove={handlePointerEvent}
      onPointerUp={handlePointerEvent}
      onMouseDown={handleMouseEvent}
      onMouseMove={handleMouseEvent}
      onMouseUp={handleMouseEvent}
      onWheel={handleWheelEvent}
    >
      <OmniBoxWidgetStyles />
      <OmniBoxControls
        isHidden={isHidden}
        query={query}
        placeholder={placeholder}
        rememberQueries={rememberQueries}
        hasQueryHistory={hasQueryHistory}
        showNavigationControls={shouldShowNavigationControls}
        showAnchorButton={showAnchorButton}
        inputRef={inputRef}
        onInput={handleInput}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        onShow={handleShow}
        onClearQuery={handleClearQuery}
        queryAction={queryAction}
        isQueryActionDisabled={
          !normalizedQuery || isCommandQuery(normalizedQuery, commandManager, commandSearchPrefix)
        }
        onQueryAction={handleQueryAction}
        onToggleQueryHistory={handleToggleQueryHistory}
        onMoveActiveOption={handleMoveActiveOption}
        onHide={handleHide}
      />
      <OmniBoxDropdown
        isOpen={shouldShowDropdown}
        isLoading={isResultsLoading}
        resultsSummary={resultsSummary}
        options={renderedOptions}
        activeOptionIndex={activeOptionIndex}
        query={query}
        isShowingQueryHistory={isShowingQueryHistory}
        optionRowHeightPx={visibleOptionRowHeightPx}
        optionRowGapPx={visibleOptionRowGapPx}
        dropdownRef={dropdownRef}
        optionElementRefs={optionElementRefs}
        renderOption={renderOption}
        onSelectOption={handleSelectVisibleOption}
        onNavigateOption={handleNavigateVisibleOption}
      />
    </div>
  );
}

export class OmniBoxWidget extends Widget<OmniBoxWidgetProps> {
  static override defaultProps = {
    ...Widget.defaultProps,
    id: 'omni-box',
    placement: 'top-left',
    anchorElement: undefined,
    placeholder: 'Search trace spans…',
    minQueryLength: 1,
    searchDebounceMs: 0,
    searchRefreshKey: undefined,
    defaultOpen: true,
    closeOnSelect: true,
    queryAfterSelect: 'selected-value',
    focusAfterSelect: 'current',
    focusAfterClear: 'input',
    rememberQueries: false,
    maxRememberedQueryCount: DEFAULT_MAX_REMEMBERED_QUERY_COUNT,
    queryHistoryStorageKey: undefined,
    showAnchorButton: false,
    topOffsetPx: undefined,
    commandManager: undefined,
    commandSearchPrefix: DEFAULT_COMMAND_SEARCH_PREFIX,
    getOptions: (() => []) as OmniBoxOptionProvider,
    sortOptions: undefined,
    renderOption: undefined,
    renderResultsSummary: undefined,
    onSelectOption: undefined,
    onActiveOptionChange: undefined,
    onCancelNavigation: undefined,
    onNavigateOption: undefined,
    onQueryChange: undefined,
    onResultsStateChange: undefined,
  } satisfies Required<WidgetProps> &
    Required<Pick<OmniBoxWidgetProps, 'placeholder' | 'minQueryLength' | 'placement'>> &
    OmniBoxWidgetProps;

  placement: WidgetPlacement = OmniBoxWidget.defaultProps.placement;
  className = 'deck-widget-omni-box';

  #rootElement: HTMLElement | null = null;
  /** deck.gl placement wrapper promoted above app-owned overlays and dividers. */
  #placementContainer: HTMLElement | null = null;
  /** Watches the external anchor so the widget follows app-owned layout changes. */
  #anchorResizeObserver: ResizeObserver | null = null;
  /** Anchor currently carrying the active-state marker. */
  #activeAnchorElement: HTMLElement | null = null;
  /** Whether focus currently activates the widget controls. */
  #isActive = false;
  #hasLayoutListeners = false;

  /** Forwards a committed non-command option to the widget caller. */
  #handleSelectOption = (option: OmniBoxOption) => {
    this.props.onSelectOption?.(option);
  };

  /** Optionally restores deck keyboard focus after any committed selection. */
  #handleSelectionCommitted = () => {
    if ((this.props.focusAfterSelect ?? OmniBoxWidget.defaultProps.focusAfterSelect) === 'deck') {
      restoreDeckCanvasFocus(this.deck);
    }
  };

  /** Restores deck keyboard focus after an explicit query-clear action when configured. */
  #handleClearQuery = () => {
    if ((this.props.focusAfterClear ?? OmniBoxWidget.defaultProps.focusAfterClear) === 'deck') {
      restoreDeckCanvasFocus(this.deck);
    }
  };

  /** Mirrors widget focus state onto the latest external anchor. */
  #handleActiveChange = (isActive: boolean) => {
    this.#isActive = isActive;
    this.#syncAnchorActiveState();
  };

  #handleWindowLayoutChange = () => {
    this.#updateRootLayout();
  };

  constructor(props: OmniBoxWidgetProps = {}) {
    super({ ...OmniBoxWidget.defaultProps, ...props });
    if (props.placement !== undefined) {
      this.placement = props.placement;
    }
  }

  override setProps(props: Partial<OmniBoxWidgetProps>): void {
    if (props.placement !== undefined) {
      this.placement = props.placement;
    }
    super.setProps(props);
    if ('anchorElement' in props) {
      this.#syncAnchorActiveState();
      this.#observeAnchorElement();
      this.#updateRootLayout();
    }
  }

  override onRenderHTML(rootElement: HTMLElement): void {
    this.#promotePlacementContainer(rootElement);
    this.#rootElement = rootElement;

    rootElement.className = ['deck-widget', this.className, this.props.className]
      .filter(Boolean)
      .join(' ');

    Object.assign(rootElement.style, ROOT_STYLE);
    this.#attachLayoutListeners();
    this.#observeAnchorElement();
    this.#updateRootLayout();

    render(
      <OmniBoxWidgetView
        placeholder={this.props.placeholder ?? OmniBoxWidget.defaultProps.placeholder}
        minQueryLength={this.props.minQueryLength ?? OmniBoxWidget.defaultProps.minQueryLength}
        searchDebounceMs={
          this.props.searchDebounceMs ?? OmniBoxWidget.defaultProps.searchDebounceMs
        }
        searchRefreshKey={this.props.searchRefreshKey}
        defaultOpen={this.props.defaultOpen ?? OmniBoxWidget.defaultProps.defaultOpen}
        closeOnSelect={this.props.closeOnSelect ?? OmniBoxWidget.defaultProps.closeOnSelect}
        queryAfterSelect={
          this.props.queryAfterSelect ?? OmniBoxWidget.defaultProps.queryAfterSelect
        }
        focusAfterClear={this.props.focusAfterClear ?? OmniBoxWidget.defaultProps.focusAfterClear}
        rememberQueries={this.props.rememberQueries ?? OmniBoxWidget.defaultProps.rememberQueries}
        maxRememberedQueryCount={
          this.props.maxRememberedQueryCount ?? OmniBoxWidget.defaultProps.maxRememberedQueryCount
        }
        queryHistoryStorageKey={this.props.queryHistoryStorageKey}
        queryAction={
          this.props.anchorElement?.getAttribute(OMNI_BOX_QUERY_ACTION_ATTRIBUTE) ?? undefined
        }
        showAnchorButton={
          this.props.anchorElement == null &&
          (this.props.showAnchorButton ?? OmniBoxWidget.defaultProps.showAnchorButton)
        }
        commandManager={this.props.commandManager}
        commandSearchPrefix={
          this.props.commandSearchPrefix ?? OmniBoxWidget.defaultProps.commandSearchPrefix
        }
        getOptions={this.props.getOptions ?? OmniBoxWidget.defaultProps.getOptions}
        sortOptions={this.props.sortOptions}
        renderOption={this.props.renderOption}
        renderResultsSummary={this.props.renderResultsSummary}
        onSelectOption={this.#handleSelectOption}
        onSelectionCommitted={this.#handleSelectionCommitted}
        onActiveOptionChange={this.props.onActiveOptionChange}
        onCancelNavigation={this.props.onCancelNavigation}
        onNavigateOption={this.props.onNavigateOption}
        onQueryChange={this.props.onQueryChange}
        onClearQuery={this.#handleClearQuery}
        onResultsStateChange={this.props.onResultsStateChange}
        onQueryAction={(query) => {
          const anchorElement = this.props.anchorElement;
          const action = anchorElement?.getAttribute(OMNI_BOX_QUERY_ACTION_ATTRIBUTE);
          if (!anchorElement || !action) {
            return;
          }
          anchorElement.dispatchEvent(
            new CustomEvent<OmniBoxQueryActionDetail>(OMNI_BOX_QUERY_ACTION_EVENT, {
              bubbles: true,
              detail: { action, query },
            }),
          );
        }}
        onActiveChange={this.#handleActiveChange}
      />,
      rootElement,
    );
  }

  override onViewportChange(_viewport: Viewport): void {
    this.#updateRootLayout();
  }

  override onRemove(): void {
    this.#restorePlacementContainer();
    this.#isActive = false;
    this.#syncAnchorActiveState();
    this.#anchorResizeObserver?.disconnect();
    this.#anchorResizeObserver = null;
    this.#detachLayoutListeners();
    if (this.#rootElement) {
      render(null, this.#rootElement);
    }
  }

  /** Raises deck.gl's placement stacking context together with the omnibox root. */
  #promotePlacementContainer(rootElement: HTMLElement): void {
    const placementContainer = rootElement.parentElement;
    if (placementContainer === this.#placementContainer) {
      return;
    }

    this.#restorePlacementContainer();
    if (!placementContainer || placementContainer === document.body) {
      return;
    }

    this.#placementContainer = placementContainer;
    const existingPromotion = OMNI_BOX_PLACEMENT_PROMOTIONS.get(placementContainer);
    if (existingPromotion) {
      existingPromotion.ownerCount += 1;
      return;
    }

    OMNI_BOX_PLACEMENT_PROMOTIONS.set(placementContainer, {
      originalZIndex: placementContainer.style.zIndex,
      ownerCount: 1,
    });
    placementContainer.style.zIndex = ROOT_STYLE.zIndex ?? '';
  }

  /** Restores the original deck placement order when the omnibox moves or unmounts. */
  #restorePlacementContainer(): void {
    const placementContainer = this.#placementContainer;
    if (!placementContainer) {
      return;
    }

    this.#placementContainer = null;
    const promotion = OMNI_BOX_PLACEMENT_PROMOTIONS.get(placementContainer);
    if (!promotion) {
      return;
    }

    promotion.ownerCount -= 1;
    if (promotion.ownerCount > 0) {
      return;
    }

    placementContainer.style.zIndex = promotion.originalZIndex;
    OMNI_BOX_PLACEMENT_PROMOTIONS.delete(placementContainer);
  }

  #attachLayoutListeners(): void {
    if (this.#hasLayoutListeners || typeof window === 'undefined') {
      return;
    }

    window.addEventListener('resize', this.#handleWindowLayoutChange);
    window.addEventListener('scroll', this.#handleWindowLayoutChange, true);
    this.#hasLayoutListeners = true;
  }

  #detachLayoutListeners(): void {
    if (!this.#hasLayoutListeners || typeof window === 'undefined') {
      return;
    }

    window.removeEventListener('resize', this.#handleWindowLayoutChange);
    window.removeEventListener('scroll', this.#handleWindowLayoutChange, true);
    this.#hasLayoutListeners = false;
  }

  /** Moves the active marker to the widget's current external anchor. */
  #syncAnchorActiveState(): void {
    const anchorElement = this.props.anchorElement ?? null;
    if (this.#activeAnchorElement !== anchorElement) {
      this.#activeAnchorElement?.removeAttribute('data-omni-box-active');
      this.#activeAnchorElement = anchorElement;
    }

    if (this.#isActive) {
      anchorElement?.setAttribute('data-omni-box-active', 'true');
    } else {
      anchorElement?.removeAttribute('data-omni-box-active');
    }
  }

  /** Repositions the widget whenever its external anchor changes size. */
  #observeAnchorElement(): void {
    this.#anchorResizeObserver?.disconnect();
    this.#anchorResizeObserver = null;

    if (!this.props.anchorElement || typeof ResizeObserver === 'undefined') {
      return;
    }

    this.#anchorResizeObserver = new ResizeObserver(() => {
      this.#updateRootLayout();
    });
    this.#anchorResizeObserver.observe(this.props.anchorElement);
  }

  #updateRootLayout(): void {
    if (!this.#rootElement || typeof window === 'undefined') {
      return;
    }

    const anchorRect = this.props.anchorElement?.getBoundingClientRect();
    if (anchorRect && anchorRect.width > 0) {
      this.#rootElement.style.left = `${anchorRect.left + anchorRect.width / 2}px`;
      this.#rootElement.style.top = `${anchorRect.top}px`;
      this.#rootElement.style.width = `${anchorRect.width}px`;
      return;
    }

    const fallbackTopOffsetPx = getWidgetMarginPx(this.#rootElement);
    const configuredTopOffsetPx = this.props.topOffsetPx;
    const topOffsetPx =
      configuredTopOffsetPx !== undefined && Number.isFinite(configuredTopOffsetPx)
        ? configuredTopOffsetPx
        : fallbackTopOffsetPx;
    const canvasRect = getDeckCanvasRect(this.deck);

    if (canvasRect) {
      const availableWidthPx = Math.max(0, canvasRect.width - OMNIBOX_HORIZONTAL_MARGIN_PX * 2);
      const resolvedWidthPx =
        availableWidthPx > 0
          ? Math.min(OMNIBOX_MAX_WIDTH_PX, availableWidthPx)
          : OMNIBOX_MAX_WIDTH_PX;

      this.#rootElement.style.left = `${canvasRect.left + canvasRect.width / 2}px`;
      this.#rootElement.style.top = `${canvasRect.top + topOffsetPx}px`;
      this.#rootElement.style.width = `${resolvedWidthPx}px`;
      return;
    }

    this.#rootElement.style.left = '50%';
    this.#rootElement.style.top = `${topOffsetPx}px`;
    this.#rootElement.style.width = `min(${OMNIBOX_MAX_WIDTH_PX}px, calc(100vw - ${OMNIBOX_HORIZONTAL_MARGIN_PX * 2}px))`;
  }
}
