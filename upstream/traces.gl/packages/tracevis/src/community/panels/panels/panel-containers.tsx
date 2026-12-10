/** @jsxImportSource preact */
// Ported from deck.gl-community/modules/panels/src/panels/panel-containers.tsx.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import type { ComponentChildren, JSX } from 'preact';

/** Internal panel identifier used by tabbed and column containers. */
type PanelId = string;

/** Light/dark theme modes used for panel-scoped overrides. */
export type PanelThemeMode = 'light' | 'dark';

/** Public theme override options for panels. */
export type PanelTheme = 'inherit' | 'light' | 'dark' | 'invert';

/**
 * Describes one entry in a tabbed or column container.
 */
export type Panel = {
  /** Stable id used for expansion/selection bookkeeping. */
  id: PanelId;
  /** Visible heading text for the panel. */
  title: string;
  /** Renderable panel body. */
  content: JSX.Element;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
  /** If true, the panel can not be interacted with and will not switch/expand. */
  disabled?: boolean;
  /** If true, keep the panel mounted when collapsed. */
  keepMounted?: boolean;
};

/** Map form used by wrapper panel constructors. */
export type PanelRecord = Record<string, Panel>;

/**
 * Props accepted by an accordion wrapper panel.
 */
export type AccordeonPanelProps = {
  /** Map of panel ids to panel definitions. */
  panels: PanelRecord;
  /** Optional identifier for the wrapper panel. */
  id?: string;
  /** Optional heading used by outer overlays. */
  title?: string;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
  /** Optional uncontrolled panel ids expanded on first render. */
  defaultExpandedPanelIds?: ReadonlyArray<PanelId>;
  /** Controlled panel ids expanded by the host. */
  expandedPanelIds?: ReadonlyArray<PanelId>;
  /** Called when user intent changes the expanded panel ids. */
  onExpandedPanelIdsChange?: (expandedPanelIds: ReadonlyArray<PanelId>) => void;
  /** If false, opening one panel closes all other panels. */
  allowMultipleExpanded?: boolean;
};

/**
 * Props accepted by a tabbed wrapper panel.
 */
export type TabbedPanelProps = {
  /** Map of panel ids to panel definitions. */
  panels: PanelRecord;
  /** Optional identifier for the wrapper panel. */
  id?: string;
  /** Optional heading used by outer overlays. */
  title?: string;
  /** Controls whether the tab list wraps or scrolls horizontally. */
  tabListLayout?: 'wrap' | 'scroll';
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
};

/**
 * Props accepted by a column wrapper panel.
 */
export type ColumnPanelProps = {
  /** Map of panel ids to panel definitions. */
  panels: PanelRecord;
  /** Optional identifier for the wrapper panel. */
  id?: string;
  /** Optional heading used by outer overlays. */
  title?: string;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
};

/**
 * Props accepted by a markdown panel.
 */
export type MarkdownPanelProps = {
  /** Stable id used for the panel. */
  id: string;
  /** Visible heading text for the panel. */
  title: string;
  /** Markdown source rendered into a small safe subset. */
  markdown: string;
  /** If true, the panel can not be interacted with. */
  disabled?: boolean;
  /** If true, keep the panel mounted when collapsed. */
  keepMounted?: boolean;
  /** Optional class name applied to the markdown content host. */
  className?: string;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
};

/**
 * Props accepted by an imperative custom panel.
 */
export type CustomPanelProps = {
  /** Stable id used for the panel. */
  id: string;
  /** Visible heading text for the panel. */
  title: string;
  /** Mount callback for imperative DOM content. */
  onRenderHTML: (rootElement: HTMLElement) => void | (() => void);
  /** If true, the panel can not be interacted with. */
  disabled?: boolean;
  /** If true, keep the panel mounted when collapsed. */
  keepMounted?: boolean;
  /** Optional class name applied to the host element. */
  className?: string;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
};

/**
 * Shared props for panel containers that render multiple panels.
 */
export type PanelContentContainerBase = {
  /** Optional class name applied to the outer container. */
  className?: string;
  /** Panels rendered by the container. */
  panels: ReadonlyArray<Panel>;
};

/**
 * Single-panel container props for direct modal/sidebar content rendering.
 */
