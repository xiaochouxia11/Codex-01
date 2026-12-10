import {
  SettingsManager as CommunitySettingsManager,
  settingsManager as communitySettingsManager,
} from '@deck.gl-community/panels';
import { describe, expect, it, vi } from 'vitest';

import {
  SettingsManager as PublicSettingsManager,
  settingsManager as publicSettingsManager,
} from '../../index';
import { SettingsManager, settingsManager } from './settings-manager';

import type { SettingDescriptor } from './settings';

describe('SettingsManager', () => {
  it('shares the released class and singleton across public and compatibility imports', () => {
    expect(SettingsManager).toBe(CommunitySettingsManager);
    expect(SettingsManager.prototype).toBe(CommunitySettingsManager.prototype);
    expect(PublicSettingsManager).toBe(CommunitySettingsManager);
    expect(settingsManager).toBe(communitySettingsManager);
    expect(publicSettingsManager).toBe(communitySettingsManager);
    expect(new SettingsManager()).toBeInstanceOf(CommunitySettingsManager);
  });

  it('preserves advanced descriptor metadata in inferred change callbacks', () => {
    const manager = new SettingsManager();
    const descriptor: SettingDescriptor = {
      name: 'render.labels',
      type: 'boolean',
      advanced: true,
    };
    const advancedChanges: Array<boolean | undefined> = [];
    manager.setCurrentSettings({ render: { labels: false } });
    manager.setSettingDefinitions(new Map([[descriptor.name, descriptor]]));
    manager.setOnSettingsChange((_settings, changes) => {
      advancedChanges.push(changes?.[0].descriptor?.advanced);
    });

    manager.setSettingValue(descriptor.name, true);

    expect(advancedChanges).toEqual([true]);
  });

  it('overlays stored local storage settings unless a descriptor opts out', () => {
    const manager = new SettingsManager();
    const storage = makeMemoryStorage({
      'trace-settings': JSON.stringify({
        interactionMode: 'drag-to-pan',
        layoutDensity: 'compact',
      }),
    });
    const interactionDescriptor: SettingDescriptor = {
      name: 'interactionMode',
      type: 'select',
      options: ['drag-to-zoom', 'drag-to-pan'],
    };
    const layoutDescriptor: SettingDescriptor = {
      name: 'layoutDensity',
      type: 'select',
      persist: 'url',
      options: ['comfortable', 'compact'],
    };

    manager.setLocalStoragePersistence({
      storageKey: 'trace-settings',
      getStorage: () => storage,
    });

    expect(
      manager.getSettingsWithLocalStorage(
        { interactionMode: 'drag-to-zoom', layoutDensity: 'comfortable' },
        new Map([
          ['interactionMode', interactionDescriptor],
          ['layoutDensity', layoutDescriptor],
        ]),
      ),
    ).toEqual({
      interactionMode: 'drag-to-pan',
      layoutDensity: 'comfortable',
    });
  });

  it('normalizes invalid stored select values using descriptor options', () => {
    const manager = new SettingsManager();
    const storage = makeMemoryStorage({
      'trace-settings': JSON.stringify({
        interactionMode: 'removed-mode',
      }),
    });
    const interactionDescriptor: SettingDescriptor = {
      name: 'interactionMode',
      type: 'select',
      options: ['drag-to-zoom', 'drag-to-pan'],
    };

    manager.setLocalStoragePersistence({
      storageKey: 'trace-settings',
      getStorage: () => storage,
    });

    expect(
      manager.getSettingsWithLocalStorage(
        { interactionMode: 'drag-to-zoom' },
        new Map([['interactionMode', interactionDescriptor]]),
      ),
    ).toEqual({
      interactionMode: 'drag-to-zoom',
    });
  });

  it('persists settings to local storage by default', () => {
    const manager = new SettingsManager();
    const storage = makeMemoryStorage();
    const interactionDescriptor: SettingDescriptor = {
      name: 'interactionMode',
      type: 'select',
      options: ['drag-to-zoom', 'drag-to-pan'],
    };
    const layoutDescriptor: SettingDescriptor = {
      name: 'layoutDensity',
      type: 'select',
      options: ['comfortable', 'compact'],
    };

    manager.setLocalStoragePersistence({
      storageKey: 'trace-settings',
      getStorage: () => storage,
    });
    manager.setCurrentSettings({
      interactionMode: 'drag-to-zoom',
      layoutDensity: 'comfortable',
    });
    manager.setSettingDefinitions(
      new Map([
        ['interactionMode', interactionDescriptor],
        ['layoutDensity', layoutDescriptor],
      ]),
    );

    manager.setSettings({
      interactionMode: 'drag-to-pan',
      layoutDensity: 'compact',
    });

    expect(storage.getItem('trace-settings')).toBe(
      '{"interactionMode":"drag-to-pan","layoutDensity":"compact"}',
    );
  });

  it('overlays and persists multi-select string array settings', () => {
    const manager = new SettingsManager();
    const storage = makeMemoryStorage({
      'trace-settings': JSON.stringify({
        selectedThreadNames: ['worker-1', 'missing-worker'],
      }),
    });
    const descriptor: SettingDescriptor = {
      name: 'selectedThreadNames',
      type: 'multi-select',
      options: ['worker-1', 'worker-2'],
    };

    manager.setLocalStoragePersistence({
      storageKey: 'trace-settings',
      getStorage: () => storage,
    });

    expect(
      manager.getSettingsWithLocalStorage(
        { selectedThreadNames: [] },
        new Map([['selectedThreadNames', descriptor]]),
      ),
    ).toEqual({
      selectedThreadNames: ['worker-1', 'missing-worker'],
    });

    manager.setCurrentSettings({ selectedThreadNames: ['worker-1'] });
    manager.setSettingDefinitions(new Map([['selectedThreadNames', descriptor]]));
    manager.setSettings({ selectedThreadNames: ['worker-2'] });

    expect(storage.getItem('trace-settings')).toBe('{"selectedThreadNames":["worker-2"]}');
  });

  it('skips emitting and persisting equal multi-select string arrays', () => {
    const manager = new SettingsManager();
    const storage = makeMemoryStorage({
      'trace-settings': JSON.stringify({
        selectedThreadNames: ['worker-1', 'worker-2'],
      }),
    });
    const descriptor: SettingDescriptor = {
      name: 'selectedThreadNames',
      type: 'multi-select',
      options: ['worker-1', 'worker-2'],
    };
    const onChange = vi.fn();

    manager.setLocalStoragePersistence({
      storageKey: 'trace-settings',
      getStorage: () => storage,
    });
    manager.setSettingDefinitions(new Map([['selectedThreadNames', descriptor]]));
    manager.setCurrentSettings({ selectedThreadNames: ['worker-1', 'worker-2'] });
    manager.setOnSettingsChange(onChange);

    manager.setSettingValue('selectedThreadNames', ['worker-1', 'worker-2']);
    manager.setSettings({ selectedThreadNames: ['worker-1', 'worker-2'] });

    expect(onChange).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();

    manager.setSettingValue('selectedThreadNames', ['worker-2', 'worker-1']);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledWith(
      'trace-settings',
      '{"selectedThreadNames":["worker-2","worker-1"]}',
    );
  });

  it('does not persist settings that explicitly opt out of local storage', () => {
    const manager = new SettingsManager();
    const storage = makeMemoryStorage();
    const interactionDescriptor: SettingDescriptor = {
      name: 'interactionMode',
      type: 'select',
      options: ['drag-to-zoom', 'drag-to-pan'],
    };
    const layoutDescriptor: SettingDescriptor = {
      name: 'layoutDensity',
      type: 'select',
      persist: 'url',
      options: ['comfortable', 'compact'],
    };

    manager.setLocalStoragePersistence({
      storageKey: 'trace-settings',
      getStorage: () => storage,
    });
    manager.setCurrentSettings({
      interactionMode: 'drag-to-zoom',
      layoutDensity: 'comfortable',
    });
    manager.setSettingDefinitions(
      new Map([
        ['interactionMode', interactionDescriptor],
        ['layoutDensity', layoutDescriptor],
      ]),
    );

    manager.setSettings({
      interactionMode: 'drag-to-pan',
      layoutDensity: 'compact',
    });

    expect(storage.getItem('trace-settings')).toBe('{"interactionMode":"drag-to-pan"}');
  });

  it('keeps persisted settings when partial widget updates omit them', () => {
    const manager = new SettingsManager();
    const storage = makeMemoryStorage({
      'trace-settings': JSON.stringify({ interactionMode: 'drag-to-pan' }),
    });
    const interactionDescriptor: SettingDescriptor = {
      name: 'interactionMode',
      type: 'select',
      options: ['drag-to-zoom', 'drag-to-pan'],
    };
    const overviewDescriptor: SettingDescriptor = {
      name: 'showOverview',
      type: 'boolean',
    };

    manager.setLocalStoragePersistence({
      storageKey: 'trace-settings',
      getStorage: () => storage,
    });
    manager.setCurrentSettings({
      interactionMode: 'drag-to-pan',
      showOverview: false,
    });
    manager.setSettingDefinitions(
      new Map([
        ['interactionMode', interactionDescriptor],
        ['showOverview', overviewDescriptor],
      ]),
    );

    manager.setSettings({ showOverview: true });

    expect(storage.getItem('trace-settings')).toBe(
      '{"interactionMode":"drag-to-pan","showOverview":true}',
    );
  });

  it('emits changes when a setting value changes', () => {
    const manager = new SettingsManager();
    const descriptor: SettingDescriptor = {
      name: 'traceColorSchemeId',
      type: 'select',
      label: 'Color scheme',
      options: ['a', 'b'],
    };

    manager.setCurrentSettings({ traceColorSchemeId: 'a' });
    manager.setSettingDefinitions(new Map([['traceColorSchemeId', descriptor]]));

    const onChange = vi.fn();
    manager.setOnSettingsChange(onChange);

    manager.setSettingValue('traceColorSchemeId', 'b');

    expect(onChange).toHaveBeenCalledTimes(1);
    const [nextSettings, changedSettings] = onChange.mock.calls[0];
    expect(nextSettings).toMatchObject({ traceColorSchemeId: 'b' });
    expect(changedSettings?.[0]).toMatchObject({
      type: 'setting',
      name: 'traceColorSchemeId',
      previousValue: 'a',
      nextValue: 'b',
      descriptor,
    });
  });

  it('emits resolved descriptor values when a settings snapshot contains stale values', () => {
    const manager = new SettingsManager();
    const descriptor: SettingDescriptor = {
      name: 'traceColorSchemeId',
      type: 'select',
      label: 'Color scheme',
      options: ['a', 'b'],
    };

    manager.setCurrentSettings({ traceColorSchemeId: 'a' });
    manager.setSettingDefinitions(new Map([['traceColorSchemeId', descriptor]]));

    const onChange = vi.fn();
    manager.setOnSettingsChange(onChange);

    manager.setSettings({ traceColorSchemeId: 'removed' });

    expect(onChange).not.toHaveBeenCalled();

    manager.setSettings({ traceColorSchemeId: 'b' });

    expect(onChange).toHaveBeenCalledTimes(1);
    const [nextSettings, changedSettings] = onChange.mock.calls[0];
    expect(nextSettings).toMatchObject({ traceColorSchemeId: 'b' });
    expect(changedSettings?.[0]).toMatchObject({
      type: 'setting',
      name: 'traceColorSchemeId',
      previousValue: 'a',
      nextValue: 'b',
      descriptor,
    });
  });

  it('skips emitting when no values change', () => {
    const manager = new SettingsManager();
    const descriptor: SettingDescriptor = {
      name: 'layoutDensity',
      type: 'select',
      options: ['compact', 'comfortable'],
    };

    manager.setCurrentSettings({ layoutDensity: 'compact' });
    manager.setSettingDefinitions(new Map([['layoutDensity', descriptor]]));

    const onChange = vi.fn();
    manager.setOnSettingsChange(onChange);

    manager.setSettingValue('layoutDensity', 'compact');

    expect(onChange).not.toHaveBeenCalled();
  });

  it('computes change descriptors on setSettings', () => {
    const manager = new SettingsManager();
    const descriptor: SettingDescriptor = {
      name: 'showOverview',
      type: 'boolean',
    };

    manager.setCurrentSettings({ showOverview: false });
    manager.setSettingDefinitions(new Map([['showOverview', descriptor]]));

    const onChange = vi.fn();
    manager.setOnSettingsChange(onChange);

    manager.setSettings({ showOverview: true });

    expect(onChange).toHaveBeenCalledTimes(1);
    const [, changedSettings] = onChange.mock.calls[0];
    expect(changedSettings?.[0]).toMatchObject({
      type: 'setting',
      name: 'showOverview',
      previousValue: false,
      nextValue: true,
      descriptor,
    });
  });

  it('notifies every registered change listener', () => {
    const manager = new SettingsManager();
    const descriptor: SettingDescriptor = {
      name: 'traceColorSchemeId',
      type: 'select',
      options: ['a', 'b'],
    };
    const firstListener = vi.fn();
    const secondListener = vi.fn();

    manager.setCurrentSettings({ traceColorSchemeId: 'a' });
    manager.setSettingDefinitions(new Map([['traceColorSchemeId', descriptor]]));
    manager.setOnSettingsChange(firstListener);
    manager.setOnSettingsChange(secondListener);

    manager.setSettingValue('traceColorSchemeId', 'b');

    expect(firstListener).toHaveBeenCalledTimes(1);
    expect(secondListener).toHaveBeenCalledTimes(1);
  });
});

function makeMemoryStorage(initialValues: Record<string, string> = {}) {
  const values = new Map(Object.entries(initialValues));
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
  } satisfies Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}
