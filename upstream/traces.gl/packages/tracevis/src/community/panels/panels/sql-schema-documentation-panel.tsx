/** @jsxImportSource preact */

import type { Panel, PanelTheme } from './panel-containers';
import type { JSX } from 'preact';

/** One documented SQL column exposed by an application-owned table. */
export type SqlSchemaColumnDocumentation = {
  /** SQL-visible column name. */
  name: string;
  /** SQL-oriented type label shown to users. */
  type: string;
  /** Whether the column may contain null. */
  nullable: boolean;
  /** User-facing explanation of the column's meaning or derivation. */
  description: string;
};

/** Documentation for one application-owned SQL table. */
export type SqlSchemaTableDocumentation = {
  /** SQL-visible table name. */
  name: string;
  /** Short description of the table's purpose. */
  description: string;
  /** Condition under which the application uploads the table. */
  availability: string;
  /** Ordered documented SQL columns. */
  columns: readonly SqlSchemaColumnDocumentation[];
  /** Optional notes shown after the column table. */
  notes?: readonly string[];
  /** Optional SQL example shown after the table notes. */
  exampleQuery?: string;
};

/** Props used to construct an SQL schema documentation panel. */
export type SqlSchemaDocumentationPanelProps = {
  /** Documented tables rendered in insertion order. */
  tables: readonly SqlSchemaTableDocumentation[];
  /** Optional introductory text shown before the table documentation. */
  intro?: string;
  /** Optional stable panel id used by panel containers. */
  id?: string;
  /** Optional visible panel title used by panel containers. */
  title?: string;
  /** Optional panel theme override. */
  theme?: PanelTheme;
};

/**
 * A reusable traces.gl panel definition that renders typed SQL table documentation.
 */
export class SqlSchemaDocumentationPanel implements Panel {
  /** Stable id used by panel containers. */
  id: string;
  /** Visible title used by panel containers. */
  title: string;
  /** Optional panel theme override. */
  theme?: PanelTheme;
  /** Renderable schema documentation body. */
  content: JSX.Element;

  /**
   * Creates a schema documentation panel from an application-owned table registry.
   */
  constructor({
    tables,
    intro = 'Application-owned SQL tables available to queries. Tables are documented even when they are not currently loaded.',
    id = 'sql-schema-documentation',
    title = 'SQL schema',
    theme = 'inherit',
  }: SqlSchemaDocumentationPanelProps) {
    this.id = id;
    this.title = title;
    this.theme = theme;
    this.content = <SqlSchemaDocumentationPanelContent tables={tables} intro={intro} />;
  }
}

