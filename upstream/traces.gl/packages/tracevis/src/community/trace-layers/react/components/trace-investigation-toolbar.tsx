import { useCallback, useLayoutEffect, useState } from 'react';
import {
  Filter,
  GitBranch,
  LayoutDashboard,
  ListTree,
  Palette,
  RotateCcw,
  Ruler,
  Settings,
} from 'lucide-react';

import { formatTimeMs } from '../../trace';
import { TraceDependencyControls } from './trace-dependency-controls';
import { TraceLayoutControls } from './trace-layout-controls';
import { TraceToolbarPopover } from './trace-toolbar-popover';
import { TraceSearchFilterControls } from './trace-search-filter-controls';
import {
  Button,
  Input,
  NativeSelect,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from './ui';

import type { ReactNode } from 'react';
import type {
  TraceColorScheme,
  TraceDependencyRenderStats,
  TraceSearchFilterState,
  TraceThreadNameOption,
  VisSettings,
} from '../../trace';

const TRACE_COLOR_SELECTOR_THEME = {
  trigger:
    'h-6 appearance-none rounded-[var(--ui-control-radius)] border-border border-solid bg-card px-1.5 py-0 text-[11px] shadow-none hover:border-[var(--ui-brand)]',
  dropdown:
    'ui-scrollbar min-h-20 max-h-96 overflow-y-auto rounded-[var(--ui-control-radius)] border border-border bg-popover text-[11px] shadow-[var(--ui-panel-shadow)]',
  item: 'px-2 py-1 text-[11px] hover:bg-[var(--ui-canvas)] focus:bg-[var(--ui-canvas)]',
  selectedItem:
    'data-[state=checked]:bg-[var(--ui-canvas)] data-[state=checked]:font-semibold data-[state=checked]:text-[var(--ui-brand)]',
} as const;

/** Absolute trace-time range committed by the canvas measurement interaction. */
export type TraceInvestigationTimeRange = {
  /** Inclusive range start in milliseconds. */
  readonly startTimeMs: number;
  /** Inclusive range end in milliseconds. */
  readonly endTimeMs: number;
};

/** Typed host command emitted by the reusable investigation toolbar. */
export type TraceInvestigationToolbarCommand =
  | {
      /** Requests a partial visualization-settings update. */
      readonly type: 'settings.update';
      /** Partial visualization settings selected in the toolbar. */
      readonly settings: Partial<VisSettings>;
    }
  | {
      /** Toggles the timeline's interactive time-measure mode. */
      readonly type: 'time-measure.toggle';
    }
  | {
      /** Opens or closes the graph-only Span Tree investigation pane. */
      readonly type: 'span-tree.set-open';
      /** Whether the Span Tree pane should be open. */
      readonly open: boolean;
    }
  | {
      /** Opens the host's complete visualization-settings surface. */
      readonly type: 'settings.open';
    }
  | {
      /** Replaces the bounded scoped search-filter workflow state. */
      readonly type: 'search-filters.change';
      /** Complete immutable search-filter state selected in the toolbar. */
      readonly state: TraceSearchFilterState;
    }
  | {
      /** Resets the mounted timeline to its current graph bounds. */
      readonly type: 'view.reset';
    }
  | {
      /** Copies a host-owned portable investigation link. */
      readonly type: 'share.copy-link';
    }
  | {
      /** Exports a host-owned portable investigation bundle. */
      readonly type: 'share.export-bundle';
    }
  | {
      /** Opens the host's user-initiated investigation bundle importer. */
      readonly type: 'share.import-bundle';
    }
  | {
      /** Opens the host's traces.gl help surface. */
      readonly type: 'help.open';
    };

/** Props for the reusable investigation toolbar above a traces.gl canvas. */
export type TraceInvestigationToolbarProps = {
  /** Available span-color schemes. */
  readonly colorSchemes: readonly TraceColorScheme[];
  /** Optional classes appended to the toolbar root. */
  readonly className?: string;
  /** Optional scoped include/exclude filter state shown in the filter panel. */
  readonly searchFilterState?: Readonly<TraceSearchFilterState>;
  /** Whether the graph-only Span Tree investigation pane is open. */
  readonly spanTreeOpen?: boolean;
  /** Resolved light or dark theme applied to the viewer chrome. */
  readonly themeMode: 'light' | 'dark';
  /** Available loaded thread names for the selected-stream filter. */
  readonly threadNameOptions: readonly TraceThreadNameOption[];
  /** Absolute time range committed by the canvas measurement interaction. */
  readonly timeRange?: TraceInvestigationTimeRange | null;
  /** Whether a trace is mounted and actionable. */
  readonly traceAvailable: boolean;
  /** Current visualization settings. */
  readonly visSettings: VisSettings;
  /** Optional engine-prepared evidence describing filtered and omitted dependency arrows. */
  readonly dependencyRenderStats?: TraceDependencyRenderStats;
  /** Dispatches one typed toolbar command to the embedding host. */
  readonly onCommand: (command: TraceInvestigationToolbarCommand) => void;
};

/** Renders reusable search, filter, layout, navigation, and viewer actions. */
export function TraceInvestigationToolbar(props: TraceInvestigationToolbarProps) {
  const [expandedPanel, setExpandedPanel] = useState<'filters' | 'dependencies' | 'layout' | null>(
    null,
  );
  const filtersExpanded = expandedPanel === 'filters';
  const dependenciesExpanded = expandedPanel === 'dependencies';
  const layoutExpanded = expandedPanel === 'layout';
  const minimumDurationMs = props.visSettings.minBlockTimeMs ?? 0;
  const selectedThreadNames = props.visSettings.selectedThreadNames ?? [];
  const measuredDurationMs = props.timeRange
    ? Math.max(0, props.timeRange.endTimeMs - props.timeRange.startTimeMs)
    : null;
  // Collapse trace-only flyouts before paint when the host unloads the active trace.
  useLayoutEffect(() => {
    if (!props.traceAvailable) {
      setExpandedPanel(null);
    }
  }, [props.traceAvailable]);
  const updateSettings = (settings: Partial<VisSettings>) =>
    props.onCommand({ type: 'settings.update', settings });
  const updateSearchFilters = useCallback(
    (state: TraceSearchFilterState) => {
      setExpandedPanel('filters');
      props.onCommand({ type: 'search-filters.change', state });
    },
    [props.onCommand],
  );
  const setDependenciesOpen = useCallback(
    (open: boolean) => setExpandedPanel(open ? 'dependencies' : null),
    [],
  );
  return (
    <section
      aria-label="Trace actions"
      className={`${props.themeMode === 'dark' ? 'dark' : ''} shrink-0 border-b border-border bg-background text-foreground ${props.className ?? ''}`}
      data-testid="tracevis-investigation-toolbar"
    >
      <div className="flex min-h-10 min-w-0 items-center gap-1 px-2 py-1">
        <ToolbarButton
          ariaControls="tracevis-filter-panel"
          ariaExpanded={filtersExpanded}
          label="Filters"
          onClick={() => setExpandedPanel(filtersExpanded ? null : 'filters')}
          pressed={filtersExpanded}
        >
          <Filter aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Filters</span>
        </ToolbarButton>
        <ToolbarSeparator />
        <ToolbarButton
          ariaControls="tracevis-span-tree-panel"
          ariaExpanded={props.spanTreeOpen}
          disabled={!props.traceAvailable}
          label="Span Tree"
          onClick={() => props.onCommand({ type: 'span-tree.set-open', open: !props.spanTreeOpen })}
          pressed={props.spanTreeOpen}
        >
          <ListTree aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Span Tree</span>
        </ToolbarButton>
        <ToolbarButton
          label="Visualization settings"
          onClick={() => props.onCommand({ type: 'settings.open' })}
        >
          <Settings aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Settings</span>
        </ToolbarButton>
        <TraceToolbarPopover
          content={
            <TraceDependencyControls
              id="tracevis-dependency-panel"
              settings={props.visSettings}
              renderStats={props.dependencyRenderStats}
              themeMode={props.themeMode}
              onSettingsChange={updateSettings}
            />
          }
          open={dependenciesExpanded}
          onOpenChange={setDependenciesOpen}
        >
          <ToolbarButton
            ariaControls="tracevis-dependency-panel"
            ariaExpanded={dependenciesExpanded}
            disabled={!props.traceAvailable}
            label="Dependency arrows"
            onClick={() => setExpandedPanel(dependenciesExpanded ? null : 'dependencies')}
            pressed={dependenciesExpanded}
          >
            <GitBranch aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Arrows</span>
          </ToolbarButton>
        </TraceToolbarPopover>
        <ToolbarButton
          ariaControls="tracevis-layout-panel"
          ariaExpanded={layoutExpanded}
          disabled={!props.traceAvailable}
          label="Trace layout"
          onClick={() => setExpandedPanel(layoutExpanded ? null : 'layout')}
          pressed={layoutExpanded}
        >
          <LayoutDashboard aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Layout</span>
        </ToolbarButton>
        <ToolbarButton
          disabled={!props.traceAvailable}
          label="Measure time"
          onClick={() => props.onCommand({ type: 'time-measure.toggle' })}
          pressed={props.timeRange != null}
        >
          <Ruler aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">
            {measuredDurationMs == null ? 'Measure' : formatTimeMs(measuredDurationMs)}
          </span>
        </ToolbarButton>
        <ToolbarButton
          disabled={!props.traceAvailable}
          label="Reset view"
          onClick={() => props.onCommand({ type: 'view.reset' })}
        >
          <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Reset</span>
        </ToolbarButton>
        <div className="flex-1" />
        <ToolbarSeparator />
        <div className="flex h-6 min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
          <Palette aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Color</span>
          <Select
            value={props.visSettings.traceColorSchemeId}
            onValueChange={(traceColorSchemeId) => updateSettings({ traceColorSchemeId })}
          >
            <SelectTrigger
              aria-label="Color"
              className={`${TRACE_COLOR_SELECTOR_THEME.trigger} max-w-44 gap-1`}
            >
              <TraceColorPalette schemeId={props.visSettings.traceColorSchemeId} />
              <span className="truncate">
                {resolveTraceColorSchemeName(
                  props.colorSchemes,
                  props.visSettings.traceColorSchemeId,
                )}
              </span>
            </SelectTrigger>
            <SelectContent
              className={`${props.themeMode === 'dark' ? 'dark' : ''} ${TRACE_COLOR_SELECTOR_THEME.dropdown} min-w-80`}
            >
              {props.colorSchemes.map((scheme) => (
                <SelectItem
                  className={`${TRACE_COLOR_SELECTOR_THEME.item} ${TRACE_COLOR_SELECTOR_THEME.selectedItem} items-start pl-7 pr-2`}
                  key={scheme.id}
                  value={scheme.id}
                >
                  <div className="grid gap-0.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium">
                      <TraceColorPalette schemeId={scheme.id} />
                      <span>{scheme.name ?? scheme.id}</span>
                    </div>
                    <span className="text-[11px] font-normal text-muted-foreground">
                      {scheme.description ?? 'Color spans with this visualization scheme.'}
                    </span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {filtersExpanded ? (
        <div
          id="tracevis-filter-panel"
          className="grid gap-3 border-t border-border bg-muted/40 px-3 py-3 sm:grid-cols-2 xl:grid-cols-[minmax(15rem,1fr)_minmax(15rem,1fr)_minmax(18rem,2fr)]"
        >
          {props.searchFilterState ? (
            <TraceSearchFilterControls
              className="sm:col-span-2 xl:col-span-3"
              disabled={!props.traceAvailable}
              state={props.searchFilterState}
              onChange={updateSearchFilters}
            />
          ) : null}
          <label className="space-y-1 text-xs text-muted-foreground">
            <span className="block font-medium text-foreground">Minimum duration (ms)</span>
            <Input
              aria-label="Minimum span duration"
              max={1000}
              min={0}
              step={1}
              type="number"
              value={minimumDurationMs}
              onChange={(event) =>
                updateSettings({
                  minBlockTimeMs: normalizeMinimumDuration(event.currentTarget.value),
                })
              }
            />
            <span className="block">Hide spans shorter than this duration. Use 0 to disable.</span>
          </label>

          <label className="space-y-1 text-xs text-muted-foreground">
            <span className="block font-medium text-foreground">Stream filter</span>
            <NativeSelect
              aria-label="Stream filter"
              className="h-8 w-full text-sm"
              value={props.visSettings.threadDisplayMode}
              onChange={(event) =>
                updateSettings({
                  threadDisplayMode: event.currentTarget.value as VisSettings['threadDisplayMode'],
                })
              }
            >
              <option value="all">All streams</option>
              <option value="active">Active streams</option>
              <option value="minimal">Minimal streams</option>
              <option value="selected">Selected streams</option>
            </NativeSelect>
          </label>

          <fieldset className="min-w-0 space-y-1 text-xs text-muted-foreground">
            <legend className="font-medium text-foreground">Selected streams</legend>
            <div className="max-h-28 overflow-y-auto rounded-sm border border-input bg-card p-2 shadow-sm">
              {props.threadNameOptions.length > 0 ? (
                <div className="grid gap-1 sm:grid-cols-2">
                  {props.threadNameOptions.map((option) => {
                    const checked = selectedThreadNames.includes(option.value);
                    return (
                      <label key={option.value} className="flex min-w-0 items-center gap-2">
                        <input
                          checked={checked}
                          type="checkbox"
                          onChange={() =>
                            updateSettings({
                              selectedThreadNames: checked
                                ? selectedThreadNames.filter((name) => name !== option.value)
                                : [...selectedThreadNames, option.value],
                            })
                          }
                        />
                        <span className="truncate text-foreground" title={option.label}>
                          {option.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <span>No named streams are loaded.</span>
              )}
            </div>
          </fieldset>
        </div>
      ) : null}
      {layoutExpanded ? (
        <TraceLayoutControls
          className="border-t border-border bg-muted/40 px-3 py-3"
          id="tracevis-layout-panel"
          settings={props.visSettings}
          onSettingsChange={updateSettings}
        />
      ) : null}
    </section>
  );
}

type ToolbarButtonProps = {
  readonly ariaControls?: string;
  readonly ariaExpanded?: boolean;
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly pressed?: boolean;
};

function ToolbarButton(props: ToolbarButtonProps) {
  return (
    <Button
      type="button"
      aria-controls={props.ariaControls}
      aria-expanded={props.ariaExpanded}
      aria-label={props.label}
      aria-pressed={props.pressed}
      className="h-6 gap-1 px-1.5 text-[11px]"
      size="sm"
      variant={props.pressed ? 'secondary' : 'ghost'}
      disabled={props.disabled}
      onClick={props.onClick}
      title={props.label}
    >
      {props.children}
    </Button>
  );
}

function ToolbarSeparator() {
  return <span aria-hidden="true" className="h-5 w-px shrink-0 bg-border" />;
}

function normalizeMinimumDuration(rawValue: string): number {
  const value = Number(rawValue);
  return Number.isFinite(value) ? Math.min(1000, Math.max(0, Math.round(value))) : 0;
}

function resolveTraceColorSchemeName(
  colorSchemes: readonly TraceColorScheme[],
  selectedSchemeId: string,
): string {
  const selectedScheme = colorSchemes.find((scheme) => scheme.id === selectedSchemeId);
  return selectedScheme?.name ?? selectedSchemeId;
}

function TraceColorPalette({ schemeId }: { readonly schemeId: string }) {
  const colors = TRACE_COLOR_SCHEME_PALETTES[schemeId] ?? TRACE_COLOR_SCHEME_PALETTES.default;
  return (
    <span
      aria-hidden="true"
      className="flex h-3 w-12 shrink-0 overflow-hidden rounded-[2px] border border-border"
    >
      {colors.map((color) => (
        <span className="h-full flex-1" key={color} style={{ backgroundColor: color }} />
      ))}
    </span>
  );
}

const TRACE_COLOR_SCHEME_PALETTES: Readonly<Record<string, readonly string[]>> = {
  processes: ['#3b82f6', '#f59e0b', '#10b981', '#a855f7', '#f97316'],
  activity: ['#60a5fa', '#22d3ee', '#4ade80', '#fb923c', '#c084fc'],
  perfetto: ['#f59e0b', '#2563eb', '#10b981', '#d946ef', '#f97316'],
  categories: ['#3b82f6', '#f59e0b', '#10b981', '#d946ef', '#f97316'],
  default: ['#64748b', '#94a3b8', '#cbd5e1'],
};
