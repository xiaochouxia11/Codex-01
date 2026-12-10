/** @jsxImportSource preact */

import { useEffect, useMemo, useState } from 'preact/hooks';

import {
  buildInitialCollapsedState,
  clamp,
  getSectionKey,
  mergeCollapsedState,
  normalizeOption,
  resolveSettingValue,
  setValueAtPath,
} from '../lib/settings/settings';
import { PanelMultiSelect, PanelSelect } from './preact/panel-select';

import type {
  SettingDescriptor,
  SettingScalarValue,
  SettingsSchema,
  SettingsSectionDescriptor,
  SettingsState,
  SettingValue,
} from '../lib/settings/settings';
import type { Panel, PanelTheme } from './panel-containers';
import type { JSX } from 'preact';

type SettingsPanelChangeHandler = (
  settings: SettingsState,
  changedSettings?: Array<{
    /** Updated setting path. */
    name: string;
    /** Previous value resolved from the settings snapshot. */
    previousValue: unknown;
    /** Next value written to the settings snapshot. */
    nextValue: unknown;
    /** Optional descriptor that supplied the updated control. */
    descriptor?: SettingDescriptor;
  }>,
) => void;

/** Settings panel configuration for sidebar/modal container composition. */
export type SettingsPanelProps = {
  /** Stable panel id used by parent containers. */
  id?: string;
  /** Fallback title used when the schema does not provide one. */
  label?: string;
  /** Descriptor schema rendered by the settings panel. */
  schema?: SettingsSchema;
  /** Current settings values shown and edited by the panel. */
  settings?: SettingsState;
  /** Called when a setting value changes. */
  onSettingsChange?: SettingsPanelChangeHandler;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
};

type SettingsControlProps = {
  /** Descriptor backing the setting control. */
  setting: SettingDescriptor;
  /** Current resolved setting value. */
  value: SettingValue;
  /** Called when the control emits a new value. */
  onValueChange: (nextValue: SettingValue) => void;
};

type StringSettingControlProps = {
  /** Stable input id used by labels and datalists. */
  inputId: string;
  /** Accessible setting label. */
  label: string;
  /** Current string value. */
  value: string;
  /** Called when the pending text value is committed. */
  onApply: (nextValue: string) => void;
};

type SettingsPanelContentProps = {
  /** Descriptor schema rendered by the reusable panel body. */
  schema: SettingsSchema;
  /** Current settings values shown and edited by the panel body. */
  settings: SettingsState;
  /** Called when a setting value changes. */
  onSettingsChange?: SettingsPanelChangeHandler;
};

type SettingsSectionBodyProps = {
  /** Inline style applied to the section control grid. */
  contentStyle: JSX.CSSProperties;
  /** Called when one setting path changes. */
  onValueChange: (path: string, nextValue: SettingValue) => void;
  /** Settings schema section rendered by this body. */
  section: SettingsSectionDescriptor;
  /** Current settings snapshot. */
  settings: SettingsState;
};

type SettingsSectionPanelContentProps = {
  /** Called when a section-local setting changes. */
  onSettingsChange?: SettingsPanelChangeHandler;
  /** Settings schema section rendered by this panel body. */
  section: SettingsSectionDescriptor;
  /** Current settings snapshot. */
  settings: SettingsState;
};

const SECTION_TOGGLE_STYLE: JSX.CSSProperties = {
  width: '100%',
  border: 0,
  margin: 0,
  padding: '8px 12px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '8px',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
  fontSize: '12px',
};

const SECTION_CONTENT_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '8px',
  padding: '8px 12px 12px 18px',
};

const SECTION_PANEL_CONTENT_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '8px',
  padding: '10px 12px 12px',
};

const SETTING_ROW_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(120px, 1fr) minmax(200px, 1.4fr)',
  alignItems: 'center',
  gap: '8px',
};

