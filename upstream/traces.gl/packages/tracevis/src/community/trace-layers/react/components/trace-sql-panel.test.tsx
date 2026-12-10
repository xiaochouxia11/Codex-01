import * as arrow from 'apache-arrow';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createBlock,
  createGraphWithBlocks,
  createRuntimeTraceGraph,
} from '../../trace/trace-graph/trace-graph-test-fixtures';
import { TraceSqlController } from '../../trace';
import { TraceSqlPanel } from './trace-sql-panel';

import type {
  TraceSqlArrowTable,
  TraceSqlExecutor,
  TraceSqlExecutorQueryOptions,
  TraceSqlExecutorReplaceOptions,
} from '../../trace';
import type { Root } from 'react-dom/client';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let controller: TraceSqlController | null = null;

afterEach(async () => {
  root?.unmount();
  root = null;
  await controller?.dispose();
  controller = null;
  container?.remove();
  container = null;
});

describe('TraceSqlPanel', () => {
  it('renders current schemas, executes a query, and delegates span-row navigation', async () => {
    const executor = new PanelSqlExecutor();
    executor.resultTable = new arrow.Table({
      span_ref: arrow.vectorFromArray([7n], new arrow.Int64()),
      name: arrow.vectorFromArray(['render'], new arrow.Utf8()),
    });
    controller = new TraceSqlController({ executor });
    await controller.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );
    const onSelectSpanRef = vi.fn();
    const rendered = renderPanel({
      controller,
      defaultOpen: true,
      defaultQuery: 'SELECT span_ref, name FROM spans',
      onSelectSpanRef,
    });

    expect(rendered.querySelector('[data-testid="trace-sql-panel"]')?.className).toContain(
      'bg-card',
    );
    expect(
      Array.from(rendered.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('Local SQL'),
      )?.className,
    ).toContain('text-foreground');
    expect(rendered.textContent).toContain('Available tables');
    expect(rendered.querySelector('textarea')?.className).toContain('bg-background/70');
    expect(rendered.textContent).toContain('spans 1');
    expect(rendered.textContent).toContain('dependencies 0');
    const runButton = Array.from(rendered.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Run query'),
    );
    flushSync(() => runButton?.click());
    await vi.waitFor(() => expect(rendered.textContent).toContain('render'));
    expect(rendered.textContent).toContain('1 rows');

    const resultRow = Array.from(rendered.querySelectorAll('tbody tr'))[0];
    resultRow?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onSelectSpanRef).toHaveBeenCalledWith(7);
  });

  it('shows an unloaded prompt and keeps the editor disabled while tables prepare', () => {
    controller = new TraceSqlController({ executor: new PanelSqlExecutor() });
    const rendered = renderPanel({ controller, defaultOpen: true });

    expect(rendered.textContent).toContain('Load a trace');
    expect(rendered.querySelector<HTMLButtonElement>('button[disabled]')).not.toBeNull();
  });

  it('does not navigate to the reserved zero span ref', async () => {
    const executor = new PanelSqlExecutor();
    executor.resultTable = new arrow.Table({
      span_ref: arrow.vectorFromArray([0n], new arrow.Int64()),
    });
    controller = new TraceSqlController({ executor });
    await controller.replaceTraceGraph(
      createRuntimeTraceGraph(createGraphWithBlocks([createBlock('root')], [])),
    );
    const onSelectSpanRef = vi.fn();
    const rendered = renderPanel({ controller, defaultOpen: true, onSelectSpanRef });

    const runButton = Array.from(rendered.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Run query'),
    );
    flushSync(() => runButton?.click());
    await vi.waitFor(() => expect(rendered.textContent).toContain('1 rows'));
    Array.from(rendered.querySelectorAll('tbody tr'))[0]?.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true }),
    );

    expect(onSelectSpanRef).not.toHaveBeenCalled();
  });
});

/** Mounts one local SQL panel for interaction assertions. */
function renderPanel(props: Parameters<typeof TraceSqlPanel>[0]): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => root?.render(<TraceSqlPanel {...props} />));
  return container;
}

/** Minimal executor double for panel behavior. */
class PanelSqlExecutor implements TraceSqlExecutor {
  resultTable: Readonly<arrow.Table> = arrow.tableFromArrays({ value: [1] });

  async replaceTables(
    _tables: readonly TraceSqlArrowTable[],
    _options: TraceSqlExecutorReplaceOptions,
  ): Promise<void> {}

  async executeSelect(
    _sql: string,
    _options: TraceSqlExecutorQueryOptions,
  ): Promise<Readonly<arrow.Table>> {
    return this.resultTable;
  }

  async dispose(): Promise<void> {}
}
