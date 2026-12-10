import { buildTracePreparedTrackState } from '../../trace';

import type {
  SpanRef,
  TraceDeckColor,
  TracePreparedTrackState,
  TraceTrackArrangement,
  TraceTrackDescriptor,
} from '../../trace';
import type {
  TraceSpanCardCustomTab,
  TraceSpanCardTabId,
} from '../components/deck-trace-graph/cards/trace-span-card/trace-span-card-types';
import type { Layer } from '@deck.gl/core';
import type { ReactNode } from 'react';

/** Creates one typed extension registration around immutable caller-prepared data. */
export function createTraceViewerExtension<TPreparedData>(
  definition: TraceViewerExtensionDefinition<TPreparedData>,
): TraceViewerExtensionRegistration {
  const layerGroups = (definition.layerGroups ?? []).map((layerGroup) => ({
    id: layerGroup.id,
    trackId: layerGroup.trackId,
    placement: layerGroup.placement ?? 'overlay',
    buildLayers: (theme: TraceViewerExtensionTheme) =>
      layerGroup.buildLayers({
        preparedData: definition.preparedData,
        theme,
      }),
  }));
  const inspectorTabs = (definition.inspectorTabs ?? []).map((inspectorTab) => ({
    id: inspectorTab.id,
    label: inspectorTab.label,
    insertBeforeTabId: inspectorTab.insertBeforeTabId,
    minimumBodyHeightPx: inspectorTab.minimumBodyHeightPx,
    render: (spanRef: SpanRef, theme: TraceViewerExtensionTheme) =>
      inspectorTab.render({
        preparedData: definition.preparedData,
        spanRef,
        theme,
      }),
  }));

  return {
    id: definition.id,
    tracks: definition.tracks ?? [],
    layerGroups,
    inspectorTabs,
  };
}

/** Builds a validated, stable registry for one prepared-data and theme generation. */
export function createTraceViewerExtensionRegistry(
  params: CreateTraceViewerExtensionRegistryParams,
): TraceViewerExtensionRegistry {
  const extensionIds = new Set<string>();
  const trackIds = new Set<string>();
  const layerGroupIds = new Set<string>();
  const deckLayerIds = new Set<string>();
  const inspectorTabIds = new Set<string>();
  const tracks: TraceTrackDescriptor[] = [];
  const inspectorTabs: TraceViewerExtensionInspectorTabRegistration[] = [];

  for (const extension of params.extensions) {
    assertExtensionId(extension.id);
    assertUniqueId(extensionIds, extension.id, 'registration');
    const resourcePrefix = `${extension.id}:`;

    for (const track of extension.tracks) {
      assertNamespacedId(track.id, resourcePrefix, 'track');
      assertUniqueId(trackIds, track.id, 'track');
      if (track.parentId != null) {
        assertNamespacedId(track.parentId, resourcePrefix, 'track parent');
      }
      tracks.push(track);
    }

    for (const layerGroup of extension.layerGroups) {
      assertNamespacedId(layerGroup.id, resourcePrefix, 'layer group');
      assertUniqueId(layerGroupIds, layerGroup.id, 'layer group');
      if (layerGroup.trackId != null) {
        assertNamespacedId(layerGroup.trackId, resourcePrefix, 'layer group track');
      }
    }

    for (const inspectorTab of extension.inspectorTabs) {
      assertNamespacedId(inspectorTab.id, resourcePrefix, 'inspector tab');
      assertUniqueId(inspectorTabIds, inspectorTab.id, 'inspector tab');
      inspectorTabs.push(inspectorTab);
    }
  }

  const trackState = buildTracePreparedTrackState({
    tracks,
    arrangement: params.arrangement,
  });
  const visibleTrackIds = new Set(trackState.visibleTrackIds);
  const underlayLayers: Layer[] = [];
  const overlayLayers: Layer[] = [];

  for (const extension of params.extensions) {
    const resourcePrefix = `${extension.id}:`;
    for (const layerGroup of extension.layerGroups) {
      if (layerGroup.trackId != null && !trackIds.has(layerGroup.trackId)) {
        throw new Error(
          `Trace viewer extension layer group "${layerGroup.id}" references missing track "${layerGroup.trackId}".`,
        );
      }
      if (layerGroup.trackId != null && !visibleTrackIds.has(layerGroup.trackId)) {
        continue;
      }
      const layers = layerGroup.buildLayers(params.theme);
      for (const layer of layers) {
        assertNamespacedId(layer.id, resourcePrefix, 'deck layer');
        assertUniqueId(deckLayerIds, layer.id, 'deck layer');
        (layerGroup.placement === 'underlay' ? underlayLayers : overlayLayers).push(layer);
      }
    }
  }

  return {
    extensions: params.extensions,
    theme: params.theme,
    trackState,
    underlayLayers,
    overlayLayers,
    inspectorTabs,
  };
}

