import {
  buildInitialCollapsedState as communityBuildInitialCollapsedState,
  filterSettingsSchemaByPersistence as communityFilterSettingsSchemaByPersistence,
  getDefaultValue as communityGetDefaultValue,
  getInitialCollapsedState as communityGetInitialCollapsedState,
  getSectionKey as communityGetSectionKey,
  getSettingPersistenceTarget as communityGetSettingPersistenceTarget,
  mergeCollapsedState as communityMergeCollapsedState,
  normalizeOption as communityNormalizeOption,
  partitionSettingsSchemaByPersistence as communityPartitionSettingsSchemaByPersistence,
  resolveSettingValue as communityResolveSettingValue,
} from '@deck.gl-community/panels';

import type {
  SettingDescriptor as CommunitySettingDescriptor,
  SettingOption,
  SettingPersistenceTarget,
  SettingScalarValue,
  SettingsSchema as CommunitySettingsSchema,
  SettingsSectionDescriptor as CommunitySettingsSectionDescriptor,
  SettingsState,
  SettingValue,
} from '@deck.gl-community/panels';

export {
  clamp,
  getValueAtPath,
  setValueAtPath,
  type SettingOption,
  type SettingPersistenceTarget,
  type SettingScalarValue,
  type SettingsState,
  type SettingType,
  type SettingValue,
} from '@deck.gl-community/panels';

/** A shared setting descriptor with optional local advanced-control presentation metadata. */
export type SettingDescriptor<
  Name extends string = string,
  Value extends SettingValue = SettingValue,
> = CommunitySettingDescriptor<Name, Value> & {
  /** Whether richer settings panels should hide this control behind an advanced disclosure. */
  advanced?: boolean;
};

/** A shared settings section retaining local descriptor presentation metadata. */
export type SettingsSectionDescriptor = Omit<CommunitySettingsSectionDescriptor, 'settings'> & {
  /** Ordered controls displayed in this settings section. */
  settings: SettingDescriptor[];
};

/** A shared settings schema retaining local descriptor presentation metadata. */
export type SettingsSchema = Omit<CommunitySettingsSchema, 'sections'> & {
  /** Ordered sections displayed by the settings panel. */
  sections: SettingsSectionDescriptor[];
};

/** Settings schemas partitioned by each supported persistence target. */
export type PartitionedSettingsSchema = Record<SettingPersistenceTarget, SettingsSchema>;

/** Builds initial section collapse state from schema defaults. */
export const buildInitialCollapsedState: (
  sections: SettingsSectionDescriptor[],
) => Record<string, boolean> = communityBuildInitialCollapsedState;

/** Returns a schema filtered to settings that match one persistence target. */
export const filterSettingsSchemaByPersistence: (
  schema: SettingsSchema,
  persist: SettingPersistenceTarget,
) => SettingsSchema = communityFilterSettingsSchemaByPersistence;

/** Returns a typed default value for a setting when explicit value is missing. */
export const getDefaultValue: (setting: SettingDescriptor) => SettingValue =
  communityGetDefaultValue;

/** Returns whether a section should start collapsed, defaulting to true. */
export const getInitialCollapsedState: (section: SettingsSectionDescriptor) => boolean =
  communityGetInitialCollapsedState;

/** Builds a stable key for a section, based on explicit id, name, or index. */
export const getSectionKey: (section: SettingsSectionDescriptor, index: number) => string =
  communityGetSectionKey;

/** Returns the canonical persistence target for a setting descriptor. */
export const getSettingPersistenceTarget: (
  setting: SettingDescriptor | undefined,
) => SettingPersistenceTarget = communityGetSettingPersistenceTarget;

/** Merges previous collapse state with current schema, preserving explicit section keys. */
export const mergeCollapsedState: (
  previous: Record<string, boolean>,
  sections: SettingsSectionDescriptor[],
) => Record<string, boolean> = communityMergeCollapsedState;

/** Partitions a schema while preserving local descriptor presentation metadata. */
export const partitionSettingsSchemaByPersistence: (
  schema: SettingsSchema,
) => PartitionedSettingsSchema = communityPartitionSettingsSchemaByPersistence;

/** Resolves the effective value for a setting from persisted settings and defaults. */
export const resolveSettingValue: (
  setting: SettingDescriptor,
  settings: SettingsState,
) => SettingValue = communityResolveSettingValue;

/** Normalizes an option while preserving the existing absent-description object shape. */
export function normalizeOption(option: SettingOption): {
  /** User-visible option label. */
  label: string;
  /** Persisted option value. */
  value: SettingScalarValue;
  /** Optional menu-only subtext shown beneath the option label. */
  description?: string;
} {
  const normalized = communityNormalizeOption(option);
  return normalized.description === undefined
    ? { label: normalized.label, value: normalized.value }
    : normalized;
}
