import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleHelp, Download, Link2, Moon, Search, Sparkles, Sun, Upload } from 'lucide-react';
import { commandManager } from 'traces.gl/panels';
import {
  Button,
  TRACE_SEARCH_FILTER_OMNIBOX_QUERY_ACTION,
  TRACEVIS_HELP_COMMAND_ID,
  TraceInvestigationToolbar,
  useTraceSearchFilterOmniBoxAction,
} from 'traces.gl/trace-layers/react';
import { createTraceSearchFilterState } from 'traces.gl/trace-layers/trace';
import { TRACEVIS_TIME_MEASURE_COMMAND_ID } from 'traces.gl/widgets';

import type {
  TraceInvestigationToolbarCommand,
  TraceInvestigationToolbarProps,
} from 'traces.gl/trace-layers/react';
import type { TraceSearchFilterState } from 'traces.gl/trace-layers/trace';
import type { CSSProperties } from 'react';

const TRACEVIS_SETTINGS_COMMAND_ID = 'tracevis-studio-settings.toggle';
const OMNI_BOX_ACTIVE_ATTRIBUTE = 'data-omni-box-active';
const EMPTY_TRACE_SEARCH_FILTER_STATE = createTraceSearchFilterState();
const HEADER_ACTION_BUTTON_CLASS_NAME = 'h-6 justify-start gap-1 px-1.5 text-[11px]';
/**
 * Local OmniBox token overlay matching the compact action-header search treatment.
 *
 * These variables intentionally sit on the anchor rather than changing the widget defaults, so
 * the same OmniBox can retain its standard presentation in other viewer surfaces.
 */
export const TRACEVIS_HEADER_OMNI_BOX_THEME = {
  '--button-size': '28px',
  // OmniBox adds a 1px frame on each side of the control row; 26px yields the same 28px
  // outside height as the action-bar Color selector.
  '--omni-box-control-height': '26px',
  '--omni-box-dropdown-background': 'hsl(var(--popover))',
  '--omni-box-option-hover-background': 'hsl(var(--primary) / 0.2)',
  '--omni-box-surface-background': 'hsl(var(--background))',
  '--omni-box-control-gap': '0px',
  // The transparent history button reveals the control-row surface beneath it. Keep that row on
  // the same themed background as the input instead of OmniBox's translucent default.
  '--omni-box-row-background': 'hsl(var(--background))',
  '--omni-box-history-background': 'transparent',
  '--button-corner-radius': 'var(--ui-control-radius)',
  '--button-background': 'hsl(var(--background))',
  '--button-stroke': 'hsl(var(--foreground))',
  '--button-inner-stroke': '1px solid hsl(var(--foreground))',
  '--button-shadow': 'none',
  '--button-backdrop-filter': 'unset',
  '--button-icon-idle': 'hsl(var(--muted-foreground))',
  '--button-icon-hover': 'hsl(var(--foreground))',
  '--button-text': 'hsl(var(--foreground))',
  '--menu-background': 'hsl(var(--muted))',
  '--menu-backdrop-filter': 'blur(4px)',
  '--menu-border': '1px solid hsl(var(--border))',
  '--menu-shadow': '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  '--menu-text': 'hsl(var(--popover-foreground))',
  '--menu-item-hover': 'color-mix(in srgb, hsl(var(--foreground)) 18%, transparent)',
} as const satisfies Record<string, string>;

/** Demo adapter props for the public traces.gl investigation toolbar. */
export type TracevisTopActionBarProps = Omit<
  TraceInvestigationToolbarProps,
  'onCommand' | 'omniBoxAnchorRef'
> & {
  /** Applies a partial visualization-settings update. */
  readonly onSettingsChange: (
    settings: Extract<TraceInvestigationToolbarCommand, { type: 'settings.update' }>['settings'],
  ) => void;
  /** Opens or closes the graph-only Span Tree investigation pane. */
  readonly onSpanTreeOpenChange?: (open: boolean) => void;
  /** Resets the mounted timeline to its current graph bounds. */
  readonly onResetView?: () => void;
  /** Applies one complete reusable search-filter state replacement. */
  readonly onSearchFilterStateChange?: (state: TraceSearchFilterState) => void;
};

