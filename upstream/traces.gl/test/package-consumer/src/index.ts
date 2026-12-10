import * as automation from 'traces.gl/automation';
import * as arrowUtils from 'traces.gl/arrow-utils';
import * as infovisLayers from 'traces.gl/infovis-layers';
import * as panels from 'traces.gl/panels';
import * as traceLayers from 'traces.gl/trace-layers';
import * as layers from 'traces.gl/trace-layers/layers';
import * as loaders from 'traces.gl/trace-layers/loaders';
import * as react from 'traces.gl/trace-layers/react';
import * as trace from 'traces.gl/trace-layers/trace';
import * as webmcp from 'traces.gl/webmcp';
import * as widgets from 'traces.gl/widgets';
import 'traces.gl/styles.css';

import type { TracevisAutomationSnapshot } from 'traces.gl/automation';
import type { Utf8StringView } from 'traces.gl/arrow-utils';
import type {
  Bounds,
  CompiledDeckViews,
  FastTextCharacter,
  FastTextCharacterMapping,
  FastTextFontAtlas,
  FastTextFontAtlasManager,
  FastTextFontSettings,
  LayerBoundsFilterDecision,
  LayerBoundsFilterOptions,
  LayerFilter,
  ViewLayoutBaseProps,
  ViewLayoutChild,
  ViewLayoutColumnProps,
  ViewLayoutInsets,
  ViewLayoutItemProps,
  ViewLayoutLength,
  ViewLayoutOverlayProps,
  ViewLayoutRect,
  ViewLayoutRowProps,
  ViewLayoutSpacerProps,
  ViewLayoutViewProps,
  ViewportBounds,
} from 'traces.gl/infovis-layers';
import type {
  CommandDefinition,
  CommandDescriptor,
  KeyboardShortcut,
  PanelThemeMode,
  SettingDescriptor,
  SettingsChangeDescriptor,
  SettingsManagerOnChange,
  SettingsSchema,
  SettingsState,
} from 'traces.gl/panels';
import type { TraceProcessId } from 'traces.gl/trace-layers';
import type { TraceNavigationBoundsOptions } from 'traces.gl/trace-layers/layers';
import type { TraceTileTimeRange } from 'traces.gl/trace-layers/loaders';
import type { DeckTraceGraphProps } from 'traces.gl/trace-layers/react';
import type { TraceGraph } from 'traces.gl/trace-layers/trace';
import type { TracevisWebMcpSnapshot } from 'traces.gl/webmcp';
import type {
  CommandResetViewWidgetProps,
  CommandToggleWidgetProps,
  TimeMeasureRange,
} from 'traces.gl/widgets';

/**
 * Keeps every public JavaScript entry point reachable in the production bundle.
 */
export const publicModules = {
  automation,
  arrowUtils,
  infovisLayers,
  panels,
  traceLayers,
  layers,
  loaders,
  react,
  trace,
  webmcp,
  widgets,
};

/**
 * Forces representative public declarations through a real external TypeScript consumer.
 */
export type PublicTypeSmoke = {
  automation: TracevisAutomationSnapshot;
  arrowUtils: Utf8StringView;
  infovisLayers: Bounds;
  panels: PanelThemeMode;
  traceLayers: TraceProcessId;
  layers: TraceNavigationBoundsOptions;
  loaders: TraceTileTimeRange;
  react: DeckTraceGraphProps;
  trace: TraceGraph;
  webmcp: TracevisWebMcpSnapshot;
  widgets: TimeMeasureRange;
};

/** Exercises the existing layout types, constructor, and compiler through the package boundary. */
export function compilePublicInfovisLayout(
  view: ViewLayoutViewProps['view'],
  previous?: CompiledDeckViews,
): CompiledDeckViews {
  const width: ViewLayoutLength = '100%';
  const inset: ViewLayoutInsets = { top: 2, right: 4, bottom: 2, left: 4 };
  const base: ViewLayoutBaseProps = { width, inset };
  const viewProps: ViewLayoutViewProps = { ...base, type: 'view', view };
  const child: ViewLayoutChild = new infovisLayers.ViewLayoutItem(viewProps);
  const spacer: ViewLayoutSpacerProps = { type: 'spacer', height: 24 };
  const row: ViewLayoutRowProps = {
    type: 'row',
    children: [child, null, false, undefined] as const,
  };
  const column: ViewLayoutColumnProps = {
    type: 'column',
    children: [new infovisLayers.ViewLayoutItem(spacer), new infovisLayers.ViewLayoutItem(row)],
  };
  const overlay: ViewLayoutOverlayProps = {
    type: 'overlay',
    children: [new infovisLayers.ViewLayoutItem(column)],
  };
  const props: ViewLayoutItemProps = overlay;
  const layout = new infovisLayers.ViewLayoutItem(props);
  const compiled = infovisLayers.buildViewsFromViewLayout({
    layout,
    width: 640,
    height: 360,
    previous,
  });
  const views: ViewLayoutViewProps['view'][] = compiled.views;
  const rectsById: Record<string, ViewLayoutRect> = compiled.rectsById;
  return { views, rectsById };
}