/** Resolves renderable custom inspector tabs for one selected span reference. */
export function resolveTraceViewerExtensionInspectorTabs(
  registry: TraceViewerExtensionRegistry,
  spanRef: SpanRef,
): readonly TraceSpanCardCustomTab[] {
  const tabs: TraceSpanCardCustomTab[] = [];
  for (const registration of registry.inspectorTabs) {
    const content = registration.render(spanRef, registry.theme);
    if (content == null) {
      continue;
    }
    tabs.push({
      id: registration.id,
      label: registration.label,
      insertBeforeTabId: registration.insertBeforeTabId,
      minimumBodyHeightPx: registration.minimumBodyHeightPx,
      content,
    });
  }
  return tabs;
}

/** Creates semantic extension colors for the active light or dark viewer theme. */
export function createTraceViewerExtensionTheme(
  params: CreateTraceViewerExtensionThemeParams,
): TraceViewerExtensionTheme {
  const defaultColors =
    params.mode === 'dark'
      ? DARK_TRACE_VIEWER_EXTENSION_COLORS
      : LIGHT_TRACE_VIEWER_EXTENSION_COLORS;
  return {
    mode: params.mode,
    fontFamily: params.fontFamily ?? 'system-ui, sans-serif',
    colors: {
      ...defaultColors,
      ...params.colors,
    },
  };
}

/** Semantic light/dark mode exposed to extension renderers. */
export type TraceViewerExtensionThemeMode = 'light' | 'dark';

/** Semantic RGBA tokens used by custom deck layers and inspector content. */
export type TraceViewerExtensionThemeColors = {
  /** Main foreground color for high-emphasis marks and text. */
  readonly foreground: TraceDeckColor;
  /** Lower-emphasis foreground color for supporting marks and text. */
  readonly mutedForeground: TraceDeckColor;
  /** Canvas-adjacent background color. */
  readonly background: TraceDeckColor;
  /** Elevated surface color used by cards or filled marks. */
  readonly surface: TraceDeckColor;
  /** Primary accent color for interactive or emphasized marks. */
  readonly accent: TraceDeckColor;
  /** Border and divider color. */
  readonly border: TraceDeckColor;
};

/** Resolved semantic theme passed to custom layer and inspector registrations. */
export type TraceViewerExtensionTheme = {
  /** Active light or dark viewer mode. */
  readonly mode: TraceViewerExtensionThemeMode;
  /** CSS font stack shared with traces.gl deck text layers. */
  readonly fontFamily: string;
  /** Semantic RGBA colors that follow the active viewer mode. */
  readonly colors: TraceViewerExtensionThemeColors;
};

/** Inputs for resolving the semantic extension theme. */
export type CreateTraceViewerExtensionThemeParams = {
  /** Active light or dark viewer mode. */
  readonly mode: TraceViewerExtensionThemeMode;
  /** Optional CSS font stack shared with custom deck text layers. */
  readonly fontFamily?: string;
  /** Optional semantic color overrides owned by the host application. */
  readonly colors?: Partial<TraceViewerExtensionThemeColors>;
};

/** Layer placement relative to the built-in foreground trace layers. */
export type TraceViewerExtensionLayerPlacement = 'underlay' | 'overlay';

