import type { VisSettings } from '../../trace';
import type { ReactNode } from 'react';

/** Layout settings exposed by the compact trace controls. */
export type TraceLayoutControlSettings = Pick<
  VisSettings,
  | 'layoutDensity'
  | 'trackAggregationMode'
  | 'processOverviewAggregation'
  | 'maxVisibleLanesPerThread'
  | 'maxVisibleLanesUnlimited'
  | 'showEmptyProcesses'
  | 'startingProcessesMode'
>;

/** Props for the reusable trace layout controls. */
export type TraceLayoutControlsProps = {
  /** Current trace layout settings. */
  readonly settings: TraceLayoutControlSettings;
  /** Applies one or more trace layout setting changes. */
  readonly onSettingsChange: (settings: Partial<TraceLayoutControlSettings>) => void;
  /** Optional classes appended to the controls root. */
  readonly className?: string;
  /** Optional DOM id used by a controlling toolbar action. */
  readonly id?: string;
};

/** Renders compact row, lane, and startup controls for a trace layout. */
export function TraceLayoutControls({
  settings,
  onSettingsChange,
  className = '',
  id,
}: TraceLayoutControlsProps) {
  const laneLimit = settings.maxVisibleLanesUnlimited
    ? 0
    : normalizeLaneLimit(settings.maxVisibleLanesPerThread ?? 0);

  return (
    <div
      aria-label="Trace layout controls"
      className={`grid gap-4 md:grid-cols-2 xl:grid-cols-3 ${className}`.trim()}
      data-testid="trace-layout-controls"
      id={id}
      role="region"
    >
      <LayoutGroup title="Rows">
        <LayoutSelect
          label="Span spacing"
          value={settings.layoutDensity}
          onChange={(value) =>
            onSettingsChange({
              layoutDensity: value as TraceLayoutControlSettings['layoutDensity'],
            })
          }
          options={[
            ['comfortable', 'Comfortable'],
            ['compact', 'Compact'],
            ['compact-spacious-processes', 'Compact · spaced processes'],
            ['ultra-compact', 'Compact · inline text'],
            ['flamegraph', 'Flamegraph'],
          ]}
        />
        <LayoutSelect
          label="Span compaction"
          value={settings.trackAggregationMode}
          onChange={(value) =>
            onSettingsChange({
              trackAggregationMode: value as TraceLayoutControlSettings['trackAggregationMode'],
            })
          }
          options={[
            ['separate-threads', 'Separate threads'],
            ['combine-threads', 'Combine threads'],
          ]}
        />
        <LayoutSelect
          label="Process overviews"
          value={settings.processOverviewAggregation}
          onChange={(value) =>
            onSettingsChange({
              processOverviewAggregation:
                value as TraceLayoutControlSettings['processOverviewAggregation'],
            })
          }
          options={[
            ['density', 'Density'],
            ['icicle', 'Icicle'],
          ]}
        />
      </LayoutGroup>

      <LayoutGroup title="Lanes">
        <label className="grid grid-cols-[minmax(8rem,1fr)_minmax(8rem,1fr)] items-center gap-2 text-xs text-muted-foreground">
          <span>Lane limit</span>
          <input
            aria-label="Lane limit"
            className="h-8 min-w-0 rounded-md border border-border bg-card px-2 text-xs text-foreground"
            max={250}
            min={0}
            step={1}
            title="Maximum visible lanes per thread. Use 0 to show every lane."
            type="number"
            value={laneLimit}
            onChange={(event) => {
              const nextLaneLimit = normalizeLaneLimit(Number(event.currentTarget.value));
              onSettingsChange({
                maxVisibleLanesPerThread: nextLaneLimit,
                maxVisibleLanesUnlimited: nextLaneLimit === 0,
              });
            }}
          />
        </label>
        <LayoutCheckbox
          checked={settings.showEmptyProcesses}
          description="Retain rows whose spans are hidden by filters."
          label="Show empty processes"
          onChange={(checked) => onSettingsChange({ showEmptyProcesses: checked })}
        />
      </LayoutGroup>

      <LayoutGroup title="Startup">
        <LayoutSelect
          label="Starting processes"
          value={settings.startingProcessesMode}
          onChange={(value) =>
            onSettingsChange({
              startingProcessesMode: value as TraceLayoutControlSettings['startingProcessesMode'],
            })
          }
          options={[
            ['all-expanded', 'All expanded'],
            ['group-collapsed', 'Groups collapsed'],
            ['all-collapsed', 'All collapsed'],
          ]}
        />
        <p className="text-xs text-muted-foreground">
          The startup preset applies when a new trace creates its process rows.
        </p>
      </LayoutGroup>
    </div>
  );
}

/** Props for one compact trace layout fieldset. */
type LayoutGroupProps = {
  /** Controls rendered inside the fieldset. */
  readonly children: ReactNode;
  /** Visible fieldset legend. */
  readonly title: string;
};

/** Renders one themed layout-control group. */
function LayoutGroup({ children, title }: LayoutGroupProps) {
  return (
    <fieldset className="grid min-w-0 content-start gap-3 rounded-md border border-border bg-background p-3">
      <legend className="px-1 text-xs font-medium text-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Props for one compact trace layout select row. */
type LayoutSelectProps = {
  /** Visible and accessible control label. */
  readonly label: string;
  /** Applies the selected option value. */
  readonly onChange: (value: string) => void;
  /** Ordered option values and labels. */
  readonly options: ReadonlyArray<readonly [value: string, label: string]>;
  /** Current option value. */
  readonly value: string;
};

/** Renders one label and select inside the compact layout panel. */
function LayoutSelect({ label, onChange, options, value }: LayoutSelectProps) {
  return (
    <label className="grid min-w-0 grid-cols-[minmax(8rem,1fr)_minmax(8rem,1fr)] items-center gap-2 text-xs text-muted-foreground">
      <span>{label}</span>
      <select
        aria-label={label}
        className="h-8 min-w-0 rounded-md border border-border bg-card px-2 text-xs text-foreground"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Props for one descriptive checkbox in the layout panel. */
type LayoutCheckboxProps = {
  /** Current checked state. */
  readonly checked: boolean;
  /** Supporting text shown below the label. */
  readonly description: string;
  /** Visible checkbox label. */
  readonly label: string;
  /** Applies the next checked state. */
  readonly onChange: (checked: boolean) => void;
};

/** Renders one checkbox with compact supporting text. */
function LayoutCheckbox({ checked, description, label, onChange }: LayoutCheckboxProps) {
  return (
    <label className="flex items-start gap-2 text-xs text-foreground">
      <input
        checked={checked}
        className="mt-0.5"
        type="checkbox"
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-muted-foreground">{description}</span>
      </span>
    </label>
  );
}

/** Bounds one generated-lane limit to the public settings contract. */
function normalizeLaneLimit(value: number): number {
  return Number.isFinite(value) ? Math.min(250, Math.max(0, Math.round(value))) : 0;
}
