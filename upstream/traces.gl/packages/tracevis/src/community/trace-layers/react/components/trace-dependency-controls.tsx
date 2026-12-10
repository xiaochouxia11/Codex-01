import {
  DEFAULT_MAX_DEPENDENCY_EDGES_PER_LAYER,
  MAX_DEPENDENCY_EDGES_PER_LAYER,
  normalizeTraceDependencyRenderKeywords,
} from '../../trace';

import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, Slider } from './ui';

import type { TraceDependencyRenderStats, VisSettings } from '../../trace';

const EMPTY_DEPENDENCY_KEYWORDS: readonly string[] = [];

/** Dependency settings exposed by the compact trace controls. */
export type TraceDependencyControlSettings = Omit<
  Pick<
    VisSettings,
    | 'sameProcessDependencyMode'
    | 'crossProcessDependencyMode'
    | 'lineRoutingMode'
    | 'dependencyAnchorMode'
    | 'renderRpcDependenciesVertically'
    | 'dependencyOpacity'
    | 'dependencyDisplayMode'
    | 'dependencyKeywords'
    | 'minDependencyWaitTimeMs'
    | 'dependencyAggregationMode'
    | 'maxDependencyEdgesPerLayer'
  >,
  'dependencyAnchorMode'
> & {
  /** Optional for hosts that have not adopted adaptive dependency anchors yet. */
  dependencyAnchorMode?: VisSettings['dependencyAnchorMode'];
};

/** Props for the reusable dependency display controls. */
export type TraceDependencyControlsProps = {
  /** Current dependency display settings. */
  readonly settings: TraceDependencyControlSettings;
  /** Applies one or more dependency setting changes. */
  readonly onSettingsChange: (settings: Partial<TraceDependencyControlSettings>) => void;
  /** Optional engine-prepared evidence describing filtered and omitted arrows. */
  readonly renderStats?: TraceDependencyRenderStats;
  /** Optional classes appended to the controls root. */
  readonly className?: string;
  /** Optional DOM id used by a controlling toolbar action. */
  readonly id?: string;
  /** Resolved light or dark theme applied to portal-backed dropdown menus. */
  readonly themeMode?: 'light' | 'dark';
};

