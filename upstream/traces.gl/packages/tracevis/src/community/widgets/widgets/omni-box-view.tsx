/** @jsxImportSource preact */
import { isCommandOption } from './omni-box-command-options';

import type { OmniBoxOption, OmniBoxRenderOptionArgs } from './omni-box-widget';
import type { ComponentChildren, JSX } from 'preact';

/** Default row height for command and history options. */
export const OMNI_BOX_OPTION_ROW_HEIGHT_PX = 32;
/** Compact row height for ordinary search results. */
export const OMNI_BOX_SEARCH_RESULT_ROW_HEIGHT_PX = 18;
/** Vertical gap between compact ordinary search results. */
export const OMNI_BOX_SEARCH_RESULT_ROW_GAP_PX = 4;

const RESULTS_SUMMARY_HEIGHT_PX = 24;
const MAX_VISIBLE_OPTION_COUNT = 4;
const OPTIONS_CONTAINER_VERTICAL_PADDING_PX = 4;
const WIDGET_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const OMNIBOX_CONTROL_HEIGHT =
  'var(--omni-box-control-height, max(32px, calc(var(--button-size, 28px) - 2px)))';
const OMNIBOX_INPUT_CLASS = 'deck-widget-omni-box-input';
const OMNIBOX_BUTTON_CLASS = 'deck-widget-omni-box-button';
const OMNIBOX_OPTION_CLASS = 'deck-widget-omni-box-option';
const OMNIBOX_OPTION_ACTIVE_CLASS = 'deck-widget-omni-box-option-active';
const OMNIBOX_SURFACE_BACKGROUND = 'var(--omni-box-surface-background, rgba(255, 255, 255, 0.72))';
const OMNIBOX_ROW_BACKGROUND = 'var(--omni-box-row-background, rgba(255, 255, 255, 0.22))';
const OMNIBOX_DROPDOWN_BACKGROUND =
  'var(--omni-box-dropdown-background, rgba(255, 255, 255, 0.65))';
const OMNIBOX_OPTION_HOVER_BACKGROUND =
  'var(--omni-box-option-hover-background, color-mix(in srgb, var(--menu-text, #18181a) 14%, var(--menu-background, #fff)))';

const INPUT_ROW_STYLE: JSX.CSSProperties = {
  width: '100%',
  display: 'grid',
  gridTemplateColumns: 'auto 1fr auto',
  gap: 'var(--omni-box-control-gap, 1px)',
  padding: '1px',
  overflow: 'hidden',
  background: OMNIBOX_ROW_BACKGROUND,
  borderRadius: 'var(--button-corner-radius, 8px)',
  boxShadow: 'var(--button-shadow, 0px 0px 8px 0px rgba(0, 0, 0, 0.25))',
  pointerEvents: 'auto',
};

const ANCHOR_ROW_STYLE: JSX.CSSProperties = {
  ...INPUT_ROW_STYLE,
  width: 'auto',
  alignSelf: 'center',
  gridTemplateColumns: 'auto',
};

const CONTROL_SURFACE_STYLE: JSX.CSSProperties = {
  height: OMNIBOX_CONTROL_HEIGHT,
  background: OMNIBOX_SURFACE_BACKGROUND,
  backdropFilter: 'var(--button-backdrop-filter, unset)',
  WebkitBackdropFilter: 'var(--button-backdrop-filter, unset)',
  border: 'var(--button-inner-stroke, unset)',
};

const INPUT_STYLE: JSX.CSSProperties = {
  ...CONTROL_SURFACE_STYLE,
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  padding: '0 12px',
  borderRadius: 0,
  color: 'var(--button-text, rgb(24, 24, 26))',
  fontSize: '13px',
  lineHeight: 1.2,
  fontFamily: WIDGET_FONT_FAMILY,
};