/** Keeps tuple bounds, both zoom modes, nullable geometry, and viewport helpers compatible. */
export function exercisePublicInfovisBounds(): Bounds | null {
  const bounds: Bounds = [
    [0, 0],
    [100, 50],
  ];
  const single = infovisLayers.fitBoundsOrthographic(640, 360, bounds, 'single');
  const perAxis = infovisLayers.fitBoundsOrthographic(640, 360, bounds, 'per-axis');
  const restored: Bounds = infovisLayers.getBoundsOrthographic(
    640,
    360,
    [perAxis.zoomX, perAxis.zoomY],
    perAxis.target,
  );
  const singleBounds: Bounds = infovisLayers.getBoundsOrthographic(
    640,
    360,
    single.zoomX,
    single.target,
  );
  const viewport: ViewportBounds = infovisLayers.getViewportBoundsForViewState(
    { target: perAxis.target, zoom: [perAxis.zoomX, perAxis.zoomY] },
    { width: 640, height: 360 },
  );
  if (
    !infovisLayers.boundsAreEqual(bounds, restored, {
      epsilon: infovisLayers.DEFAULT_BOUNDS_EPSILON,
    }) ||
    infovisLayers.isBoundsCompletelyOutside(singleBounds, viewport) ||
    infovisLayers.getPaddedBlockBounds(null) !== null ||
    infovisLayers.getPaddedBlockBounds(undefined) !== null
  ) {
    throw new Error('The public infovis bounds contract changed.');
  }
  return infovisLayers.getPaddedBlockBounds(new Float32Array([0, 0, 100, 50]), {
    paddingFraction: 0.1,
    minimumPadding: 1,
  });
}

/** Accepts existing declarative filters and reports the public discriminated decision union. */
export function createPublicInfovisFilter(
  onDecision: (decision: LayerBoundsFilterDecision) => void,
): LayerFilter {
  const options: LayerBoundsFilterOptions = { onDecision };
  const declaredFilter = infovisLayers.makeLayerFilter({
    main: { include: ['^trace-'] },
    overview: { exclude: ['^tooltip-'] },
  });
  return infovisLayers.combineLayerFilters([
    null,
    undefined,
    declaredFilter,
    infovisLayers.createViewportBoundsFilter(options),
  ]);
}

/** Exercises glyph metrics and mapping generation without requiring a canvas or document. */
export function buildPublicInfovisGlyphMapping(): FastTextCharacterMapping {
  const glyph: FastTextCharacter = {
    x: 0,
    y: 0,
    width: 8,
    height: 12,
    anchorX: 4,
    anchorY: 9,
    advance: 8,
  };
  const result = infovisLayers.buildFastTextCharacterMapping({
    characterSet: new Set(['A', '😀']),
    measureText: () => ({
      advance: glyph.advance,
      width: glyph.width,
      ascent: glyph.anchorY,
      descent: glyph.height - glyph.anchorY,
    }),
    buffer: 2,
    maxCanvasWidth: 64,
  });
  const measuredGlyph: FastTextCharacter | undefined = result.mapping.A;
  if (measuredGlyph?.advance !== glyph.advance || result.canvasHeight <= 0) {
    throw new Error('The public infovis character mapping contract changed.');
  }
  return result.mapping;
}

/** References the browser-only factory without creating a canvas during module initialization. */
export const createPublicInfovisFontAtlas: (settings?: FastTextFontSettings) => FastTextFontAtlas =
  infovisLayers.createFastTextFontAtlas;

/** Retains all existing optional font settings and the required resolved-defaults contract. */
export const publicInfovisFontDefaults: Required<FastTextFontSettings> =
  infovisLayers.DEFAULT_FAST_TEXT_FONT_SETTINGS;

/** Verifies that constructing the public manager does not eagerly rasterize a font atlas. */
export function createPublicInfovisFontManager(): FastTextFontAtlasManager {
  const manager = new infovisLayers.FastTextFontAtlasManager();
  const atlas: Readonly<FastTextFontAtlas> | undefined = manager.atlas;
  const mapping: FastTextCharacterMapping | undefined = manager.mapping;
  if (atlas !== undefined || mapping !== undefined) {
    throw new Error('The public infovis font manager created an atlas before setProps.');
  }
  return manager;
}

/** Keeps the shared manager instances reachable through the public panel entry point. */
export const publicPanelSingletons = {
  /** Shared command registry used by local widgets and keyboard shortcuts. */
  commandManager: panels.commandManager,
  /** Shared settings registry used by local settings panels. */
  settingsManager: panels.settingsManager,
};

