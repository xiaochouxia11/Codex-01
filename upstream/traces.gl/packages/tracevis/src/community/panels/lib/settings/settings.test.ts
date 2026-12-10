import {
  filterSettingsSchemaByPersistence as communityFilterSettingsSchemaByPersistence,
  getValueAtPath as communityGetValueAtPath,
  partitionSettingsSchemaByPersistence as communityPartitionSettingsSchemaByPersistence,
} from '@deck.gl-community/panels';
import { describe, expect, it } from 'vitest';

import {
  buildInitialCollapsedState,
  clamp,
  filterSettingsSchemaByPersistence,
  getDefaultValue,
  getSectionKey,
  getSettingPersistenceTarget,
  getValueAtPath,
  mergeCollapsedState,
  normalizeOption,
  partitionSettingsSchemaByPersistence,
  resolveSettingValue,
  setValueAtPath,
} from './settings';

import type { SettingsSchema } from './settings';

describe('settings helpers', () => {
  it('forwards shared algorithms without losing advanced schema metadata', () => {
    expect(getValueAtPath).toBe(communityGetValueAtPath);
    expect(filterSettingsSchemaByPersistence).toBe(communityFilterSettingsSchemaByPersistence);
    expect(partitionSettingsSchemaByPersistence).toBe(
      communityPartitionSettingsSchemaByPersistence,
    );

    const schema: SettingsSchema = {
      sections: [
        {
          name: 'Rendering',
          settings: [{ name: 'labels', type: 'boolean', persist: 'url', advanced: true }],
        },
      ],
    };
    const filtered = filterSettingsSchemaByPersistence(schema, 'url');
    const partitioned = partitionSettingsSchemaByPersistence(schema);
    expect(filtered.sections[0].settings[0]).toBe(schema.sections[0].settings[0]);
    expect(filtered.sections[0].settings[0].advanced).toBe(true);
    expect(partitioned.url.sections[0].settings[0].advanced).toBe(true);
    expect(getDefaultValue({ name: 'labels', type: 'boolean', advanced: true })).toBe(false);
  });

  it('reads values with dot paths and ignores spacing', () => {
    const settings = {
      render: { opacity: 0.5 },
      mode: 'all',
    };

    expect(getValueAtPath(settings, 'render.opacity')).toBe(0.5);
    expect(getValueAtPath(settings, ' render.opacity ')).toBe(0.5);
    expect(getValueAtPath(settings, 'render.opacity.invalid')).toBeUndefined();
    expect(getValueAtPath(settings, 'missing.path')).toBeUndefined();
  });

  it('writes values immutably and creates missing nested objects', () => {
    const settings = {
      render: { opacity: 0.5 },
    } as Record<string, unknown>;

    const updated = setValueAtPath(settings, 'render.opacity', 1);
    expect(updated).toEqual({ render: { opacity: 1 } });
    expect(settings.render).toEqual({ opacity: 0.5 });
    expect(updated.render).not.toBe(settings.render);

    const nested = setValueAtPath(settings, 'layout.gap', 12);
    expect(nested).toEqual({ render: { opacity: 0.5 }, layout: { gap: 12 } });

    const overwritten = setValueAtPath(
      { value: 'flat' } as Record<string, unknown>,
      'value.deep',
      'nested',
    );
    expect(overwritten).toEqual({ value: { deep: 'nested' } });
  });

  it('builds and merges section collapse state consistently', () => {
    const sections = [
      { id: 'first', name: 'First', initiallyCollapsed: false, settings: [] },
      { name: 'Second', settings: [] },
      { name: 'Third', initiallyCollapsed: true, settings: [] },
    ];

    const initial = buildInitialCollapsedState(sections);

    expect(initial).toEqual({
      first: false,
      Second: true,
      Third: true,
    });

    const merged = mergeCollapsedState(
      {
        first: true,
        missing: false,
      },
      sections,
    );

    expect(merged).toEqual({
      first: true,
      Second: true,
      Third: true,
    });
  });

  it('builds section keys from id, name, and index fallback', () => {
    expect(getSectionKey({ name: 'Alpha', settings: [] }, 0)).toBe('Alpha');
    expect(getSectionKey({ name: '', settings: [] }, 2)).toBe('section-2');
    expect(getSectionKey({ id: 'custom', name: 'Ignored', settings: [] }, 3)).toBe('custom');
  });

  it('normalizes primitive and object options', () => {
    expect(normalizeOption('all')).toEqual({ label: 'all', value: 'all' });
    expect(normalizeOption({ label: 'Critical', value: 'critical' })).toEqual({
      label: 'Critical',
      value: 'critical',
    });
    expect(
      normalizeOption({
        label: 'Critical',
        value: 'critical',
        description: 'Only show critical spans.',
      }),
    ).toEqual({
      label: 'Critical',
      value: 'critical',
      description: 'Only show critical spans.',
    });
  });

  it('omits absent option descriptions without mutating caller-owned options', () => {
    const option = Object.freeze({ label: 'Visible', value: 'visible', description: undefined });
    const normalized = normalizeOption(option);

    expect(normalized).toStrictEqual({ label: 'Visible', value: 'visible' });
    expect(Object.hasOwn(normalized, 'description')).toBe(false);
    expect(Object.hasOwn(option, 'description')).toBe(true);
    expect(normalizeOption('visible')).toStrictEqual({ label: 'visible', value: 'visible' });
  });

  it('clamps values when min and max are present', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(99, 0, 10)).toBe(10);
    expect(clamp(42)).toBe(42);
  });

  it('returns typed defaults for settings', () => {
    expect(getDefaultValue({ name: 'enabled', type: 'boolean' })).toBe(false);
    expect(getDefaultValue({ name: 'opacity', type: 'number', min: 0 })).toBe(0);
    expect(getDefaultValue({ name: 'color', type: 'string' })).toBe('');
    expect(
      getDefaultValue({
        name: 'mode',
        type: 'select',
        options: ['all', 'selected-only'],
      }),
    ).toBe('all');
    expect(
      getDefaultValue({
        name: 'mode',
        type: 'select',
      }),
    ).toBe('');
    expect(
      getDefaultValue({
        name: 'mode',
        type: 'select',
        defaultValue: 'selected-only',
        options: ['all'],
      }),
    ).toBe('selected-only');
    expect(getDefaultValue({ name: 'streams', type: 'multi-select' })).toEqual([]);
  });

  it('resolves setting values from state with fallback and coercion', () => {
    const settings = {
      enabled: true,
      opacity: '0.25',
      mode: 'other',
      modeFallback: 'all',
      raw: 12,
    };

    expect(resolveSettingValue({ name: 'enabled', type: 'boolean' }, settings)).toBe(true);

    expect(resolveSettingValue({ name: 'missingBoolean', type: 'boolean' }, settings)).toBe(false);

    expect(
      resolveSettingValue({ name: 'opacity', type: 'number', min: 0, max: 1, step: 0.1 }, settings),
    ).toBe(0.25);

    expect(
      resolveSettingValue(
        { name: 'opacity', type: 'number', min: 0, max: 0.5 },
        { ...settings, opacity: 1.25 },
      ),
    ).toBe(0.5);

    expect(
      resolveSettingValue(
        {
          name: 'mode',
          type: 'select',
          options: ['all', 'selected-only'],
        },
        settings,
      ),
    ).toBe('all');

    expect(
      resolveSettingValue(
        {
          name: 'modeFallback',
          type: 'select',
          options: ['all', 'selected-only'],
        },
        settings,
      ),
    ).toBe('all');

    expect(
      resolveSettingValue(
        { name: 'label', type: 'string', defaultValue: 'default' },
        { label: 12 },
      ),
    ).toBe('default');
    expect(
      resolveSettingValue(
        { name: 'streams', type: 'multi-select', options: ['worker', 'driver'] },
        { streams: ['worker', 'missing', '', 42] },
      ),
    ).toEqual(['worker', 'missing']);
    expect(
      resolveSettingValue({ name: 'streams', type: 'multi-select', defaultValue: ['worker'] }, {}),
    ).toEqual(['worker']);
  });

  it('normalizes descriptor persistence targets', () => {
    expect(getSettingPersistenceTarget({ name: 'interactionMode', type: 'select' })).toBe(
      'local-storage',
    );
    expect(
      getSettingPersistenceTarget({
        name: 'layoutDensity',
        type: 'select',
        persist: 'url',
      }),
    ).toBe('url');
    expect(
      getSettingPersistenceTarget({
        name: 'sessionOnly',
        type: 'boolean',
        persist: 'none',
      }),
    ).toBe('none');
  });

  it('filters and partitions schema sections by persistence target', () => {
    const schema: SettingsSchema = {
      title: 'Settings',
      sections: [
        {
          id: 'mixed',
          name: 'Mixed',
          settings: [
            { name: 'timezone', type: 'select', persist: 'local-storage', options: ['UTC'] },
            { name: 'layoutDensity', type: 'select', persist: 'url', options: ['compact'] },
          ],
        },
        {
          id: 'viz-only',
          name: 'Visualization',
          settings: [{ name: 'traceScale', type: 'number', persist: 'url' }],
        },
        {
          id: 'none-only',
          name: 'Session',
          settings: [{ name: 'debugOnly', type: 'boolean', persist: 'none' }],
        },
      ],
    };

    expect(filterSettingsSchemaByPersistence(schema, 'local-storage').sections).toEqual([
      {
        id: 'mixed',
        name: 'Mixed',
        settings: [
          { name: 'timezone', type: 'select', persist: 'local-storage', options: ['UTC'] },
        ],
      },
    ]);

    expect(partitionSettingsSchemaByPersistence(schema)).toEqual({
      'local-storage': {
        title: 'Settings',
        sections: [
          {
            id: 'mixed',
            name: 'Mixed',
            settings: [
              { name: 'timezone', type: 'select', persist: 'local-storage', options: ['UTC'] },
            ],
          },
        ],
      },
      url: {
        title: 'Settings',
        sections: [
          {
            id: 'mixed',
            name: 'Mixed',
            settings: [
              { name: 'layoutDensity', type: 'select', persist: 'url', options: ['compact'] },
            ],
          },
          {
            id: 'viz-only',
            name: 'Visualization',
            settings: [{ name: 'traceScale', type: 'number', persist: 'url' }],
          },
        ],
      },
      none: {
        title: 'Settings',
        sections: [
          {
            id: 'none-only',
            name: 'Session',
            settings: [{ name: 'debugOnly', type: 'boolean', persist: 'none' }],
          },
        ],
      },
    });
  });
});