/** Props for host-level actions pinned above the trace catalog. */
export type TracevisHeaderActionsProps = {
  /** Whether the current workspace has a trace that can be shared or exported. */
  readonly traceAvailable: boolean;
  /** Resolved light or dark theme applied to the viewer chrome. */
  readonly themeMode: 'light' | 'dark';
  /** Copies a portable link for the current bounded investigation state. */
  readonly onCopyInvestigationLink?: () => void;
  /** Opens a user-reviewed Codex task draft for the current mounted trace. */
  readonly onOpenInCodex?: () => void;
  /** Downloads a portable investigation bundle for the current workspace. */
  readonly onExportInvestigationBundle?: () => void;
  /** Imports one user-selected portable investigation bundle file. */
  readonly onImportInvestigationBundle?: (file: File) => void;
  /** Changes the shared viewer theme from the compact header control. */
  readonly onThemeModeChange: (themeMode: 'light' | 'dark') => void;
};

/** Props for the global traces.gl header search host. */
export type TracevisHeaderSearchProps = {
  /** Ref callback used by deck.gl to mount the shared traces.gl OmniBox. */
  readonly omniBoxAnchorRef: (element: HTMLDivElement | null) => void;
  /** Optional scoped include/exclude filter state offered through OmniBox actions. */
  readonly searchFilterState?: Readonly<TraceSearchFilterState>;
  /** Whether a trace is mounted and searchable. */
  readonly traceAvailable: boolean;
  /** Replaces the bounded scoped search-filter workflow state. */
  readonly onSearchFilterStateChange?: (state: TraceSearchFilterState) => void;
};

/** Connects the public toolbar command model to the standalone demo host. */
export function TracevisTopActionBar({
  onResetView,
  onSearchFilterStateChange,
  onSettingsChange,
  onSpanTreeOpenChange,
  ...toolbarProps
}: TracevisTopActionBarProps) {
  const handleCommand = useCallback(
    (command: TraceInvestigationToolbarCommand) => {
      switch (command.type) {
        case 'settings.update':
          onSettingsChange(command.settings);
          return;
        case 'time-measure.toggle':
          commandManager.executeCommand(TRACEVIS_TIME_MEASURE_COMMAND_ID);
          return;
        case 'span-tree.set-open':
          onSpanTreeOpenChange?.(command.open);
          return;
        case 'settings.open':
          commandManager.executeCommand(TRACEVIS_SETTINGS_COMMAND_ID);
          return;
        case 'search-filters.change':
          onSearchFilterStateChange?.(command.state);
          return;
        case 'view.reset':
          onResetView?.();
          return;
        case 'share.copy-link':
        case 'share.export-bundle':
        case 'share.import-bundle':
          return;
        case 'help.open':
          commandManager.executeCommand(TRACEVIS_HELP_COMMAND_ID);
      }
    },
    [onResetView, onSearchFilterStateChange, onSettingsChange, onSpanTreeOpenChange],
  );

  return <TraceInvestigationToolbar {...toolbarProps} onCommand={handleCommand} />;
}