export type SinglePanelContentContainerProps = {
  /** Optional class name applied to the outer container. */
  className?: string;
  /** Panel rendered as raw content. */
  panel: Panel;
};

/**
 * Tabs container properties.
 */
export type TabbedPanelContainerProps = PanelContentContainerBase & {
  /** Optional uncontrolled default active tab id. */
  defaultActivePanelId?: PanelId;
  /** Controlled active tab id. */
  activePanelId?: PanelId;
  /** Called when user intent changes active tab id. */
  onActivePanelIdChange?: (activePanelId: PanelId | undefined) => void;
  /** Controls whether the tab list wraps or scrolls horizontally. */
  tabListLayout?: 'wrap' | 'scroll';
};

/** Accordion container properties. */
export type AccordeonPanelContainerProps = PanelContentContainerBase & {
  /** Optional uncontrolled default expanded panel ids. */
  defaultExpandedPanelIds?: ReadonlyArray<PanelId>;
  /** Controlled expanded panel ids. */
  expandedPanelIds?: ReadonlyArray<PanelId>;
  /** Called when user intent changes expanded panel ids. */
  onExpandedPanelIdsChange?: (expandedPanelIds: ReadonlyArray<PanelId>) => void;
  /** If false, opening one panel closes all others. */
  allowMultipleExpanded?: boolean;
};

/** Column container properties. */
export type ColumnPanelContainerProps = PanelContentContainerBase;

/** Serialized form describing a tabbed panel container. */
export type PanelTabbedContentContainer = {
  /** Container variant discriminator. */
  kind: 'tabs';
  /** Tabs container props. */
  props: TabbedPanelContainerProps;
};

/** Serialized form describing a single-panel content container. */
export type SinglePanelContentContainer = {
  /** Container variant discriminator. */
  kind: 'panel';
  /** Single-panel props. */
  props: SinglePanelContentContainerProps;
};

/** Serialized form describing a column panel container. */
export type PanelColumnContentContainer = {
  /** Container variant discriminator. */
  kind: 'column';
  /** Column container props. */
  props: ColumnPanelContainerProps;
};

/** Serialized panel-container description consumed by modal widgets. */
export type PanelContentContainer =
  PanelTabbedContentContainer | SinglePanelContentContainer | PanelColumnContentContainer;

/**
 * Mounts imperative panel HTML into a lifecycle-managed host.
 */
function CustomPanelContent({
  className,
  onRenderHTML,
}: Pick<CustomPanelProps, 'className' | 'onRenderHTML'>) {
  const rootElementRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const rootElement = rootElementRef.current;
    if (!rootElement) {
      return;
    }

    const cleanup = onRenderHTML(rootElement);
    return () => {
      if (typeof cleanup === 'function') {
        cleanup();
      }
    };
  }, [onRenderHTML]);

  return <div ref={rootElementRef} className={className} />;
}

/**
 * A wrapper panel that renders child panels in an accordion layout.
 */
export class AccordeonPanel implements Panel {
  /** Stable id used for this wrapper panel. */
  id: string;
  /** Visible heading text for this wrapper panel. */
  title: string;
  /** Renderable accordion container content. */
  content: JSX.Element;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;

  /**
   * Creates an accordion wrapper panel.
   */
  constructor({
    panels,
    id = 'accordeon-panels',
    title = 'Panels',
    theme = 'inherit',
    defaultExpandedPanelIds,
    expandedPanelIds,
    onExpandedPanelIdsChange,
    allowMultipleExpanded,
  }: AccordeonPanelProps) {
    this.id = id;
    this.title = title;
    this.theme = theme;
    this.content = (
      <AccordeonPanelContainer
        panels={normalizePanelRecordPanels(panels)}
        defaultExpandedPanelIds={defaultExpandedPanelIds}
        expandedPanelIds={expandedPanelIds}
        onExpandedPanelIdsChange={onExpandedPanelIdsChange}
        allowMultipleExpanded={allowMultipleExpanded}
      />
    );
  }
}

/**
 * A wrapper panel that renders child panels in a tabbed layout.
 */
