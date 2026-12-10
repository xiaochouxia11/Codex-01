import { describe, expect, it } from 'vitest';
import { DEFAULT_VIS_SETTINGS } from 'traces.gl/trace-layers/trace';

import {
  getVisSettingsSchema,
  getVisSettingsUpdatesFromPanelState,
} from './vis-settings-panel-definitions';

describe('generic visualization settings', () => {
  it('does not expose span inspector docking as an experimental setting', () => {
    const experimentalSettings = getVisSettingsSchema([], []).sections.find(
      (section) => section.id === 'experimental',
    )?.settings;

    expect(experimentalSettings?.map((setting) => setting.name)).not.toContain(
      'enableSpanInspectorSidebar',
    );
  });

  it('rejects application-specific process startup presets', () => {
    expect(
      getVisSettingsUpdatesFromPanelState(DEFAULT_VIS_SETTINGS, {
        startingProcessesMode: 'application-specific',
      }),
    ).toEqual({});
  });

  it('exposes optional vertical RPC arrows through the Dependencies settings section', () => {
    const dependencySection = getVisSettingsSchema([], []).sections.find(
      (section) => section.id === 'dependencies',
    );

    expect(DEFAULT_VIS_SETTINGS.renderRpcDependenciesVertically).toBe(false);
    expect(dependencySection?.settings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'renderRpcDependenciesVertically',
          type: 'boolean',
          label: 'Vertical RPC Arrows',
          persist: 'url',
          defaultValue: false,
        }),
      ]),
    );
    expect(
      getVisSettingsUpdatesFromPanelState(DEFAULT_VIS_SETTINGS, {
        renderRpcDependenciesVertically: true,
      }),
    ).toEqual({ renderRpcDependenciesVertically: true });
  });
});