/** Hosts the shared traces.gl OmniBox in the global workspace header. */
export function TracevisHeaderSearch({
  omniBoxAnchorRef,
  searchFilterState,
  traceAvailable,
  onSearchFilterStateChange,
}: TracevisHeaderSearchProps) {
  const [omniBoxAnchorElement, setOmniBoxAnchorElement] = useState<HTMLDivElement | null>(null);
  const [isSearchActive, setIsSearchActive] = useState(false);
  const setOmniBoxAnchor = useCallback(
    (element: HTMLDivElement | null) => {
      setOmniBoxAnchorElement(element);
      omniBoxAnchorRef(element);
    },
    [omniBoxAnchorRef],
  );
  const updateSearchFilters = useCallback(
    (state: TraceSearchFilterState) => onSearchFilterStateChange?.(state),
    [onSearchFilterStateChange],
  );
  useTraceSearchFilterOmniBoxAction({
    anchorElement: omniBoxAnchorElement,
    state: searchFilterState ?? EMPTY_TRACE_SEARCH_FILTER_STATE,
    onChange: updateSearchFilters,
  });
  // OmniBox owns its focus/query state outside React; mirror its active attribute so the header can
  // expand leftward while preserving the fixed position of the actions on its right.
  useEffect(() => {
    if (!omniBoxAnchorElement) {
      setIsSearchActive(false);
      return;
    }
    const syncSearchActiveState = () => {
      setIsSearchActive(omniBoxAnchorElement.hasAttribute(OMNI_BOX_ACTIVE_ATTRIBUTE));
    };
    syncSearchActiveState();
    const observer = new MutationObserver(syncSearchActiveState);
    observer.observe(omniBoxAnchorElement, {
      attributeFilter: [OMNI_BOX_ACTIVE_ATTRIBUTE],
      attributes: true,
    });
    return () => observer.disconnect();
  }, [omniBoxAnchorElement]);

  return (
    <div className="flex min-w-0 flex-1 justify-end" aria-label="Trace search">
      <div
        ref={setOmniBoxAnchor}
        className={
          'h-7 max-w-full transition-[width] duration-200 ease-out ' +
          (isSearchActive ? 'w-full max-w-xl' : 'w-72')
        }
        data-omni-box-query-action={
          searchFilterState ? TRACE_SEARCH_FILTER_OMNIBOX_QUERY_ACTION : undefined
        }
        data-testid="tracevis-omni-box-anchor"
        style={TRACEVIS_HEADER_OMNI_BOX_THEME as CSSProperties}
      >
        {!traceAvailable ? (
          <div className="flex h-7 items-center gap-1.5 rounded-[var(--ui-control-radius)] border border-border bg-background px-2 text-[11px] text-muted-foreground opacity-70">
            <Search aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Load a trace to search</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Renders host-level sharing actions on the right side of the global header. */
export function TracevisHeaderActions({
  traceAvailable,
  themeMode,
  onCopyInvestigationLink,
  onOpenInCodex,
  onExportInvestigationBundle,
  onImportInvestigationBundle,
  onThemeModeChange,
}: TracevisHeaderActionsProps) {
  const bundleFileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <section
      aria-label="Trace workspace actions"
      className={`${themeMode === 'dark' ? 'dark' : ''} flex shrink-0 items-center gap-1 text-card-foreground`}
      data-testid="tracevis-header-actions"
    >
      {onOpenInCodex ? (
        <Button
          aria-label="Open in Codex"
          className={HEADER_ACTION_BUTTON_CLASS_NAME}
          disabled={!traceAvailable}
          onClick={onOpenInCodex}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
          Open in Codex
        </Button>
      ) : null}
      {onCopyInvestigationLink ? (
        <Button
          aria-label="Copy investigation link"
          className={HEADER_ACTION_BUTTON_CLASS_NAME}
          disabled={!traceAvailable}
          onClick={onCopyInvestigationLink}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Link2 aria-hidden="true" className="h-3.5 w-3.5" />
          Copy link
        </Button>
      ) : null}
      <Button
        aria-label="Export investigation bundle"
        className={HEADER_ACTION_BUTTON_CLASS_NAME}
        disabled={!traceAvailable}
        onClick={onExportInvestigationBundle}
        size="sm"
        type="button"
        variant="ghost"
      >
        <Download aria-hidden="true" className="h-3.5 w-3.5" />
        Export
      </Button>
      <Button
        aria-label="Import investigation bundle"
        className={HEADER_ACTION_BUTTON_CLASS_NAME}
        onClick={() => bundleFileInputRef.current?.click()}
        size="sm"
        type="button"
        variant="ghost"
      >
        <Upload aria-hidden="true" className="h-3.5 w-3.5" />
        Import
      </Button>
      <div className="ml-1 flex items-center gap-0.5 border-l border-border pl-1">
        <Button
          aria-label={themeMode === 'dark' ? 'Use light theme' : 'Use dark theme'}
          className="h-6 w-6 p-0"
          onClick={() => onThemeModeChange(themeMode === 'dark' ? 'light' : 'dark')}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          {themeMode === 'dark' ? (
            <Sun aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <Moon aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </Button>
        <Button
          aria-label="Help"
          className="h-6 w-6 p-0"
          onClick={() => commandManager.executeCommand(TRACEVIS_HELP_COMMAND_ID)}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" />
        </Button>
      </div>
      <input
        ref={bundleFileInputRef}
        accept="application/json,.json,.tracevis.json"
        aria-label="Choose investigation bundle"
        className="hidden"
        type="file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) {
            onImportInvestigationBundle?.(file);
          }
        }}
      />
    </section>
  );
}