export class TabbedPanel implements Panel {
  /** Stable id used for this wrapper panel. */
  id: string;
  /** Visible heading text for this wrapper panel. */
  title: string;
  /** Renderable tabbed container content. */
  content: JSX.Element;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;

  /**
   * Creates a tabbed wrapper panel.
   */
  constructor({
    panels,
    id = 'tabbed-panels',
    title = 'Panels',
    tabListLayout = 'wrap',
    theme = 'inherit',
  }: TabbedPanelProps) {
    this.id = id;
    this.title = title;
    this.theme = theme;
    this.content = (
      <TabbedPanelContainer
        panels={normalizePanelRecordPanels(panels)}
        tabListLayout={tabListLayout}
      />
    );
  }
}

/**
 * A wrapper panel that renders child panels in a vertical column.
 */
export class ColumnPanel implements Panel {
  /** Stable id used for this wrapper panel. */
  id: string;
  /** Visible heading text for this wrapper panel. */
  title: string;
  /** Renderable column container content. */
  content: JSX.Element;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;

  /**
   * Creates a column wrapper panel.
   */
  constructor({
    panels,
    id = 'column-panels',
    title = 'Panels',
    theme = 'inherit',
  }: ColumnPanelProps) {
    this.id = id;
    this.title = title;
    this.theme = theme;
    this.content = <ColumnPanelContainer panels={normalizePanelRecordPanels(panels)} />;
  }
}

/**
 * A wrapper panel that renders a minimal built-in Markdown subset.
 */
export class MarkdownPanel implements Panel {
  /** Stable id used for this panel. */
  id: string;
  /** Visible heading text for this panel. */
  title: string;
  /** Renderable markdown panel content. */
  content: JSX.Element;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
  /** If true, the panel can not be interacted with. */
  disabled?: boolean;
  /** If true, keep the panel mounted when collapsed. */
  keepMounted?: boolean;

  /**
   * Creates a markdown panel.
   */
  constructor({
    id,
    title,
    markdown,
    disabled,
    keepMounted,
    className,
    theme = 'inherit',
  }: MarkdownPanelProps) {
    this.id = id;
    this.title = title;
    this.theme = theme;
    this.disabled = disabled;
    this.keepMounted = keepMounted;
    this.content = (
      <div className={className} style={MARKDOWN_PANEL_STYLE}>
        {renderMarkdownBlocks(markdown)}
      </div>
    );
  }
}

/**
 * A wrapper panel that renders imperative HTML into a managed host.
 */
export class CustomPanel implements Panel {
  /** Stable id used for this panel. */
  id: string;
  /** Visible heading text for this panel. */
  title: string;
  /** Renderable custom host content. */
  content: JSX.Element;
  /** Optional theme override applied to this panel subtree. */
  theme?: PanelTheme;
  /** If true, the panel can not be interacted with. */
  disabled?: boolean;
  /** If true, keep the panel mounted when collapsed. */
  keepMounted?: boolean;

  /**
   * Creates a custom imperative panel.
   */
  constructor({
    id,
    title,
    onRenderHTML,
    disabled,
    keepMounted,
    className,
    theme = 'inherit',
  }: CustomPanelProps) {
    this.id = id;
    this.title = title;
    this.theme = theme;
    this.disabled = disabled;
    this.keepMounted = keepMounted;
    this.content = <CustomPanelContent className={className} onRenderHTML={onRenderHTML} />;
  }
}

/**
 * Builds a direct-content container for modal-style panel shorthands.
 */
export function asPanelContainer(panel: Panel): SinglePanelContentContainer {
  return {
    kind: 'panel',
    props: { panel },
  };
}

/**
 * Renders the requested container based on descriptor kind.
 */
export function PanelContentRenderer({
  container,
}: {
  /** Container to render. */ container: PanelContentContainer;
}) {
  if (container.kind === 'panel') {
    return (
      <PanelThemeScope panel={container.props.panel}>
        {container.props.panel.content}
      </PanelThemeScope>
    );
  }
  if (container.kind === 'column') {
    return <ColumnPanelContainer {...container.props} />;
  }
  return <TabbedPanelContainer {...container.props} />;
}

/**
 * Renders the internal accordion body used by AccordeonPanel.
 */
