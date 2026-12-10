import { ChevronDown, PanelLeftClose, PanelLeftOpen, Table } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels';
import { PanelResizeHandle } from 'traces.gl/trace-layers/react';

import type { CSSProperties, ReactNode } from 'react';

/** Application-owned split layout used by every standalone traces.gl viewer mode. */
export type TracevisWorkspaceLayoutProps = {
  /** Full-height trace catalog mounted in the left workspace panel. */
  readonly sidebar: ReactNode;
  /** Catalog tab-row host for the sidebar collapse control. */
  readonly sidebarActionsContainer?: HTMLDivElement | null;
  /** Reports the inspector host beside the canvas, between the toolbar and status bar. */
  readonly onInspectorContainerChange?: (container: HTMLDivElement | null) => void;
  /** Search surface centered in the global workspace header. */
  readonly headerSearch?: ReactNode;
  /** Host-level actions aligned to the right of the global workspace header. */
  readonly headerActions?: ReactNode;
  /** Existing investigation controls mounted above the visualization. */
  readonly toolbar?: ReactNode;
  /** Visualization canvas rendered above the optional SQL drawer. */
  readonly children: ReactNode;
  /** Optional trace statistics displayed in the persistent bottom status bar. */
  readonly statusBar?: ReactNode;
  /** Existing local SQL editor mounted in the bottom analysis drawer. */
  readonly sqlPanel: ReactNode;
  /** Whether the resizable bottom SQL drawer is expanded. */
  readonly sqlPanelOpen: boolean;
  /** Publishes SQL drawer visibility without recreating its controller. */
  readonly onSqlPanelOpenChange: (open: boolean) => void;
  /** Resolved color mode shared by the application chrome and deck.gl widgets. */
  readonly themeMode: 'light' | 'dark';
  /** Shared theme variables inherited by all workspace panels. */
  readonly themeStyle?: CSSProperties;
};