/** Context passed to a custom layer builder for one immutable prepared-data generation. */
export type TraceViewerExtensionLayerBuildContext<TPreparedData> = {
  /** Immutable extension-owned data prepared before React or deck.gl rendering. */
  readonly preparedData: TPreparedData;
  /** Semantic theme resolved for the active traces.gl viewer. */
  readonly theme: TraceViewerExtensionTheme;
};

/** Typed custom deck layer definition bound to caller-prepared data. */
export type TraceViewerExtensionLayerDefinition<TPreparedData> = {
  /** Stable namespaced layer-group id in `<extension-id>:<local-id>` form. */
  readonly id: string;
  /** Optional namespaced custom-track id controlling this layer group's visibility. */
  readonly trackId?: string;
  /** Placement relative to built-in trace foreground layers. Defaults to `overlay`. */
  readonly placement?: TraceViewerExtensionLayerPlacement;
  /** Builds stable deck layer instances from prepared data and semantic theme tokens. */
  readonly buildLayers: (
    context: TraceViewerExtensionLayerBuildContext<TPreparedData>,
  ) => readonly Layer[];
};

/** Context passed when a custom inspector tab is resolved for the selected span. */
export type TraceViewerExtensionInspectorContext<TPreparedData> = {
  /** Immutable extension-owned data prepared before React rendering. */
  readonly preparedData: TPreparedData;
  /** Canonical selected span reference; no raw trace graph is exposed by this contract. */
  readonly spanRef: SpanRef;
  /** Semantic theme resolved for the active traces.gl viewer. */
  readonly theme: TraceViewerExtensionTheme;
};

/** Typed custom inspector-tab definition bound to caller-prepared data. */
export type TraceViewerExtensionInspectorTabDefinition<TPreparedData> = {
  /** Stable namespaced tab id in `<extension-id>:<local-id>` form. */
  readonly id: string;
  /** Visible label shown in the TraceSpanCard tab strip. */
  readonly label: string;
  /** Optional built-in or custom tab id before which this tab is inserted. */
  readonly insertBeforeTabId?: TraceSpanCardTabId;
  /** Optional minimum body height for extension-owned inspector content. */
  readonly minimumBodyHeightPx?: number;
  /** Renders content from prepared data, or returns null when unavailable for the selected span. */
  readonly render: (
    context: TraceViewerExtensionInspectorContext<TPreparedData>,
  ) => ReactNode | null;
};

/** Author-facing definition for one prepared custom track, layer, and inspector extension. */
export type TraceViewerExtensionDefinition<TPreparedData> = {
  /** Stable lowercase extension namespace used to isolate every contributed resource id. */
  readonly id: string;
  /** Immutable application-owned data prepared once per relevant trace-state generation. */
  readonly preparedData: TPreparedData;
  /** Optional metadata-only custom tracks exposed through the registry track state. */
  readonly tracks?: readonly TraceTrackDescriptor[];
  /** Optional custom deck layer groups projected only from prepared data and theme tokens. */
  readonly layerGroups?: readonly TraceViewerExtensionLayerDefinition<TPreparedData>[];
  /** Optional selected-span inspector tabs with bounded span-ref-only context. */
  readonly inspectorTabs?: readonly TraceViewerExtensionInspectorTabDefinition<TPreparedData>[];
};

/** Erased layer registration retained after binding one extension's prepared data. */
export type TraceViewerExtensionLayerRegistration = {
  /** Stable namespaced layer-group id. */
  readonly id: string;
  /** Optional namespaced custom-track id controlling layer visibility. */
  readonly trackId?: string;
  /** Placement relative to built-in foreground trace layers. */
  readonly placement: TraceViewerExtensionLayerPlacement;
  /** Builds deck layer instances for one resolved semantic theme. */
  readonly buildLayers: (theme: TraceViewerExtensionTheme) => readonly Layer[];
};

/** Erased inspector registration retained after binding one extension's prepared data. */
export type TraceViewerExtensionInspectorTabRegistration = {
  /** Stable namespaced inspector tab id. */
  readonly id: string;
  /** Visible label shown in the inspector tab strip. */
  readonly label: string;
  /** Optional built-in or custom tab id before which this tab is inserted. */
  readonly insertBeforeTabId?: TraceSpanCardTabId;
  /** Optional minimum body height for extension-owned inspector content. */
  readonly minimumBodyHeightPx?: number;
  /** Renders bound prepared content for one selected span reference. */
  readonly render: (spanRef: SpanRef, theme: TraceViewerExtensionTheme) => ReactNode | null;
};

