# Settings Types

This package exposes the canonical settings schema and value helpers from `settings.ts`. It is
UI-agnostic and plugs into schema-driven settings panels when an application needs controls.

- `SettingScalarValue`
- `SettingValue`
- `SettingType`
- `SettingOption`
- `SettingDescriptor`
- `SettingsSectionDescriptor`
- `SettingsSchema`
- `SettingsState`

## Core types

```ts
export type SettingScalarValue = boolean | number | string;
export type SettingValue = SettingScalarValue | readonly string[];
```

```ts
export type SettingType = 'boolean' | 'number' | 'string' | 'select' | 'multi-select';
```

```ts
export type SettingOption =
  | SettingScalarValue
  | {
      label: string;
      value: SettingScalarValue;
      description?: string;
    };
```

Structured select and multi-select options may provide `description` when the open menu needs
option-specific subtext without adding that copy to the closed control summary.

```ts
type SettingDescriptor = {
  /** Path in the settings object (dot-notation supported, e.g. "render.opacity"). */
  name: string;
  /** Optional label displayed in the settings list. Defaults to `name`. */
  label?: string;
  /** Optional visual group label used by richer settings panels. */
  group?: string;
  /** Hide behind an advanced disclosure in richer settings panels that support it. */
  advanced?: boolean;
  /** Persistence target used by local-storage and shareable-URL integrations. */
  persist?: 'local-storage' | 'url' | 'none';
  /** Optional tooltip text. */
  description?: string;
  /** Input control type. */
  type: SettingType;
  /** Optional numeric minimum for sliders / numeric validation. */
  min?: number;
  /** Optional numeric maximum for sliders / numeric validation. */
  max?: number;
  /** Optional numeric step. */
  step?: number;
  /** Optional trailing debounce, in milliseconds, for numeric range-slider input events. */
  sliderDebounceMs?: number;
  /** Allowed values for `select` and `multi-select` settings. */
  options?: SettingOption[];
  /** Explicit fallback value used when stored value is missing/invalid. */
  defaultValue?: SettingValue;
};
```

```ts
type SettingsSectionDescriptor = {
  /** Optional stable ID used for collapsed-state bookkeeping. */
  id?: string;
  /** Section heading shown in the panel. */
  name: string;
  /** Optional section sub-text. */
  description?: string;
  /** If true/false at init; defaults to `true` (collapsed). */
  initiallyCollapsed?: boolean;
  /** All settings rendered inside this section. */
  settings: SettingDescriptor[];
};
```

```ts
type SettingsSchema = {
  /** Optional panel title. */
  title?: string;
  /** Ordered sections displayed top to bottom. */
  sections: SettingsSectionDescriptor[];
};
```

## Example: populate settings schema and settings values

```ts
import { createStudioSettingsWidget } from 'traces.gl/widgets';

import type { SettingsSchema, SettingsState } from './settings';

const schema: SettingsSchema = {
  title: 'Visualization settings',
  sections: [
    {
      id: 'rendering',
      name: 'Rendering',
      description: 'Control the visual appearance of the timeline.',
      settings: [
        {
          name: 'render.showDependencies',
          label: 'Show dependencies',
          type: 'boolean',
          persist: 'url',
          defaultValue: true,
          description: 'Render dependency links between traces.',
        },
        {
          name: 'render.opacity',
          label: 'Opacity',
          type: 'number',
          persist: 'url',
          min: 0,
          max: 1,
          step: 0.1,
          defaultValue: 0.8,
          description: 'Overall path opacity.',
        },
        {
          name: 'render.labelMode',
          label: 'Label mode',
          type: 'select',
          persist: 'url',
          options: ['off', 'summary', 'full'],
          defaultValue: 'summary',
          description: 'How much label information to render.',
        },
        {
          name: 'query.filterText',
          label: 'Filter text',
          type: 'string',
          persist: 'local-storage',
          defaultValue: '',
          description: 'Substring match applied to visible traces.',
        },
        {
          name: 'render.visibleStreams',
          label: 'Visible streams',
          type: 'multi-select',
          persist: 'url',
          options: ['stream 1', 'stream 2'],
          defaultValue: [],
          description: 'Optional stream names to show. Empty means all streams.',
        },
      ],
    },
  ],
};

const settings: SettingsState = {
  render: {
    showDependencies: true,
    opacity: 0.8,
    labelMode: 'summary',
    visibleStreams: [],
  },
  query: {
    filterText: 'critical',
  },
};

const widget = createStudioSettingsWidget({
  id: 'settings',
  title: 'Settings',
  schema,
  settings,
  onSettingsChange: (nextSettings) => {
    // persist this object in your app state/store
    console.log(nextSettings);
  },
});
```

## Persistence-driven UIs

The settings schema is the source of truth for both controls and persistence behavior:

- **Application Settings** are descriptors with `persist: 'local-storage'`.
- **Visualization Settings** are descriptors with `persist: 'url'`.
- Session-only controls use `persist: 'none'`.

When an app wants separate panels, it should partition one schema instead of maintaining two copies:

```ts
import { partitionSettingsSchemaByPersistence } from './settings';

const partitioned = partitionSettingsSchemaByPersistence(schema);

const applicationSchema = partitioned['local-storage'];
const visualizationSchema = partitioned['url'];
```

This preserves section order, drops empty sections, and splits mixed sections into filtered copies automatically.

### Notes

- Dot-notation names like `query.filterText` map directly into nested objects.
- `defaultValue` is used as a fallback when a value is missing or invalid for a setting.
- `persist: 'local-storage'` means the setting is hydrated from browser storage and should stay local to this browser profile.
- `persist: 'url'` means the setting belongs in a shareable URL payload.
- `persist: 'none'` means the setting is session-only unless your app persists it some other way.
- `advanced: true` keeps the setting visible in expanded Studio Settings sections and hides it behind that section's compact-mode disclosure.
- One schema can mix persistence targets. Consumers can filter or partition the schema to render separate "Application Settings" and "Visualization Settings" panels without duplicating descriptor definitions.