/** Renders the schema documentation panel body. */
function SqlSchemaDocumentationPanelContent({
  tables,
  intro,
}: {
  /** Documented tables rendered in insertion order. */
  tables: readonly SqlSchemaTableDocumentation[];
  /** Introductory text shown before the table documentation. */
  intro: string;
}) {
  return (
    <div style={ROOT_STYLE}>
      <p style={INTRO_STYLE}>{intro}</p>
      <div style={TABLE_LIST_STYLE}>
        {tables.map((table) => (
          <section key={table.name} aria-labelledby={getTableHeadingId(table.name)}>
            <h2 id={getTableHeadingId(table.name)} style={TABLE_HEADING_STYLE}>
              <code>{table.name}</code>
            </h2>
            <p style={DESCRIPTION_STYLE}>{table.description}</p>
            <p style={AVAILABILITY_STYLE}>
              <strong style={AVAILABILITY_LABEL_STYLE}>Available:</strong> {table.availability}
            </p>
            <div style={SCHEMA_TABLE_WRAPPER_STYLE}>
              <table style={SCHEMA_TABLE_STYLE}>
                <thead style={SCHEMA_TABLE_HEAD_STYLE}>
                  <tr>
                    <th style={SCHEMA_HEADER_CELL_STYLE}>Column</th>
                    <th style={SCHEMA_HEADER_CELL_STYLE}>Type</th>
                    <th style={SCHEMA_HEADER_CELL_STYLE}>Nullable</th>
                    <th style={SCHEMA_HEADER_CELL_STYLE}>Description</th>
                  </tr>
                </thead>
                <tbody>
                  {table.columns.map((column) => (
                    <tr key={column.name} style={SCHEMA_ROW_STYLE}>
                      <td style={SCHEMA_CODE_CELL_STYLE}>{column.name}</td>
                      <td style={SCHEMA_MUTED_CODE_CELL_STYLE}>{column.type}</td>
                      <td style={SCHEMA_MUTED_CELL_STYLE}>{column.nullable ? 'yes' : 'no'}</td>
                      <td style={SCHEMA_CELL_STYLE}>{column.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {table.notes ? (
              <ul style={NOTES_STYLE}>
                {table.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
            {table.exampleQuery ? (
              <div style={EXAMPLE_STYLE}>
                <div style={EXAMPLE_LABEL_STYLE}>Example</div>
                <pre style={EXAMPLE_CODE_STYLE}>
                  <code>{table.exampleQuery}</code>
                </pre>
              </div>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}

/** Returns a DOM-safe heading id for a documented table. */
function getTableHeadingId(tableName: string): string {
  return `sql-schema-${tableName.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

const ROOT_STYLE: JSX.CSSProperties = {
  color: 'var(--menu-text, rgb(24, 24, 26))',
  fontSize: '12px',
  lineHeight: '16px',
};

const INTRO_STYLE: JSX.CSSProperties = {
  margin: 0,
  color: 'var(--button-icon-idle, rgb(71, 85, 105))',
};

const TABLE_LIST_STYLE: JSX.CSSProperties = {
  display: 'grid',
  gap: '28px',
  marginTop: '18px',
};

const TABLE_HEADING_STYLE: JSX.CSSProperties = {
  margin: 0,
  fontSize: '15px',
  lineHeight: '20px',
  fontWeight: 700,
};

const DESCRIPTION_STYLE: JSX.CSSProperties = {
  margin: '4px 0 0',
  color: 'var(--menu-text, rgb(24, 24, 26))',
};

const AVAILABILITY_STYLE: JSX.CSSProperties = {
  margin: '4px 0 0',
  color: 'var(--button-icon-idle, rgb(71, 85, 105))',
  fontSize: '11px',
  lineHeight: '15px',
};

const AVAILABILITY_LABEL_STYLE: JSX.CSSProperties = {
  color: 'var(--menu-text, rgb(24, 24, 26))',
};

const SCHEMA_TABLE_WRAPPER_STYLE: JSX.CSSProperties = {
  marginTop: '10px',
  overflowX: 'auto',
  border: 'var(--menu-border, 1px solid rgba(148, 163, 184, 0.42))',
  borderRadius: '8px',
};

const SCHEMA_TABLE_STYLE: JSX.CSSProperties = {
  width: '100%',
  minWidth: '700px',
  borderCollapse: 'collapse',
  textAlign: 'left',
  fontSize: '11px',
  lineHeight: '15px',
};

const SCHEMA_TABLE_HEAD_STYLE: JSX.CSSProperties = {
  background: 'var(--button-background, rgba(148, 163, 184, 0.12))',
};

const SCHEMA_HEADER_CELL_STYLE: JSX.CSSProperties = {
  padding: '7px 10px',
  fontWeight: 700,
};

const SCHEMA_ROW_STYLE: JSX.CSSProperties = {
  borderTop: 'var(--menu-border, 1px solid rgba(148, 163, 184, 0.42))',
};

const SCHEMA_CELL_STYLE: JSX.CSSProperties = {
  padding: '7px 10px',
};

const SCHEMA_CODE_CELL_STYLE: JSX.CSSProperties = {
  ...SCHEMA_CELL_STYLE,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
};

const SCHEMA_MUTED_CELL_STYLE: JSX.CSSProperties = {
  ...SCHEMA_CELL_STYLE,
  color: 'var(--button-icon-idle, rgb(71, 85, 105))',
};

const SCHEMA_MUTED_CODE_CELL_STYLE: JSX.CSSProperties = {
  ...SCHEMA_MUTED_CELL_STYLE,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
};

const NOTES_STYLE: JSX.CSSProperties = {
  margin: '10px 0 0',
  paddingLeft: '18px',
  color: 'var(--button-icon-idle, rgb(71, 85, 105))',
};

const EXAMPLE_STYLE: JSX.CSSProperties = {
  marginTop: '10px',
};

const EXAMPLE_LABEL_STYLE: JSX.CSSProperties = {
  color: 'var(--menu-text, rgb(24, 24, 26))',
  fontWeight: 700,
};

const EXAMPLE_CODE_STYLE: JSX.CSSProperties = {
  margin: '4px 0 0',
  overflowX: 'auto',
  padding: '10px',
  borderRadius: '8px',
  background: 'var(--button-background, rgba(148, 163, 184, 0.12))',
  color: 'var(--menu-text, rgb(24, 24, 26))',
  fontSize: '11px',
  lineHeight: '15px',
};