const NAV_BUTTON_STYLE: JSX.CSSProperties = {
  ...CONTROL_SURFACE_STYLE,
  minWidth: 'calc(var(--button-size, 28px) - 2px)',
  padding: '0 10px',
  borderRadius: 0,
  color: 'var(--button-icon-idle, rgba(97, 97, 102, 1))',
  fontSize: '13px',
  fontWeight: 600,
  fontFamily: WIDGET_FONT_FAMILY,
  cursor: 'pointer',
  userSelect: 'none',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const NAV_BUTTON_DISABLED_STYLE: JSX.CSSProperties = {
  opacity: 0.45,
  cursor: 'not-allowed',
};

// History remains part of the input outline when disabled, so dim only its icon color rather than
// the whole control; whole-button opacity also fades the shared border and breaks the row shape.
const HISTORY_BUTTON_DISABLED_STYLE: JSX.CSSProperties = {
  color: 'color-mix(in srgb, var(--button-icon-idle, rgba(97, 97, 102, 1)) 45%, transparent)',
  cursor: 'not-allowed',
};

const SEARCH_ICON_STYLE: JSX.CSSProperties = {
  ...CONTROL_SURFACE_STYLE,
  minWidth: 'calc(var(--button-size, 28px) - 2px)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderTopLeftRadius: 'calc(var(--button-corner-radius, 8px) - 1px)',
  borderBottomLeftRadius: 'calc(var(--button-corner-radius, 8px) - 1px)',
};

const LAST_NAV_BUTTON_STYLE: JSX.CSSProperties = {
  borderTopRightRadius: 'calc(var(--button-corner-radius, 8px) - 1px)',
  borderBottomRightRadius: 'calc(var(--button-corner-radius, 8px) - 1px)',
};

const ANCHOR_BUTTON_STYLE: JSX.CSSProperties = {
  ...NAV_BUTTON_STYLE,
  ...LAST_NAV_BUTTON_STYLE,
  minWidth: OMNIBOX_CONTROL_HEIGHT,
  borderTopLeftRadius: 'calc(var(--button-corner-radius, 8px) - 1px)',
  borderBottomLeftRadius: 'calc(var(--button-corner-radius, 8px) - 1px)',
  fontSize: '16px',
};

const DROPDOWN_STYLE: JSX.CSSProperties = {
  borderRadius: 'var(--button-corner-radius, 8px)',
  border: 'var(--menu-border, unset)',
  backgroundColor: OMNIBOX_DROPDOWN_BACKGROUND,
  backdropFilter: 'var(--menu-backdrop-filter, blur(4px))',
  WebkitBackdropFilter: 'var(--menu-backdrop-filter, blur(4px))',
  boxShadow: 'var(--menu-shadow, 0px 0px 8px 0px rgba(0, 0, 0, 0.25))',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  overflow: 'hidden',
  pointerEvents: 'auto',
};

const RESULTS_SUMMARY_STYLE: JSX.CSSProperties = {
  minHeight: `${RESULTS_SUMMARY_HEIGHT_PX}px`,
  boxSizing: 'border-box',
  display: 'flex',
  alignItems: 'center',
  padding: '4px 12px',
  borderBottom: '1px solid var(--menu-border-color, rgba(148, 163, 184, 0.28))',
  backgroundColor: OMNIBOX_DROPDOWN_BACKGROUND,
  color: 'var(--menu-text, rgb(24, 24, 26))',
  fontSize: '11px',
  fontFamily: WIDGET_FONT_FAMILY,
};

const OPTIONS_CONTAINER_STYLE: JSX.CSSProperties = {
  overflowY: 'auto',
  padding: `${OPTIONS_CONTAINER_VERTICAL_PADDING_PX}px 0`,
};

const DEFAULT_OPTION_CONTENT_STYLE: JSX.CSSProperties = {
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
};

/** Renders the omnibox search affordance without depending on a React icon runtime. */
function MagnifyingGlassIcon() {
  return (
    <svg
      aria-hidden="true"
      className="lucide lucide-search"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

/** Renders the filter affordance used to promote the active omnibox query. */
function FilterIcon() {
  return (
    <svg
      aria-hidden="true"
      className="lucide lucide-funnel"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z" />
    </svg>
  );
}

/** Renders the Lucide history icon used to open recent searches. */
function HistoryIcon() {
  return (
    <svg
      aria-hidden="true"
      className="lucide lucide-history"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </svg>
  );
}

/** Renders the Lucide chevron-left icon used to navigate to the previous result. */
function ChevronLeftIcon() {
  return (
    <svg
      aria-hidden="true"
      className="lucide lucide-chevron-left"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

/** Renders the Lucide chevron-right icon used to navigate to the next result. */
function ChevronRightIcon() {
  return (
    <svg
      aria-hidden="true"
      className="lucide lucide-chevron-right"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

/** Renders the Lucide close icon used to hide the omnibox. */
function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      className="lucide lucide-x"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

/** Injects theme-aware OmniBox pseudo-state styles. */
export function OmniBoxWidgetStyles() {
  return (
    <style>{`
      .deck-widget-omni-box {
        --omni-box-surface-background: color-mix(in srgb, var(--button-background, #fff) 72%, transparent);
        --omni-box-row-background: color-mix(in srgb, var(--button-stroke, rgba(255, 255, 255, 0.3)) 72%, transparent);
        --omni-box-dropdown-background: color-mix(in srgb, var(--menu-background, #fff) 65%, transparent);
        --omni-box-option-hover-background: color-mix(in srgb, var(--menu-text, #18181a) 14%, var(--menu-background, #fff));
        --omni-box-focus-ring: hsl(var(--ring, 221.2 83.2% 53.3%));
      }

      .deck-widget-omni-box .${OMNIBOX_INPUT_CLASS},
      .deck-widget-omni-box .${OMNIBOX_BUTTON_CLASS} {
        background: ${OMNIBOX_SURFACE_BACKGROUND};
      }

      .deck-widget-omni-box .${OMNIBOX_INPUT_CLASS}:focus,
      .deck-widget-omni-box .${OMNIBOX_BUTTON_CLASS}:focus,
      .deck-widget-omni-box .${OMNIBOX_OPTION_CLASS}:focus {
        outline: none;
      }

      .deck-widget-omni-box [data-omni-box-controls='true'] {
        background-color: ${OMNIBOX_ROW_BACKGROUND};
      }

      .deck-widget-omni-box [data-omni-box-controls='true']:focus-within {
        outline: 2px solid var(--omni-box-focus-ring);
        outline-offset: 1px;
      }

      .deck-widget-omni-box [data-omni-box-search-icon='true'] {
        color: var(--button-text, rgb(24, 24, 26));
      }

      .deck-widget-omni-box [data-omni-box-dropdown='true'] {
        background-color: ${OMNIBOX_DROPDOWN_BACKGROUND};
        backdrop-filter: var(--menu-backdrop-filter, blur(4px));
        -webkit-backdrop-filter: var(--menu-backdrop-filter, blur(4px));
        box-shadow: var(--menu-shadow, 0px 0px 8px 0px rgba(0, 0, 0, 0.25));
      }

      .deck-widget-omni-box .${OMNIBOX_INPUT_CLASS}::placeholder {
        color: var(--button-icon-idle, rgba(97, 97, 102, 1));
        opacity: 1;
      }

      .deck-widget-omni-box .${OMNIBOX_BUTTON_CLASS}:not(:disabled):hover {
        color: var(--button-icon-hover, rgba(24, 24, 26, 1));
      }

      .deck-widget-omni-box .${OMNIBOX_OPTION_CLASS}:not(.${OMNIBOX_OPTION_ACTIVE_CLASS}):hover {
        background: ${OMNIBOX_OPTION_HOVER_BACKGROUND};
      }

    `}</style>
  );
}

/** Presentation props for the OmniBox input and action controls. */
export type OmniBoxControlsProps = {
  /** Whether only the compact search anchor is visible. */
  readonly isHidden: boolean;
  /** Current input value. */
  readonly query: string;
  /** Input placeholder text. */
  readonly placeholder: string;
  /** Whether the recent-query control is configured. */
  readonly rememberQueries: boolean;
  /** Whether at least one recent query is available. */
  readonly hasQueryHistory: boolean;
  /** Whether previous/next result navigation is visible. */
  readonly showNavigationControls: boolean;
  /** Whether the control row includes a hide action. */
  readonly showAnchorButton: boolean;
  /** Mutable input element ref owned by the parent. */
  readonly inputRef: { current: HTMLInputElement | null };
  /** Parent-owned input handler. */
  readonly onInput: JSX.GenericEventHandler<HTMLInputElement>;
  /** Parent-owned focus handler. */
  readonly onFocus: JSX.FocusEventHandler<HTMLInputElement>;
  /** Parent-owned blur handler. */
  readonly onBlur: JSX.FocusEventHandler<HTMLInputElement>;
  /** Parent-owned keyboard handler. */
  readonly onKeyDown: JSX.KeyboardEventHandler<HTMLInputElement>;
  /** Opens and focuses the OmniBox. */
  readonly onShow: () => void;
  /** Clears the current query. */
  readonly onClearQuery: (event: Event) => void;
  /** Optional caller-owned action identifier declared by the embedded anchor. */
  readonly queryAction?: string;
  /** Whether the query action cannot accept the current query. */
  readonly isQueryActionDisabled: boolean;
  /** Promotes the current query into the caller-owned action. */
  readonly onQueryAction: (event: Event) => void;
  /** Toggles recent-query options. */
  readonly onToggleQueryHistory: (event: Event) => void;
  /** Navigates to the previous or next option. */
  readonly onMoveActiveOption: (delta: -1 | 1) => void;
  /** Hides the OmniBox. */
  readonly onHide: (event: Event) => void;
};

/** Presentation props for the OmniBox results dropdown. */
export type OmniBoxDropdownProps = {
  /** Whether the dropdown should be rendered. */
  readonly isOpen: boolean;
  /** Whether results are currently loading. */
  readonly isLoading: boolean;
  /** Optional caller-rendered summary above the option list. */
  readonly resultsSummary: ComponentChildren;
  /** Visible options in display order. */
  readonly options: ReadonlyArray<OmniBoxOption>;
  /** Current zero-based active option index. */
  readonly activeOptionIndex: number;
  /** Current input query passed to custom option renderers. */
  readonly query: string;
  /** Whether the displayed options come from recent-query history. */
  readonly isShowingQueryHistory: boolean;
  /** Height of each option row. */
  readonly optionRowHeightPx: number;
  /** Vertical gap between option rows. */
  readonly optionRowGapPx: number;
  /** Mutable scrolling-container ref owned by the parent. */
  readonly dropdownRef: { current: HTMLDivElement | null };
  /** Mutable option-element refs owned by the parent. */
  readonly optionElementRefs: { current: Array<HTMLButtonElement | null> };
  /** Optional caller renderer for ordinary search options. */
  readonly renderOption?: (args: OmniBoxRenderOptionArgs) => ComponentChildren;
  /** Selects the visible option at the supplied index. */
  readonly onSelectOption: (option: OmniBoxOption, index: number) => void;
  /** Previews the visible search option at the supplied index. */
  readonly onNavigateOption: (option: OmniBoxOption, index: number) => void;
};

/** Presentation props for the default option content. */
type DefaultOptionContentProps = {
  /** Option whose label and description are rendered. */
  readonly option: OmniBoxOption;
};

/** Presentation props for the search loading row. */
type OmniBoxLoadingRowProps = {
  /** Loading-row height in pixels. */
  readonly heightPx: number;
};

/** Renders the OmniBox input and action controls without owning behavior or state. */
export function OmniBoxControls({
  isHidden,
  query,
  placeholder,
  rememberQueries,
  hasQueryHistory,
  showNavigationControls,
  showAnchorButton,
  inputRef,
  onInput,
  onFocus,
  onBlur,
  onKeyDown,
  onShow,
  onClearQuery,
  queryAction,
  isQueryActionDisabled,
  onQueryAction,
  onToggleQueryHistory,
  onMoveActiveOption,
  onHide,
}: OmniBoxControlsProps) {
  if (isHidden) {
    return (
      <div data-omni-box-anchor="true" style={ANCHOR_ROW_STYLE}>
        <button
          className={OMNIBOX_BUTTON_CLASS}
          type="button"
          title="Open Search"
          aria-label="Open Search"
          style={ANCHOR_BUTTON_STYLE}
          onMouseDown={preventControlBlur}
          onClick={(event) => {
            onShow();
            stopEventPropagation(event as unknown as Event);
          }}
        >
          <MagnifyingGlassIcon />
        </button>
      </div>
    );
  }

  return (
    <div
      data-omni-box-controls="true"
      style={{
        ...INPUT_ROW_STYLE,
        gridTemplateColumns: [
          'auto',
          '1fr',
          ...(query ? ['auto'] : []),
          ...(queryAction && !isQueryActionDisabled ? ['auto'] : []),
          ...(rememberQueries ? ['auto'] : []),
          ...(showNavigationControls ? ['auto', 'auto'] : []),
          ...(showAnchorButton ? ['auto'] : []),
        ].join(' '),
      }}
    >
      <span aria-hidden="true" data-omni-box-search-icon="true" style={SEARCH_ICON_STYLE}>
        <MagnifyingGlassIcon />
      </span>

      <input
        className={OMNIBOX_INPUT_CLASS}
        ref={inputRef}
        type="text"
        value={query}
        placeholder={placeholder}
        style={INPUT_STYLE}
        onInput={onInput}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        aria-label="OmniBox"
      />

      {query && (
        <button
          className={OMNIBOX_BUTTON_CLASS}
          data-omni-box-clear="true"
          type="button"
          title="Clear search"
          aria-label="Clear search"
          style={{ ...NAV_BUTTON_STYLE, opacity: 1 }}
          onMouseDown={preventControlBlur}
          onClick={(event) => {
            onClearQuery(event as unknown as Event);
          }}
        >
          <CloseIcon />
        </button>
      )}

      {queryAction && !isQueryActionDisabled && (
        <button
          className={OMNIBOX_BUTTON_CLASS}
          type="button"
          title="Add search as filter"
          aria-label="Add search as filter"
          disabled={isQueryActionDisabled}
          style={{
            ...NAV_BUTTON_STYLE,
            ...(isQueryActionDisabled ? NAV_BUTTON_DISABLED_STYLE : {}),
          }}
          onMouseDown={preventControlBlur}
          onClick={(event) => {
            onQueryAction(event as unknown as Event);
          }}
        >
          <FilterIcon />
        </button>
      )}

      {rememberQueries && (
        <button
          className={OMNIBOX_BUTTON_CLASS}
          type="button"
          title="Recent searches"
          aria-label="Recent searches"
          disabled={!hasQueryHistory}
          style={{
            ...NAV_BUTTON_STYLE,
            background:
              'var(--omni-box-history-background, var(--omni-box-surface-background, rgba(255, 255, 255, 0.72)))',
            ...(!showNavigationControls && !showAnchorButton ? LAST_NAV_BUTTON_STYLE : {}),
            ...(hasQueryHistory ? {} : HISTORY_BUTTON_DISABLED_STYLE),
          }}
          onMouseDown={preventControlBlur}
          onClick={(event) => {
            onToggleQueryHistory(event as unknown as Event);
          }}
        >
          <HistoryIcon />
        </button>
      )}

      {showNavigationControls && (
        <>
          <button
            className={OMNIBOX_BUTTON_CLASS}
            type="button"
            title="Previous match"
            aria-label="Previous match"
            style={NAV_BUTTON_STYLE}
            onMouseDown={preventControlBlur}
            onClick={(event) => {
              stopEventPropagation(event as unknown as Event);
              onMoveActiveOption(-1);
            }}
          >
            <ChevronLeftIcon />
          </button>

          <button
            className={OMNIBOX_BUTTON_CLASS}
            type="button"
            title="Next match"
            aria-label="Next match"
            style={{
              ...NAV_BUTTON_STYLE,
              ...(showAnchorButton ? {} : LAST_NAV_BUTTON_STYLE),
            }}
            onMouseDown={preventControlBlur}
            onClick={(event) => {
              stopEventPropagation(event as unknown as Event);
              onMoveActiveOption(1);
            }}
          >
            <ChevronRightIcon />
          </button>
        </>
      )}

      {showAnchorButton && (
        <button
          className={OMNIBOX_BUTTON_CLASS}
          type="button"
          title="Hide OmniBox"
          aria-label="Hide OmniBox"
          style={{
            ...NAV_BUTTON_STYLE,
            ...LAST_NAV_BUTTON_STYLE,
          }}
          onMouseDown={preventControlBlur}
          onClick={(event) => {
            onHide(event as unknown as Event);
          }}
        >
          <CloseIcon />
        </button>
      )}
    </div>
  );
}

/** Renders the OmniBox result summary, loading state, and option rows. */
export function OmniBoxDropdown({
  isOpen,
  isLoading,
  resultsSummary,
  options,
  activeOptionIndex,
  query,
  isShowingQueryHistory,
  optionRowHeightPx,
  optionRowGapPx,
  dropdownRef,
  optionElementRefs,
  renderOption,
  onSelectOption,
  onNavigateOption,
}: OmniBoxDropdownProps) {
  if (!isOpen) {
    return null;
  }

  return (
    <div data-omni-box-dropdown="true" style={DROPDOWN_STYLE}>
      {isLoading && options.length > 0 && (
        <div data-omni-box-results-summary="true" style={RESULTS_SUMMARY_STYLE}>
          Searching…
        </div>
      )}
      {!isLoading && resultsSummary != null && resultsSummary !== false && (
        <div data-omni-box-results-summary="true" style={RESULTS_SUMMARY_STYLE}>
          {resultsSummary}
        </div>
      )}

      <div
        ref={dropdownRef}
        role="listbox"
        data-omni-box-options="true"
        style={{
          ...OPTIONS_CONTAINER_STYLE,
          maxHeight: `${
            optionRowHeightPx * MAX_VISIBLE_OPTION_COUNT +
            optionRowGapPx * (MAX_VISIBLE_OPTION_COUNT - 1) +
            OPTIONS_CONTAINER_VERTICAL_PADDING_PX * 2
          }px`,
        }}
        aria-label="OmniBox suggestions"
      >
        {isLoading && options.length === 0 && <OmniBoxLoadingRow heightPx={optionRowHeightPx} />}

        {options.map((option, index) => {
          const isActive = index === activeOptionIndex;
          const content =
            isShowingQueryHistory || isCommandOption(option) ? (
              <DefaultOptionContent option={option} />
            ) : (
              (renderOption?.({
                option,
                index,
                isActive,
                query,
              }) ?? <DefaultOptionContent option={option} />)
            );

          return (
            <button
              key={option.id}
              className={[OMNIBOX_OPTION_CLASS, isActive ? OMNIBOX_OPTION_ACTIVE_CLASS : '']
                .filter(Boolean)
                .join(' ')}
              ref={(element) => {
                optionElementRefs.current[index] = element;
              }}
              type="button"
              role="option"
              aria-selected={isActive}
              disabled={isLoading}
              onMouseDown={preventControlBlur}
              onMouseOver={() => {
                if (!isLoading && !isActive && !isShowingQueryHistory && !isCommandOption(option)) {
                  onNavigateOption(option, index);
                }
              }}
              onClick={(event) => {
                stopEventPropagation(event as unknown as Event);
                if (!isLoading) {
                  onSelectOption(option, index);
                }
              }}
              style={{
                width: '100%',
                border: 0,
                height: `${optionRowHeightPx}px`,
                marginTop: index > 0 ? `${optionRowGapPx}px` : 0,
                display: 'flex',
                alignItems: 'stretch',
                textAlign: 'left',
                padding: '0 12px',
                cursor: isLoading ? 'default' : 'pointer',
                opacity: isLoading ? 0.65 : 1,
                backgroundColor: isActive ? OMNIBOX_OPTION_HOVER_BACKGROUND : 'transparent',
                color: 'var(--menu-text, rgb(24, 24, 26))',
                fontFamily: WIDGET_FONT_FAMILY,
              }}
            >
              {content}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Prevents a control click from blurring the OmniBox input. */
function preventControlBlur(event: JSX.TargetedMouseEvent<HTMLElement>): void {
  event.preventDefault();
  stopEventPropagation(event as unknown as Event);
}

/** Prevents pointer events from reaching the deck canvas. */
function stopEventPropagation(event: Event): void {
  event.stopPropagation();
  if (
    typeof (event as { stopImmediatePropagation?: () => void }).stopImmediatePropagation ===
    'function'
  ) {
    (event as { stopImmediatePropagation: () => void }).stopImmediatePropagation();
  }
}

/** Renders the default label and description for one option. */
function DefaultOptionContent({ option }: DefaultOptionContentProps) {
  return (
    <div style={DEFAULT_OPTION_CONTENT_STYLE}>
      <span
        style={{
          fontSize: '12px',
          color: 'var(--menu-text, rgb(24, 24, 26))',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {option.label}
      </span>
      {option.description && (
        <span
          style={{
            fontSize: '11px',
            color: 'var(--menu-text, rgb(24, 24, 26))',
            opacity: 0.85,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {option.description}
        </span>
      )}
    </div>
  );
}

/** Renders the loading row at the current result-row height. */
function OmniBoxLoadingRow({ heightPx }: OmniBoxLoadingRowProps) {
  return (
    <div
      style={{
        height: `${heightPx}px`,
        display: 'flex',
        alignItems: 'center',
        padding: '0 12px',
        fontSize: '12px',
        color: 'var(--menu-text, rgb(24, 24, 26))',
        opacity: 0.7,
        fontFamily: WIDGET_FONT_FAMILY,
      }}
    >
      Searching…
    </div>
  );
}
