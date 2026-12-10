import {
  SettingsManager as CommunitySettingsManager,
  settingsManager as communitySettingsManager,
} from '@deck.gl-community/panels';

import type {
  SettingsChangeDescriptor as CommunitySettingsChangeDescriptor,
  SettingsManagerOnChange as CommunitySettingsManagerOnChange,
} from '@deck.gl-community/panels';
import type { SettingDescriptor } from './settings';

export type { SettingsManagerLocalStorageConfig } from '@deck.gl-community/panels';

/** A shared setting change retaining local descriptor presentation metadata. */
export type SettingsChangeDescriptor<
  Name extends string = string,
  Value = unknown,
> = CommunitySettingsChangeDescriptor<Name, Value> & {
  /** Descriptor registered for the setting when available. */
  descriptor?: SettingDescriptor<Name>;
};

/** Listener invoked after the shared manager applies one settings update. */
export type SettingsManagerOnChange<
  Change extends SettingsChangeDescriptor = SettingsChangeDescriptor,
> = CommunitySettingsManagerOnChange<Change>;

/** Shared settings manager instance type with local descriptor metadata in its default changes. */
export type SettingsManager<Change extends SettingsChangeDescriptor = SettingsChangeDescriptor> =
  CommunitySettingsManager<Change>;

/** Published manager constructor, retaining class identity and local default change typing. */
export const SettingsManager: {
  /** Creates an isolated registry with the caller's settings-change type. */
  new <
    Change extends SettingsChangeDescriptor = SettingsChangeDescriptor,
  >(): SettingsManager<Change>;
  /** Prototype shared with the published settings-manager class. */
  readonly prototype: SettingsManager;
} = CommunitySettingsManager;

/** Published singleton shared with all consumers of the community panels package. */
export const settingsManager: SettingsManager = communitySettingsManager;
