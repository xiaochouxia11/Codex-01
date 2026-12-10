# SettingsManager

`SettingsManager` is the UI-agnostic helper for tracking settings state changes and emitting structured change descriptors.

It lives in:

- `src/community/panels/lib/settings/settings-manager.ts`

## Types

```ts
type SettingsChangeDescriptor = {
  type: 'setting';
  name: string;
  previousValue: unknown;
  nextValue: unknown;
  descriptor?: SettingDescriptor;
};

type SettingsManagerOnChange = (
  settings: SettingsState,
  changedSettings?: SettingsChangeDescriptor[],
) => void;
```

## Behavior

`SettingsManager` keeps three pieces of state:

- current settings object
- registered `onSettingsChange` callbacks
- a map of setting descriptors keyed by setting name

It provides methods to:

- `setCurrentSettings(...)`
- `setOnSettingsChange(...)`
- `setSettingDefinitions(...)`
- `emitSettingsChange(...)`
- `setSettingValue(...)`
- `setSettings(...)`

The important feature is that it computes per-setting change descriptors instead of treating every update as an opaque full-object replacement.

## Local storage

Call `setLocalStoragePersistence({ storageKey })` to let the manager overlay and write browser `localStorage` values for settings it knows about.

Only descriptors with `persist: 'local-storage'` are hydrated from or written to browser `localStorage`.

Use the persistence target this way:

- `persist: 'local-storage'`: local/browser-only application settings
- `persist: 'url'`: shareable/deep-link settings, not written to local storage
- `persist: 'none'`: session-only settings unless your app persists them separately

## Usage

```ts
const manager = new SettingsManager();
manager.setCurrentSettings(currentSettings);
manager.setSettingDefinitions(definitionsByName);
manager.setOnSettingsChange((next, changed) => {
  persist(next);
  console.log(changed);
});

manager.setSettingValue('render.opacity', 0.5);
```

## Relationship to settings panels

`StudioSettingsPanel` is a visual control surface. `SettingsManager` is the change-tracking and
callback helper and can also be used without a panel.