const SETTING_LABEL_STYLE: JSX.CSSProperties = {
  fontSize: '12px',
  fontWeight: 600,
  color: 'var(--button-text, currentColor)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

const SETTING_CONTROL_STYLE: JSX.CSSProperties = {
  minWidth: 0,
  display: 'flex',
  alignItems: 'center',
};

const INPUT_STYLE: JSX.CSSProperties = {
  width: '100%',
  border: 'var(--button-inner-stroke, 1px solid rgba(128, 128, 128, 0.35))',
  borderRadius: 'calc(var(--button-corner-radius, 8px) - 2px)',
  backgroundColor: 'var(--button-background, #fff)',
  backdropFilter: 'var(--button-backdrop-filter, unset)',
  color: 'var(--button-text, currentColor)',
  fontSize: '12px',
  padding: '4px 6px',
  boxSizing: 'border-box',
};

const STRING_CONTROL_STYLE: JSX.CSSProperties = {
  ...INPUT_STYLE,
  flex: 1,
};

const STRING_APPLY_BUTTON_STYLE: JSX.CSSProperties = {
  border: 'var(--button-inner-stroke, 1px solid rgba(128, 128, 128, 0.35))',
  borderRadius: 'calc(var(--button-corner-radius, 8px) - 2px)',
  backgroundColor: 'var(--button-background, #fff)',
  color: 'var(--button-text, currentColor)',
  fontSize: '11px',
  padding: '4px 8px',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

const RANGE_INPUT_STYLE: JSX.CSSProperties = {
  width: '100%',
  minWidth: '120px',
  margin: 0,
};

const NUMBER_INPUT_STYLE: JSX.CSSProperties = {
  ...INPUT_STYLE,
  width: '84px',
  flexShrink: 0,
  height: '28px',
  lineHeight: '16px',
  padding: '2px 6px',
};

const CHECKBOX_STYLE: JSX.CSSProperties = {
  width: '14px',
  height: '14px',
  margin: 0,
  accentColor: 'var(--button-icon-hover, currentColor)',
};

const DEFAULT_SETTINGS_PANEL_SCHEMA: SettingsSchema = { sections: [] };
const DEFAULT_SETTINGS_PANEL_STATE: SettingsState = {};

/**
 * Stops panel interactions from falling through into deck canvas gestures.
 */
function stopPropagation(event: Event): void {
  event.stopPropagation();
}

/**
 * Stops form-control interactions from reaching deck and sibling widget handlers.
 */
function stopPropagationForInput(event: Event): void {
  event.stopPropagation();
  if (
    typeof (event as { stopImmediatePropagation?: () => void }).stopImmediatePropagation ===
    'function'
  ) {
    (event as { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.();
  }
}

/**
 * Renders a string input with explicit apply behavior and lightweight recent-value memory.
 */
function StringSettingControl({ inputId, label, value, onApply }: StringSettingControlProps) {
  const [pendingValue, setPendingValue] = useState(value);
  const [recentValues, setRecentValues] = useState<string[]>(() => (value ? [value] : []));
  const isDirty = pendingValue !== value;

  useEffect(() => {
    setPendingValue(value);
  }, [value]);

  useEffect(() => {
    if (!value) {
      return;
    }
    setRecentValues((previous) =>
      previous.includes(value) ? previous : [value, ...previous].slice(0, 8),
    );
  }, [value]);

  const applyPendingText = () => {
    if (pendingValue === value) {
      return;
    }
    onApply(pendingValue);
    setRecentValues((previous) =>
      [pendingValue, ...previous.filter((entry) => entry !== pendingValue)].slice(0, 8),
    );
  };

  return (
    <div style={SETTING_CONTROL_STYLE}>
      <input
        id={inputId}
        type="text"
        value={pendingValue}
        list={`${inputId}-recent-values`}
        onInput={(event) => setPendingValue(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            applyPendingText();
          }
          stopPropagationForInput(event as unknown as Event);
        }}
        onKeyUp={(event) => stopPropagationForInput(event as unknown as Event)}
        onPointerDown={(event) => stopPropagationForInput(event as unknown as Event)}
        aria-label={label}
        style={STRING_CONTROL_STYLE}
      />
      {recentValues.length > 0 ? (
        <datalist id={`${inputId}-recent-values`}>
          {recentValues.map((recentValue) => (
            <option key={`${inputId}-${recentValue}`} value={recentValue} />
          ))}
        </datalist>
      ) : null}
      <button
        type="button"
        disabled={!isDirty}
        style={{
          ...STRING_APPLY_BUTTON_STYLE,
          opacity: isDirty ? 1 : 0.55,
          cursor: isDirty ? 'pointer' : 'default',
          marginLeft: '6px',
        }}
        onClick={applyPendingText}
        onPointerDown={(event) => stopPropagationForInput(event as unknown as Event)}
        onKeyDown={(event) => stopPropagationForInput(event as unknown as Event)}
        onKeyUp={(event) => stopPropagationForInput(event as unknown as Event)}
      >
        {isDirty ? '✓' : '✅'}
      </button>
    </div>
  );
}

/**
 * Renders one schema-backed settings control.
 */
function SettingsControl({ setting, value, onValueChange }: SettingsControlProps) {
  const label = setting.label ?? setting.name;
  const tooltip = setting.description?.trim();
  const inputId = `settings-panel-input-${setting.name.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  const handleNumberChange = (nextValue: number) => {
    if (!Number.isFinite(nextValue)) {
      return;
    }
    onValueChange(clamp(nextValue, setting.min, setting.max));
  };

  let control: JSX.Element;

  if (setting.type === 'boolean') {
    control = (
      <input
        id={inputId}
        type="checkbox"
        checked={Boolean(value)}
        onInput={(event) => onValueChange(event.currentTarget.checked)}
        onChange={(event) => onValueChange(event.currentTarget.checked)}
        aria-label={label}
        style={CHECKBOX_STYLE}
      />
    );
  } else if (setting.type === 'number') {
    const numericValue = Number(value);
    const showRange = Number.isFinite(setting.min) && Number.isFinite(setting.max);
    control = showRange ? (
      <div
        style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, width: '100%' }}
      >
        <input
          id={inputId}
          type="range"
          min={String(setting.min)}
          max={String(setting.max)}
          step={String(setting.step ?? 1)}
          value={String(numericValue)}
          onInput={(event) => handleNumberChange(Number(event.currentTarget.value))}
          onChange={(event) => handleNumberChange(Number(event.currentTarget.value))}
          aria-label={label}
          style={RANGE_INPUT_STYLE}
        />
        <input
          type="number"
          min={Number.isFinite(setting.min) ? String(setting.min) : undefined}
          max={Number.isFinite(setting.max) ? String(setting.max) : undefined}
          step={String(setting.step ?? 1)}
          value={String(numericValue)}
          onInput={(event) => handleNumberChange(Number(event.currentTarget.value))}
          onChange={(event) => handleNumberChange(Number(event.currentTarget.value))}
          aria-label={`${label} numeric value`}
          style={NUMBER_INPUT_STYLE}
        />
      </div>
    ) : (
      <input
        id={inputId}
        type="number"
        step={String(setting.step ?? 1)}
        value={String(numericValue)}
        onInput={(event) => handleNumberChange(Number(event.currentTarget.value))}
        onChange={(event) => handleNumberChange(Number(event.currentTarget.value))}
        aria-label={label}
        style={INPUT_STYLE}
      />
    );
  } else if (setting.type === 'select') {
    const normalizedOptions = (setting.options ?? []).map(normalizeOption);
    control = (
      <PanelSelect
        ariaLabel={label}
        value={value as SettingScalarValue}
        options={normalizedOptions}
        onChange={onValueChange}
      />
    );
  } else if (setting.type === 'multi-select') {
    const normalizedOptions = (setting.options ?? []).map((option) => {
      const normalized = normalizeOption(option);
      return {
        label: normalized.label,
        value: String(normalized.value),
        ...(normalized.description === undefined ? {} : { description: normalized.description }),
      };
    });
    control = (
      <PanelMultiSelect
        ariaLabel={label}
        value={Array.isArray(value) ? value : []}
        options={normalizedOptions}
        placeholder="All"
        onChange={onValueChange}
      />
    );
  } else {
    control = (
      <StringSettingControl
        inputId={inputId}
        label={label}
        value={String(value)}
        onApply={onValueChange}
      />
    );
  }

  return (
    <div data-setting-row-for={setting.name} style={SETTING_ROW_STYLE} title={tooltip}>
      <label htmlFor={inputId} style={SETTING_LABEL_STYLE}>
        {label}
      </label>
      <div style={SETTING_CONTROL_STYLE}>{control}</div>
    </div>
  );
}

/**
 * Renders the controls for one settings schema section without section heading chrome.
 */
function SettingsSectionBody({
  contentStyle,
  onValueChange,
  section,
  settings,
}: SettingsSectionBodyProps) {
  return (
    <div style={contentStyle}>
      {section.settings.map((setting) => (
        <SettingsControl
          key={setting.name}
          setting={setting}
          value={resolveSettingValue(setting, settings)}
          onValueChange={(nextValue) => onValueChange(setting.name, nextValue)}
        />
      ))}
    </div>
  );
}

/**
 * Renders one settings schema section as direct content for generic panel containers.
 */
function SettingsSectionPanelContent({
  onSettingsChange,
  section,
  settings,
}: SettingsSectionPanelContentProps) {
  const [localSettings, setLocalSettings] = useState<SettingsState>(settings);

  useEffect(() => {
    setLocalSettings(settings);
  }, [settings]);

  return (
    <div
      style={{ overflowY: 'auto', paddingBottom: '8px' }}
      onPointerMove={(event) => stopPropagation(event as unknown as Event)}
      onMouseMove={(event) => stopPropagation(event as unknown as Event)}
      onPointerDown={(event) => stopPropagation(event as unknown as Event)}
      onMouseDown={(event) => stopPropagation(event as unknown as Event)}
      onWheel={(event) => stopPropagation(event as unknown as Event)}
      onClick={(event) => stopPropagation(event as unknown as Event)}
    >
      <SettingsSectionBody
        contentStyle={SECTION_PANEL_CONTENT_STYLE}
        onValueChange={(path, nextValue) => {
          setLocalSettings((previous) => {
            const nextSettings = setValueAtPath(previous, path, nextValue);
            onSettingsChange?.(nextSettings);
            return nextSettings;
          });
        }}
        section={section}
        settings={localSettings}
      />
    </div>
  );
}

/**
 * Renders a reusable accordion-like settings body for modal and sidebar composition.
 */
function SettingsPanelContent({ schema, settings, onSettingsChange }: SettingsPanelContentProps) {
  const [localSettings, setLocalSettings] = useState<SettingsState>(settings);
  const [collapsedState, setCollapsedState] = useState<Record<string, boolean>>(() =>
    buildInitialCollapsedState(schema.sections),
  );

  useEffect(() => {
    setLocalSettings(settings);
  }, [settings]);

  useEffect(() => {
    setCollapsedState((previous) => mergeCollapsedState(previous, schema.sections));
  }, [schema.sections]);

  const sectionEntries = useMemo(
    () =>
      schema.sections.map((section, index) => ({
        key: getSectionKey(section, index),
        section,
      })),
    [schema.sections],
  );
  const renderInlineSingleSection =
    sectionEntries.length === 1 &&
    !sectionEntries[0].section.name &&
    !sectionEntries[0].section.description;

  return (
    <div
      style={{ overflowY: 'auto', paddingBottom: '8px' }}
      onPointerMove={(event) => stopPropagation(event as unknown as Event)}
      onMouseMove={(event) => stopPropagation(event as unknown as Event)}
      onPointerDown={(event) => stopPropagation(event as unknown as Event)}
      onMouseDown={(event) => stopPropagation(event as unknown as Event)}
      onWheel={(event) => stopPropagation(event as unknown as Event)}
      onClick={(event) => stopPropagation(event as unknown as Event)}
    >
      {renderInlineSingleSection ? (
        <SettingsSectionBody
          contentStyle={SECTION_CONTENT_STYLE}
          onValueChange={(path, nextValue) => {
            setLocalSettings((previous) => {
              const nextSettings = setValueAtPath(previous, path, nextValue);
              onSettingsChange?.(nextSettings);
              return nextSettings;
            });
          }}
          section={sectionEntries[0].section}
          settings={localSettings}
        />
      ) : (
        sectionEntries.map(({ key, section }) => {
          const isCollapsed = collapsedState[key] ?? false;
          return (
            <div
              key={key}
              style={{
                borderBottom: '1px solid var(--menu-item-hover, rgba(128, 128, 128, 0.22))',
              }}
            >
              <button
                type="button"
                style={SECTION_TOGGLE_STYLE}
                onClick={() =>
                  setCollapsedState((previous) => ({
                    ...previous,
                    [key]: !isCollapsed,
                  }))
                }
                aria-expanded={!isCollapsed}
              >
                <span style={{ display: 'grid', gap: '2px', textAlign: 'left' }}>
                  <span style={{ fontWeight: 700, fontSize: '12px' }}>{section.name}</span>
                  {section.description ? (
                    <span
                      style={{
                        fontSize: '11px',
                        color: 'var(--button-icon-idle, currentColor)',
                      }}
                    >
                      {section.description}
                    </span>
                  ) : null}
                </span>
                <span aria-hidden>{isCollapsed ? '▸' : '▾'}</span>
              </button>

              {!isCollapsed ? (
                <SettingsSectionBody
                  contentStyle={SECTION_CONTENT_STYLE}
                  onValueChange={(path, nextValue) => {
                    setLocalSettings((previous) => {
                      const nextSettings = setValueAtPath(previous, path, nextValue);
                      onSettingsChange?.(nextSettings);
                      return nextSettings;
                    });
                  }}
                  section={section}
                  settings={localSettings}
                />
              ) : null}
            </div>
          );
        })
      )}
    </div>
  );
}

/**
 * Reusable settings panel that can be mounted inside modal, sidebar, tab, and accordion containers.
 */
export class SettingsPanel implements Panel {
  /** Stable id used for this panel. */
  id: string;
  /** Visible heading text for this panel. */
  title: string;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
  /** Renderable settings panel content. */
  content: JSX.Element;

  /**
   * Creates one panel per top-level settings section for generic composition.
   */
  static createSectionPanels({
    label = 'Settings',
    schema = DEFAULT_SETTINGS_PANEL_SCHEMA,
    settings = DEFAULT_SETTINGS_PANEL_STATE,
    onSettingsChange,
    theme = 'inherit',
  }: Omit<SettingsPanelProps, 'id'>): Record<string, Panel> {
    return schema.sections.reduce<Record<string, Panel>>((panels, section, index) => {
      const panelId = getSectionKey(section, index);
      panels[panelId] = {
        id: panelId,
        title: section.name || label,
        theme,
        content: (
          <SettingsSectionPanelContent
            onSettingsChange={onSettingsChange}
            section={section}
            settings={settings}
          />
        ),
      };
      return panels;
    }, {});
  }

  /**
   * Creates a reusable settings panel.
   */
  constructor({
    id = 'settings-panel',
    label = 'Settings',
    schema = DEFAULT_SETTINGS_PANEL_SCHEMA,
    settings = DEFAULT_SETTINGS_PANEL_STATE,
    onSettingsChange,
    theme = 'inherit',
  }: SettingsPanelProps = {}) {
    this.id = id;
    this.title = schema.title ?? label;
    this.theme = theme;
    this.content = (
      <SettingsPanelContent
        schema={schema}
        settings={settings}
        onSettingsChange={onSettingsChange}
      />
    );
  }
}