export function AccordeonPanelContainer({
  panels,
  className,
  defaultExpandedPanelIds = [],
  expandedPanelIds,
  onExpandedPanelIdsChange,
  allowMultipleExpanded = true,
}: AccordeonPanelContainerProps) {
  const [internalExpandedPanelIds, setInternalExpandedPanelIds] =
    useState<ReadonlyArray<PanelId>>(defaultExpandedPanelIds);
  const currentExpandedPanelIds = expandedPanelIds ?? internalExpandedPanelIds;
  const expandedPanelIdSet = useMemo(
    () => new Set(currentExpandedPanelIds),
    [currentExpandedPanelIds],
  );

  useEffect(() => {
    if (expandedPanelIds === undefined) {
      return;
    }
    setInternalExpandedPanelIds(expandedPanelIds);
  }, [expandedPanelIds]);

  return (
    <div className={className} style={ACCORDEON_CONTAINER_STYLE}>
      {panels.map((panel) => {
        const isExpanded = expandedPanelIdSet.has(panel.id);
        const shouldRenderContent = panel.keepMounted || isExpanded;
        return (
          <section key={panel.id} style={ACCORDEON_PANEL_STYLE}>
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={`${panel.id}-accordeon-content`}
              style={{
                ...ACCORDEON_HEADING_STYLE,
                cursor: panel.disabled ? 'not-allowed' : 'pointer',
                opacity: panel.disabled ? 0.55 : 1,
              }}
              disabled={panel.disabled}
              onPointerDown={(event) => {
                if (panel.disabled) {
                  event.stopPropagation();
                  return;
                }
                event.preventDefault();
                const nextPanelIds = new Set(allowMultipleExpanded ? currentExpandedPanelIds : []);
                if (nextPanelIds.has(panel.id)) {
                  nextPanelIds.delete(panel.id);
                } else {
                  if (!allowMultipleExpanded) {
                    nextPanelIds.clear();
                  }
                  nextPanelIds.add(panel.id);
                }
                const nextExpandedPanelIds = [...nextPanelIds];
                if (expandedPanelIds === undefined) {
                  setInternalExpandedPanelIds(nextExpandedPanelIds);
                }
                onExpandedPanelIdsChange?.(nextExpandedPanelIds);
              }}
            >
              <span>{panel.title}</span>
              <span
                aria-hidden
                style={{
                  transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                  transition: 'transform 160ms ease',
                }}
              >
                ▸
              </span>
            </button>
            <div
              id={`${panel.id}-accordeon-content`}
              style={{
                ...ACCORDEON_CONTENT_STYLE,
                display: isExpanded ? 'block' : 'none',
              }}
            >
              {shouldRenderContent ? (
                <PanelThemeScope panel={panel}>{panel.content}</PanelThemeScope>
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Renders a tabbed panel switcher.
 */
export function TabbedPanelContainer({
  panels,
  className,
  defaultActivePanelId,
  activePanelId,
  onActivePanelIdChange,
  tabListLayout = 'wrap',
}: TabbedPanelContainerProps) {
  const [internalActivePanelId, setInternalActivePanelId] = useState<PanelId | undefined>(
    defaultActivePanelId,
  );
  const currentActivePanelId = activePanelId ?? internalActivePanelId;
  const enabledPanels = useMemo(() => panels.filter((panel) => !panel.disabled), [panels]);
  const activePanelIdToRender = useMemo(() => {
    const currentPanelIsEnabled =
      currentActivePanelId != null &&
      enabledPanels.some((panel) => panel.id === currentActivePanelId);
    return currentPanelIsEnabled ? currentActivePanelId : enabledPanels[0]?.id;
  }, [currentActivePanelId, enabledPanels]);

  useEffect(() => {
    if (activePanelIdToRender == null || currentActivePanelId === activePanelIdToRender) {
      return;
    }
    if (activePanelId === undefined) {
      setInternalActivePanelId(activePanelIdToRender);
    }
    onActivePanelIdChange?.(activePanelIdToRender);
  }, [activePanelId, activePanelIdToRender, currentActivePanelId, onActivePanelIdChange]);

  return (
    <div className={className} style={TABBED_CONTAINER_STYLE}>
      <div data-widget-tabs="" style={getTabListStyle(tabListLayout)}>
        {panels.map((panel) => {
          const isActive = panel.id === activePanelIdToRender;
          return (
            <button
              key={panel.id}
              type="button"
              style={{
                ...TAB_BUTTON_STYLE,
                opacity: panel.disabled ? 0.55 : 1,
                backgroundColor: isActive
                  ? 'var(--button-background, rgba(239, 246, 255, 0.95))'
                  : 'transparent',
                borderColor: isActive
                  ? 'var(--menu-border, rgba(37, 99, 235, 0.28))'
                  : 'transparent',
                color: isActive
                  ? 'var(--button-text, rgb(15, 23, 42))'
                  : 'var(--button-icon-idle, rgb(100, 116, 139))',
                boxShadow: isActive ? '0 6px 14px rgba(37, 99, 235, 0.1)' : 'none',
              }}
              disabled={panel.disabled}
              onPointerDown={(event) => {
                if (panel.disabled) {
                  event.stopPropagation();
                  return;
                }
                event.preventDefault();
                if (activePanelId === undefined) {
                  setInternalActivePanelId(panel.id);
                }
                onActivePanelIdChange?.(panel.id);
              }}
            >
              {panel.title}
            </button>
          );
        })}
      </div>
      <div style={TAB_PANEL_STYLE}>
        {panels.map((panel) => {
          const isActive = panel.id === activePanelIdToRender;
          return (
            <div
              key={panel.id}
              aria-hidden={!isActive}
              style={{
                ...TAB_PANEL_CONTENT_STYLE,
                visibility: isActive ? 'visible' : 'hidden',
                pointerEvents: isActive ? 'auto' : 'none',
              }}
            >
              <PanelThemeScope panel={panel}>{panel.content}</PanelThemeScope>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Renders child panels in a simple vertical column.
 */
export function ColumnPanelContainer({ panels, className }: ColumnPanelContainerProps) {
  return (
    <div className={className} style={COLUMN_CONTAINER_STYLE}>
      {panels.map((panel, panelIndex) => (
        <section
          key={panel.id}
          style={{
            ...COLUMN_PANEL_STYLE,
            borderTop:
              panelIndex > 0 ? '1px solid var(--menu-border, rgba(148, 163, 184, 0.25))' : 'none',
            opacity: panel.disabled ? 0.55 : 1,
          }}
        >
          {panel.title ? <header style={COLUMN_PANEL_HEADER_STYLE}>{panel.title}</header> : null}
          <div style={COLUMN_PANEL_CONTENT_STYLE}>
            <PanelThemeScope panel={panel}>{panel.content}</PanelThemeScope>
          </div>
        </section>
      ))}
    </div>
  );
}

/**
 * Returns the effective light/dark theme mode for the current panel subtree.
 */
export function useEffectivePanelThemeMode(): PanelThemeMode {
  return 'light';
}

/**
 * Normalizes an object map of panels into an insertion-order array.
 */
function normalizePanelRecordPanels(panels: PanelRecord): Panel[] {
  return Object.keys(panels).map((panelId) => ({
    ...panels[panelId],
    id: panelId,
  }));
}

/**
 * Applies a panel-level theme override to a subtree.
 */
function PanelThemeScope({
  panel,
  children,
}: {
  /** Panel whose theme should be applied. */
  panel: Panel;
  /** Panel subtree children. */
  children: ComponentChildren;
}) {
  const style = getPanelThemeScopeStyle(panel.theme);
  return (
    <div data-panel-theme={panel.theme ?? 'inherit'} style={style}>
      {children}
    </div>
  );
}

/**
 * Builds the inline CSS variable scope for a panel theme override.
 */
function getPanelThemeScopeStyle(theme: PanelTheme | undefined): JSX.CSSProperties {
  if (theme === 'dark') {
    return {
      colorScheme: 'dark',
      color: 'var(--menu-text, rgb(241, 245, 249))',
    };
  }
  if (theme === 'light') {
    return {
      colorScheme: 'light',
      color: 'var(--menu-text, rgb(24, 24, 26))',
    };
  }
  return {};
}

/**
 * Renders a minimal Markdown subset into safe block elements.
 */
function renderMarkdownBlocks(markdown: string): JSX.Element[] {
  return markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        const HeadingTag = `h${headingMatch[1].length}` as keyof JSX.IntrinsicElements;
        return (
          <HeadingTag key={`heading-${index}`} style={MARKDOWN_HEADING_STYLE}>
            {headingMatch[2]}
          </HeadingTag>
        );
      }
      return (
        <p key={`paragraph-${index}`} style={MARKDOWN_PARAGRAPH_STYLE}>
          {line}
        </p>
      );
    });
}

const TABBED_CONTAINER_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  minWidth: '220px',
  border: 'none',
  borderRadius: 'var(--button-corner-radius, 12px)',
  overflow: 'hidden',
  backgroundColor: 'var(--menu-background, #fff)',
  color: 'var(--menu-text, rgb(24, 24, 26))',
};

const ACCORDEON_CONTAINER_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '8px',
};

const ACCORDEON_PANEL_STYLE: JSX.CSSProperties = {
  border: 'var(--menu-border, 1px solid rgba(148, 163, 184, 0.25))',
  borderRadius: 'var(--button-corner-radius, 8px)',
  overflow: 'hidden',
  backgroundColor: 'var(--menu-background, #fff)',
  color: 'var(--menu-text, rgb(24, 24, 26))',
};

const ACCORDEON_HEADING_STYLE: JSX.CSSProperties = {
  width: '100%',
  border: 0,
  margin: 0,
  padding: '10px 12px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '8px',
  background: 'transparent',
  color: 'inherit',
  fontSize: '12px',
  fontWeight: 700,
  textAlign: 'left',
};

const ACCORDEON_CONTENT_STYLE: JSX.CSSProperties = {
  padding: '0 12px 12px',
};

/**
 * Returns the style for a tab list layout variant.
 */
function getTabListStyle(tabListLayout: 'wrap' | 'scroll'): JSX.CSSProperties {
  return {
    display: 'flex',
    alignItems: 'flex-start',
    flexWrap: tabListLayout === 'wrap' ? 'wrap' : 'nowrap',
    gap: '4px',
    overflowX: tabListLayout === 'scroll' ? 'auto' : 'hidden',
    overflowY: 'hidden',
    background: 'transparent',
    padding: '0 46px 12px 0',
    borderBottom: 'var(--menu-divider, 1px solid rgba(226, 232, 240, 0.85))',
    position: 'sticky',
    top: 0,
    zIndex: 1,
  };
}

const TAB_BUTTON_STYLE: JSX.CSSProperties = {
  flex: '0 0 auto',
  border: '1px solid transparent',
  borderRadius: '10px',
  margin: 0,
  padding: '8px 14px',
  fontSize: '16px',
  fontWeight: 750,
  lineHeight: 1.2,
  cursor: 'pointer',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  backgroundColor: 'rgba(248, 250, 252, 0.65)',
  whiteSpace: 'nowrap',
};

const TAB_PANEL_STYLE: JSX.CSSProperties = {
  display: 'grid',
  alignItems: 'start',
  padding: '14px 0 0',
  overflow: 'auto',
};

const TAB_PANEL_CONTENT_STYLE: JSX.CSSProperties = {
  gridArea: '1 / 1',
  minWidth: 0,
};

const COLUMN_CONTAINER_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '0',
};

const COLUMN_PANEL_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '10px',
  padding: '12px 0',
};

const COLUMN_PANEL_HEADER_STYLE: JSX.CSSProperties = {
  fontSize: '12px',
  fontWeight: 700,
  color: 'var(--button-text, currentColor)',
  padding: '0 2px',
};

const COLUMN_PANEL_CONTENT_STYLE: JSX.CSSProperties = {
  minWidth: 0,
};

const MARKDOWN_PANEL_STYLE: JSX.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  fontSize: '13px',
  lineHeight: '1.5',
};

const MARKDOWN_PARAGRAPH_STYLE: JSX.CSSProperties = {
  margin: '0',
};

const MARKDOWN_HEADING_STYLE: JSX.CSSProperties = {
  margin: '0',
  fontSize: '15px',
  fontWeight: 700,
  lineHeight: '1.35',
};