/** Renders compact visibility and shape controls for trace dependency arrows. */
export function TraceDependencyControls({
  settings,
  onSettingsChange,
  className = '',
  id,
  renderStats,
  themeMode = 'light',
}: TraceDependencyControlsProps) {
  const dependencyKeywords = settings.dependencyKeywords ?? EMPTY_DEPENDENCY_KEYWORDS;
  const minDependencyWaitTimeMs = settings.minDependencyWaitTimeMs ?? 0;
  const maxDependencyEdgesPerLayer =
    settings.maxDependencyEdgesPerLayer ?? DEFAULT_MAX_DEPENDENCY_EDGES_PER_LAYER;
  const [keywordDraft, setKeywordDraft] = useState(dependencyKeywords.join(', '));
  const [minimumWaitDraft, setMinimumWaitDraft] = useState(String(minDependencyWaitTimeMs));
  const [edgeLimitDraft, setEdgeLimitDraft] = useState(String(maxDependencyEdgesPerLayer));
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Keep the local keyword draft synchronized when settings are restored or changed elsewhere.
  useEffect(() => setKeywordDraft(dependencyKeywords.join(', ')), [dependencyKeywords]);
  // Keep the local wait draft synchronized when settings are restored or changed elsewhere.
  useEffect(() => setMinimumWaitDraft(String(minDependencyWaitTimeMs)), [minDependencyWaitTimeMs]);
  // Keep the local edge-limit draft synchronized when settings are restored or changed elsewhere.
  useEffect(
    () => setEdgeLimitDraft(String(maxDependencyEdgesPerLayer)),
    [maxDependencyEdgesPerLayer],
  );
  const rootClassName = [
    'grid w-[min(34rem,calc(100vw-1rem))] gap-4 rounded-[var(--ui-control-radius)] border border-border bg-popover p-4 text-popover-foreground shadow-[var(--ui-panel-shadow)]',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      aria-label="Dependency display controls"
      className={rootClassName}
      data-testid="trace-dependency-controls"
      id={id}
      role="region"
    >
      <header>
        <h2 className="text-sm font-semibold text-foreground">Arrows</h2>
        <p className="text-xs text-muted-foreground">
          Control which relationships compete for attention.
        </p>
      </header>

      <section className="grid gap-2.5">
        <h3 className="text-xs font-semibold text-muted-foreground">Visibility</h3>
        <DependencySelect
          label="Same process"
          value={settings.sameProcessDependencyMode}
          onChange={(value) =>
            onSettingsChange({
              sameProcessDependencyMode:
                value as TraceDependencyControlSettings['sameProcessDependencyMode'],
            })
          }
          options={[
            ['all', 'All'],
            ['warnings', 'Warnings'],
            ['submit', 'Submits'],
            ['none', 'None'],
          ]}
          themeMode={themeMode}
        />
        <DependencySelect
          label="Cross process"
          value={settings.crossProcessDependencyMode}
          onChange={(value) =>
            onSettingsChange({
              crossProcessDependencyMode:
                value as TraceDependencyControlSettings['crossProcessDependencyMode'],
            })
          }
          options={[
            ['all', 'Shown'],
            ['none', 'None'],
          ]}
          themeMode={themeMode}
        />
      </section>

      <section className="grid gap-2.5 border-t border-border pt-4">
        <h3 className="text-xs font-semibold text-muted-foreground">Shape</h3>
        <DependencySelect
          label="Arrow layout"
          value={settings.lineRoutingMode}
          onChange={(value) =>
            onSettingsChange({
              lineRoutingMode: value as TraceDependencyControlSettings['lineRoutingMode'],
            })
          }
          options={[
            ['straight', 'Straight'],
            ['curve', 'Curved'],
          ]}
          themeMode={themeMode}
        />
        <DependencySelect
          label="Arrow anchors"
          value={settings.dependencyAnchorMode ?? 'start-to-start'}
          onChange={(value) =>
            onSettingsChange({
              dependencyAnchorMode: value as TraceDependencyControlSettings['dependencyAnchorMode'],
            })
          }
          options={[
            ['start-to-start', 'Authored wait modes'],
            ['adaptive', 'Adaptive anchors'],
          ]}
          themeMode={themeMode}
        />
        <label className="flex items-start gap-2 text-xs text-foreground">
          <input
            checked={settings.renderRpcDependenciesVertically}
            className="mt-0.5"
            type="checkbox"
            onChange={(event) =>
              onSettingsChange({ renderRpcDependenciesVertically: event.currentTarget.checked })
            }
          />
          <span>
            <span className="block font-medium">Vertical RPC arrows</span>
            <span className="block text-muted-foreground">
              Align marked RPC dependencies with the child span start.
            </span>
          </span>
        </label>
      </section>

      <section className="grid gap-2.5 border-t border-border pt-4">
        <h3 className="text-xs font-semibold text-muted-foreground">Appearance</h3>
        <label className="grid grid-cols-[5rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-xs text-foreground">
          <span>Opacity</span>
          <Slider
            aria-label="Dependency opacity"
            max={1}
            min={0}
            step={0.05}
            value={settings.dependencyOpacity}
            onChange={(event) =>
              onSettingsChange({ dependencyOpacity: Number(event.currentTarget.value) })
            }
          />
          <output className="rounded-[var(--ui-control-radius)] border border-border bg-card px-1.5 py-1 text-center font-mono text-[11px] text-foreground">
            {settings.dependencyOpacity.toFixed(2)}
          </output>
        </label>
      </section>

      <section className="border-t border-border pt-3">
        <button
          aria-expanded={advancedOpen}
          className="flex w-full items-center justify-between rounded-[var(--ui-control-radius)] px-1 py-1 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => setAdvancedOpen((open) => !open)}
          type="button"
        >
          Advanced
          <ChevronDown
            aria-hidden="true"
            className={`h-3.5 w-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
          />
        </button>
        {advancedOpen ? (
          <div className="grid gap-3 pt-3">
            <DependencySelect
              label="Keyword filter"
              value={settings.dependencyDisplayMode ?? 'all'}
              onChange={(value) =>
                onSettingsChange({
                  dependencyDisplayMode:
                    value as TraceDependencyControlSettings['dependencyDisplayMode'],
                })
              }
              options={[
                ['all', 'Off'],
                ['include', 'Include matches'],
                ['exclude', 'Exclude matches'],
              ]}
              themeMode={themeMode}
            />
            <form
              className="grid gap-3"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                onSettingsChange({
                  dependencyKeywords: [
                    ...normalizeTraceDependencyRenderKeywords(keywordDraft.split(/[,;\n]/u)),
                  ],
                  minDependencyWaitTimeMs: parseNonNegativeNumber(minimumWaitDraft, 0),
                  maxDependencyEdgesPerLayer: parsePositiveInteger(
                    edgeLimitDraft,
                    DEFAULT_MAX_DEPENDENCY_EDGES_PER_LAYER,
                    MAX_DEPENDENCY_EDGES_PER_LAYER,
                  ),
                });
              }}
            >
              <label className="grid gap-1 text-xs text-muted-foreground">
                <span>Keywords</span>
                <Input
                  aria-label="Dependency keywords"
                  className="h-7 text-xs"
                  placeholder="PARENT, SUBMIT"
                  value={keywordDraft}
                  onChange={(event) => setKeywordDraft(event.currentTarget.value)}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <DependencyNumberInput
                  label="Minimum wait (ms)"
                  min={0}
                  value={minimumWaitDraft}
                  onChange={setMinimumWaitDraft}
                />
                <DependencyNumberInput
                  label="Max arrows / layer"
                  max={MAX_DEPENDENCY_EDGES_PER_LAYER}
                  min={1}
                  value={edgeLimitDraft}
                  onChange={setEdgeLimitDraft}
                />
              </div>
              <Button className="justify-self-start" size="sm" variant="outline" type="submit">
                Apply density filters
              </Button>
            </form>
            <DependencySelect
              label="Duplicate endpoints"
              value={settings.dependencyAggregationMode ?? 'none'}
              onChange={(value) =>
                onSettingsChange({
                  dependencyAggregationMode:
                    value as TraceDependencyControlSettings['dependencyAggregationMode'],
                })
              }
              options={[
                ['none', 'Keep separate'],
                ['exact', 'Combine exact'],
              ]}
              themeMode={themeMode}
            />
            {renderStats ? <DependencyRenderStatsSummary stats={renderStats} /> : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

/** Props for one compact numeric dependency input. */
type DependencyNumberInputProps = {
  /** Visible and accessible input label. */
  readonly label: string;
  /** Minimum accepted browser input value. */
  readonly min: number;
  /** Optional maximum accepted browser input value. */
  readonly max?: number;
  /** Current string draft retained until the surrounding form is applied. */
  readonly value: string;
  /** Updates the local string draft. */
  readonly onChange: (value: string) => void;
};

/** Renders one locally drafted numeric density field. */
function DependencyNumberInput({ label, min, max, value, onChange }: DependencyNumberInputProps) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <Input
        aria-label={label}
        className="h-7 text-xs"
        max={max}
        min={min}
        step={min === 0 ? 'any' : 1}
        type="number"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

/** Renders immutable engine-prepared degradation evidence without scanning dependency rows. */
function DependencyRenderStatsSummary({ stats }: { readonly stats: TraceDependencyRenderStats }) {
  return (
    <output className="rounded-md border border-border bg-muted/50 px-2 py-1.5 text-xs text-muted-foreground">
      <strong className="text-foreground">{stats.renderedDependencyCount.toLocaleString()}</strong>{' '}
      of {stats.matchedDependencyCount.toLocaleString()} matching arrows rendered
      {stats.aggregatedDependencyCount > 0
        ? ` · ${stats.aggregatedDependencyCount.toLocaleString()} combined`
        : ''}
      {stats.omittedDependencyCount > 0
        ? ` · ${stats.omittedDependencyCount.toLocaleString()} sampled out`
        : ''}
    </output>
  );
}

/** Parses a non-negative finite number or returns the supplied fallback. */
function parseNonNegativeNumber(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
}

/** Parses a positive integer or returns the supplied fallback. */
function parsePositiveInteger(value: string, fallback: number, maximum: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(maximum, Math.max(1, Math.round(parsed))) : fallback;
}

/** Props for one compact dependency select row. */
type DependencySelectProps = {
  /** Visible and accessible control label. */
  readonly label: string;
  /** Current option value. */
  readonly value: string;
  /** Applies the selected option value. */
  readonly onChange: (value: string) => void;
  /** Ordered option values and labels. */
  readonly options: ReadonlyArray<readonly [value: string, label: string]>;
  /** Resolved light or dark theme applied to the portal-backed menu. */
  readonly themeMode: 'light' | 'dark';
};

/** Renders one label and select inside the compact dependency panel. */
function DependencySelect({ label, value, onChange, options, themeMode }: DependencySelectProps) {
  return (
    <div className="grid min-w-0 grid-cols-[7rem_minmax(0,1fr)] items-center gap-2 text-xs text-foreground">
      <span>{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label} className="h-7 min-w-0 text-xs">
          <span>{options.find(([optionValue]) => optionValue === value)?.[1] ?? value}</span>
        </SelectTrigger>
        <SelectContent className={themeMode === 'dark' ? 'dark' : ''}>
          {options.map(([optionValue, optionLabel]) => (
            <SelectItem key={optionValue} value={optionValue}>
              {optionLabel}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
