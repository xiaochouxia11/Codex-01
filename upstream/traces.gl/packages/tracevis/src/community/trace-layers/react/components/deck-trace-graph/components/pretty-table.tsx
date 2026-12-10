import type { ReactNode } from 'react';

export type PrettyTableProps = {
  headers?: (string | ReactNode)[];
  rows: (string | ReactNode)[][];
  stickyHeader?: boolean;
  highlightedColumnIndexes?: number[];
  /** Optional per-column classes applied to both header and value cells. */
  columnClassNames?: string[];
};

/** Renders a compact table suitable for tooltips */
export function PrettyTable(props: PrettyTableProps) {
  const highlightedColumns = new Set(props.highlightedColumnIndexes ?? []);
  const tableClassName = props.stickyHeader
    ? 'min-w-full border-separate border-spacing-0 border border-border whitespace-nowrap text-xs leading-tight text-foreground'
    : 'min-w-full border-collapse border border-border whitespace-nowrap text-xs leading-tight text-foreground';
  const highlightedColumnClassName = 'bg-accent/60 font-semibold';

  return (
    <small>
      <table className={tableClassName}>
        {props.headers && (
          <thead>
            <tr>
              {props.headers.map((header, index) => (
                <th
                  key={`header-cell-${index}`}
                  className={`bg-muted/70 px-2.5 py-1.5 text-left text-xs font-medium text-muted-foreground ${
                    highlightedColumns.has(index) ? highlightedColumnClassName : ''
                  } ${
                    props.stickyHeader ? 'sticky top-0 z-20 border-b border-border' : ''
                  } ${props.columnClassNames?.[index] ?? ''}`}
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {props.rows.map((fields, index) => (
            <tr key={`row-${index}`} className="bg-background transition-colors hover:bg-muted/40">
              {fields.map((field, fieldIndex) => (
                <td
                  key={`row-cell-${index}-${fieldIndex}`}
                  className={`border-b border-border/70 px-2.5 py-1.5 text-left ${
                    highlightedColumns.has(fieldIndex) ? highlightedColumnClassName : ''
                  } ${props.columnClassNames?.[fieldIndex] ?? ''}`}
                >
                  {field}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </small>
  );
}