/** Keeps trace navigation, visualization, and SQL analysis in real resizable layout panels. */
export function TracevisWorkspaceLayout({
  sidebar,
  sidebarActionsContainer,
  onInspectorContainerChange,
  headerSearch,
  headerActions,
  toolbar,
  children,
  statusBar,
  sqlPanel,
  sqlPanelOpen,
  onSqlPanelOpenChange,
  themeMode,
  themeStyle,
}: TracevisWorkspaceLayoutProps) {
  const sidebarPanelRef = usePanelRef();
  const lastExpandedSidebarWidthRef = useRef(360);
  const sqlPanelRef = usePanelRef();
  const lastExpandedSqlSizeRef = useRef('35%');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Synchronize external SQL-demo launches and drawer-toggle requests with the persistent panel.
  useEffect(() => {
    const panel = sqlPanelRef.current;
    if (!panel) {
      return;
    }
    if (sqlPanelOpen && panel.isCollapsed()) {
      panel.resize(lastExpandedSqlSizeRef.current);
    } else if (!sqlPanelOpen && !panel.isCollapsed()) {
      panel.collapse();
    }
  }, [sqlPanelOpen, sqlPanelRef]);

  const closeSidebar = useCallback(() => {
    sidebarPanelRef.current?.collapse();
    setSidebarOpen(false);
  }, [sidebarPanelRef]);

  const openSidebar = useCallback(() => {
    // expand() uses the minimum size; restore the last measured pixel width instead.
    sidebarPanelRef.current?.resize(lastExpandedSidebarWidthRef.current);
    setSidebarOpen(true);
  }, [sidebarPanelRef]);

  return (
    <div
      className={`${themeMode === 'dark' ? 'dark' : ''} flex h-full w-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground`}
      style={themeStyle}
    >
      <header
        className="tracevis-workspace-header flex h-12 shrink-0 items-center gap-2 bg-card px-2"
        data-testid="trace-workspace-header"
      >
        <span className="w-28 shrink-0 text-xs font-semibold tracking-tight">Trace VIs</span>
        <div className="flex min-w-0 flex-1 justify-center">{headerSearch}</div>
        <div className="flex shrink-0 items-center justify-end">{headerActions}</div>
      </header>
      <Group
        className="min-h-0 min-w-0 flex-1"
        data-testid="trace-content-layout"
        id="tracevis-workspace-columns"
        orientation="horizontal"
      >
        <Panel
          className="min-h-0 overflow-hidden"
          collapsedSize="0%"
          collapsible
          defaultSize={360}
          groupResizeBehavior="preserve-pixel-size"
          id="tracevis-workspace-sidebar"
          maxSize="45%"
          minSize={240}
          onResize={(size) => {
            const expanded = size.asPercentage > 0;
            if (expanded) {
              lastExpandedSidebarWidthRef.current = size.inPixels;
            }
            setSidebarOpen((current) => (current === expanded ? current : expanded));
          }}
          panelRef={sidebarPanelRef}
        >
          <aside
            aria-label="Traces"
            className="flex h-full min-h-0 flex-col overflow-hidden border-r border-border bg-card"
            data-testid="trace-catalog-sidebar"
            data-theme={themeMode}
          >
            {/* The catalog uses Preact; a portal keeps the collapse action owned by this React layout. */}
            {sidebarActionsContainer
              ? createPortal(
                  <button
                    aria-label="Close trace sidebar"
                    className="tracevis-workspace-icon-button h-7 w-7"
                    onClick={closeSidebar}
                    type="button"
                  >
                    <PanelLeftClose aria-hidden="true" className="h-4 w-4" />
                  </button>,
                  sidebarActionsContainer,
                )
              : null}
            <div className="min-h-0 flex-1 overflow-y-auto">{sidebar}</div>
          </aside>
        </Panel>

        <PanelResizeHandle asChild>
          <Separator aria-label="Resize trace sidebar" id="tracevis-sidebar-separator" />
        </PanelResizeHandle>

        <Panel className="min-h-0 min-w-0" id="tracevis-workspace-main" minSize="35%">
          <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
            {toolbar || !sidebarOpen ? (
              <div
                className="flex min-h-12 shrink-0 items-center border-b border-border bg-background"
                data-testid="trace-workspace-action-bar"
              >
                {!sidebarOpen ? (
                  <button
                    aria-label="Open trace sidebar"
                    className="tracevis-workspace-icon-button mx-2 my-auto"
                    onClick={openSidebar}
                    type="button"
                  >
                    <PanelLeftOpen aria-hidden="true" className="h-4 w-4" />
                  </button>
                ) : null}
                <div className="min-w-0 flex-1">{toolbar}</div>
              </div>
            ) : null}

            <Group
              className="min-h-0 min-w-0 flex-1"
              id="tracevis-workspace-rows"
              orientation="vertical"
            >
              <Panel
                className="min-h-0 min-w-0"
                id="tracevis-workspace-visualization"
                minSize="25%"
              >
                <div className="flex h-full min-h-0 min-w-0 flex-col">
                  <div className="flex min-h-0 min-w-0 flex-1">
                    {children}
                    <div ref={onInspectorContainerChange} className="min-h-0 shrink-0" />
                  </div>
                </div>
              </Panel>

              <PanelResizeHandle asChild horizontal>
                <Separator
                  aria-label="Resize SQL analysis"
                  id="tracevis-sql-separator"
                  disabled={!sqlPanelOpen}
                  style={sqlPanelOpen ? undefined : { display: 'none' }}
                />
              </PanelResizeHandle>

              <Panel
                className="min-h-0 min-w-0"
                collapsedSize={40}
                collapsible
                defaultSize={40}
                id="tracevis-workspace-sql"
                maxSize="75%"
                minSize="20%"
                onResize={(size) => {
                  // The collapsed drawer retains its 40px header; only excess height is content.
                  const expanded = size.inPixels > 40.5;
                  if (expanded) {
                    lastExpandedSqlSizeRef.current = `${size.asPercentage}%`;
                  }
                  if (expanded !== sqlPanelOpen) {
                    onSqlPanelOpenChange(expanded);
                  }
                }}
                panelRef={sqlPanelRef}
              >
                <section
                  aria-label="SQL analysis drawer"
                  className="flex h-full min-h-0 flex-col overflow-hidden bg-background"
                  data-testid="trace-sql-drawer"
                >
                  <footer
                    className="flex h-10 shrink-0 items-center justify-between border-t border-border bg-card"
                    data-testid="trace-workspace-status-bar"
                  >
                    <div className="min-w-0 flex-1">{statusBar}</div>
                    <div className="flex shrink-0 items-center gap-2 border-l border-border px-2 text-xs">
                      <Table aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>SQL editor</span>
                      <button
                        aria-expanded={sqlPanelOpen}
                        aria-label={sqlPanelOpen ? 'Close SQL Editor' : 'Open SQL Editor'}
                        className="tracevis-workspace-sql-toggle my-1"
                        onClick={() => onSqlPanelOpenChange(!sqlPanelOpen)}
                        type="button"
                      >
                        <span className="tracevis-workspace-duckdb-badge">DuckDB</span>
                        <ChevronDown
                          aria-hidden="true"
                          className={`h-3.5 w-3.5 transition-transform ${sqlPanelOpen ? '' : 'rotate-180'}`}
                        />
                      </button>
                    </div>
                  </footer>
                  <div hidden={!sqlPanelOpen} className="min-h-0 flex-1 overflow-auto p-2">
                    {sqlPanel}
                  </div>
                </section>
              </Panel>
            </Group>
          </div>
        </Panel>
      </Group>
    </div>
  );
}