/** Exercises isolated command and settings managers without mutating the shared registries. */
export function exercisePublicPanelManagers(): SettingsState {
  const commands = new panels.CommandManager();
  const settings = new panels.SettingsManager();
  const setting: SettingDescriptor<'viewer.labels', boolean> = {
    name: 'viewer.labels',
    type: 'boolean',
    defaultValue: false,
    persist: 'none',
    advanced: true,
  };
  let snapshot: SettingsState = { viewer: { labels: false } };
  const changes: SettingsChangeDescriptor[] = [];
  const onChange: SettingsManagerOnChange = (nextSettings, nextChanges) => {
    snapshot = nextSettings;
    changes.push(...(nextChanges ?? []));
  };
  settings.setSettingDefinitions(new Map([[setting.name, setting]]));
  settings.setCurrentSettings(snapshot);
  const unsubscribe = settings.setOnSettingsChange(onChange);
  const command: CommandDefinition = {
    id: 'package-smoke.enable-labels',
    label: 'Enable labels',
    do: () => settings.setSettingValue(setting.name, true),
  };
  const unregister = commands.registerCommand(command);
  try {
    commands.executeCommand(command.id);
    const descriptor: CommandDescriptor | null = commands.getCommand(command.id);
    if (
      descriptor?.id !== command.id ||
      panels.getValueAtPath(snapshot, setting.name) !== true ||
      !changes.some((change) => change.name === setting.name && change.nextValue === true)
    ) {
      throw new Error('The public command-to-settings manager contract changed.');
    }
    return snapshot;
  } finally {
    unregister();
    unsubscribe();
  }
}

/** Preserves advanced descriptor metadata and the absent-description normalized option shape. */
export function exercisePublicSettingsCompatibility(): SettingsSchema {
  const setting: SettingDescriptor<'viewer.labels', boolean> = {
    name: 'viewer.labels',
    type: 'boolean',
    advanced: true,
    persist: 'url',
    defaultValue: false,
  };
  const schema: SettingsSchema = {
    sections: [{ id: 'viewer', name: 'Viewer', settings: [setting] }],
  };
  const partitions = panels.partitionSettingsSchemaByPersistence(schema);
  const filtered = panels.filterSettingsSchemaByPersistence(schema, 'url');
  const normalized = panels.normalizeOption({ label: 'Visible', value: true });
  if (
    partitions.url.sections[0]?.settings[0]?.advanced !== true ||
    filtered.sections[0]?.settings[0]?.advanced !== true ||
    normalized.label !== 'Visible' ||
    normalized.value !== true ||
    Object.prototype.hasOwnProperty.call(normalized, 'description')
  ) {
    throw new Error('The public settings compatibility contract changed.');
  }
  return filtered;
}

/** Checks both shortcut-manager constructors without attaching document listeners. */
export function createPublicKeyboardManagers(
  source: ConstructorParameters<typeof panels.KeyboardShortcutsManager>[0],
) {
  const shortcut: KeyboardShortcut = {
    key: 'l',
    commandId: 'package-smoke.enable-labels',
    name: 'Enable labels',
    description: 'Enable span labels in the viewer.',
    preventDefault: true,
  };
  const manager = new panels.KeyboardShortcutsManager(source, [shortcut]);
  const documentManager = new panels.KeyboardShortcutsManagerDocument([shortcut]);
  if (
    manager.getKeyHTML(shortcut.commandId!) !==
    panels.KeyboardShortcutsManager.getKeyHTML(shortcut.commandId!)
  ) {
    throw new Error('The public shortcut-manager lookup contract changed.');
  }
  return { manager, documentManager };
}

/** Exercises Preact button declarations while retaining the existing public event contract. */
export function createPublicPanelIconButton(
  onClick: () => void,
): ReturnType<typeof panels.IconButton> {
  return panels.IconButton({
    icon: panels.makeTextIcon('L'),
    ariaLabel: 'Enable labels',
    title: 'Enable labels',
    buttonStyle: { cursor: 'pointer' },
    iconStyle: { opacity: 0.8 },
    onClick,
  });
}

/** Checks that consumers can construct an independent queue through the public panels API. */
export function createPublicToastManager(): InstanceType<typeof panels.ToastManager> {
  return new panels.ToastManager();
}

/** Keeps imported action widgets compatible with community-backed public manager declarations. */
export function createPublicCommandWidgets(
  onToggle: (checked: boolean) => void,
  onReset: () => void,
) {
  const toggleProps: CommandToggleWidgetProps = {
    id: 'package-smoke.toggle',
    commandId: 'package-smoke.toggle-labels',
    icon: panels.makeTextIcon('L'),
    label: 'Toggle labels',
    onChange: onToggle,
  };
  const resetProps: CommandResetViewWidgetProps = {
    id: 'package-smoke.reset',
    commandId: 'package-smoke.reset-view',
    label: 'Reset view',
    onCommand: onReset,
  };
  const toggle = new widgets.CommandToggleWidget(toggleProps);
  const reset = new widgets.CommandResetViewWidget(resetProps);
  const commands = new panels.CommandManager();
  commands.registerCommand({
    id: toggleProps.commandId!,
    do: () => widgets.CommandToggleWidget.performAction({ widget: toggle }),
  });
  commands.registerCommand({
    id: resetProps.commandId!,
    do: () => widgets.CommandResetViewWidget.performAction({ widget: reset }),
  });
  return { toggle, reset, commands };
}