/** Prepared-data registration accepted by a traces.gl extension registry. */
export type TraceViewerExtensionRegistration = {
  /** Stable lowercase namespace for all resources contributed by this extension. */
  readonly id: string;
  /** Metadata-only custom tracks contributed by the extension. */
  readonly tracks: readonly TraceTrackDescriptor[];
  /** Custom layer groups bound to the extension's immutable prepared data. */
  readonly layerGroups: readonly TraceViewerExtensionLayerRegistration[];
  /** Custom inspector tabs bound to the extension's immutable prepared data. */
  readonly inspectorTabs: readonly TraceViewerExtensionInspectorTabRegistration[];
};

/** Inputs for preparing one stable traces.gl extension registry generation. */
export type CreateTraceViewerExtensionRegistryParams = {
  /** Typed extension registrations to validate and combine. */
  readonly extensions: readonly TraceViewerExtensionRegistration[];
  /** Semantic viewer theme passed to custom layer and inspector renderers. */
  readonly theme: TraceViewerExtensionTheme;
  /** Optional host-owned custom-track visibility, order, and collapse arrangement. */
  readonly arrangement?: Partial<TraceTrackArrangement>;
};

/** Immutable render-ready registry consumed by DeckTraceGraph and host inspector chrome. */
export type TraceViewerExtensionRegistry = {
  /** Original typed extension registrations preserved by reference. */
  readonly extensions: readonly TraceViewerExtensionRegistration[];
  /** Semantic theme used for this registry generation. */
  readonly theme: TraceViewerExtensionTheme;
  /** Prepared custom-track metadata and reconciled host arrangement. */
  readonly trackState: TracePreparedTrackState;
  /** Visible extension layers rendered below built-in foreground trace layers. */
  readonly underlayLayers: readonly Layer[];
  /** Visible extension layers rendered above built-in foreground trace layers. */
  readonly overlayLayers: readonly Layer[];
  /** Bound inspector registrations resolved only when a host has a selected span. */
  readonly inspectorTabs: readonly TraceViewerExtensionInspectorTabRegistration[];
};

const LIGHT_TRACE_VIEWER_EXTENSION_COLORS: TraceViewerExtensionThemeColors = {
  foreground: [15, 23, 42, 255],
  mutedForeground: [71, 85, 105, 255],
  background: [248, 250, 252, 255],
  surface: [255, 255, 255, 255],
  accent: [37, 99, 235, 255],
  border: [203, 213, 225, 255],
};

const DARK_TRACE_VIEWER_EXTENSION_COLORS: TraceViewerExtensionThemeColors = {
  foreground: [241, 245, 249, 255],
  mutedForeground: [148, 163, 184, 255],
  background: [15, 23, 42, 255],
  surface: [30, 41, 59, 255],
  accent: [96, 165, 250, 255],
  border: [71, 85, 105, 255],
};

/** Validates the stable namespace shared by all resources in one extension. */
function assertExtensionId(extensionId: string): void {
  if (!/^[a-z][a-z0-9._-]*$/.test(extensionId)) {
    throw new Error(
      `Invalid trace viewer extension id "${extensionId}". Use lowercase letters, digits, dots, underscores, or hyphens.`,
    );
  }
}

/** Requires extension-owned resource ids to stay inside the extension namespace. */
function assertNamespacedId(resourceId: string, prefix: string, resourceLabel: string): void {
  if (!resourceId.startsWith(prefix) || resourceId.length === prefix.length) {
    throw new Error(
      `Trace viewer extension ${resourceLabel} id "${resourceId}" must start with "${prefix}".`,
    );
  }
}

/** Adds a globally unique id to a registry-owned set or reports the collision. */
function assertUniqueId(ids: Set<string>, id: string, resourceLabel: string): void {
  if (ids.has(id)) {
    throw new Error(`Duplicate trace viewer extension ${resourceLabel} id "${id}".`);
  }
  ids.add(id);
}
