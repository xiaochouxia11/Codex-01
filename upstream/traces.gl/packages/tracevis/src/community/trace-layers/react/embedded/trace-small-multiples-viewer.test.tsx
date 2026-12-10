import React, { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TraceSmallMultiplesViewer } from './trace-small-multiples-viewer';

import type { EmbeddedTraceContext, TraceEngine } from '../../trace';
import type { TraceSmallMultiplesController } from '../../trace';
import type { TraceSmallMultiplesViewerItem } from './trace-small-multiples-viewer';
import type { Root } from 'react-dom/client';

const embeddedViewerRenderState = vi.hoisted(() => ({
  count: 0,
  reactConfigByTitle: new Map<string, unknown>(),
}));

vi.mock('./embedded-trace-viewer', () => ({
  EmbeddedTraceViewer: ({
    title,
    reactConfig,
    onControllerChange,
  }: {
    readonly title: string;
    readonly reactConfig?: unknown;
    readonly onControllerChange?: (controller: unknown | null) => void;
  }) => {
    embeddedViewerRenderState.count += 1;
    embeddedViewerRenderState.reactConfigByTitle.set(title, reactConfig);
    React.useEffect(() => {
      const context = createEmbeddedContext(0, 1);
      const controller = {
        title,
        fitTimeWindow: () => ({ ok: true, context }),
        getContext: () => context,
        subscribe: () => () => undefined,
      };
      onControllerChange?.(controller);
      return () => onControllerChange?.(null);
    }, [onControllerChange, title]);
    return <div data-testid="embedded-trace-viewer">{title}</div>;
  },
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) {
    flushSync(() => root?.unmount());
  }
  container?.remove();
  root = null;
  container = null;
});

describe('TraceSmallMultiplesViewer', () => {
  it('survives strict effect replay and publishes interactive coordinator settings', async () => {
    embeddedViewerRenderState.count = 0;
    embeddedViewerRenderState.reactConfigByTitle.clear();
    const onControllerChange = vi.fn();
    const onPrimaryControllerChange = vi.fn();
    const items = [
      createItem('baseline', 'Baseline', 0, 10),
      createItem('candidate-a', 'Candidate A', 100, 120),
      createItem('candidate-b', 'Candidate B', 200, 230),
    ];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <StrictMode>
          <TraceSmallMultiplesViewer
            items={items}
            host={{ displayMode: 'inline' }}
            availableWidthPx={800}
            minCellWidthPx={360}
            themeMode="dark"
            onControllerChange={onControllerChange}
            onPrimaryControllerChange={onPrimaryControllerChange}
          />
        </StrictMode>,
      );
    });

    expect(container.querySelectorAll('[data-testid="embedded-trace-viewer"]')).toHaveLength(3);
    expect(container.querySelector('[data-testid="trace-small-multiples-viewer"]')).toMatchObject({
      dataset: expect.objectContaining({ theme: 'dark' }),
      className: expect.stringContaining('dark'),
    });
    expect(container.querySelector('[data-trace-id="candidate-b"]')).toMatchObject({
      dataset: expect.objectContaining({ gridRow: '1', gridColumn: '0' }),
    });
    const controller = onControllerChange.mock.calls[0]?.[0] as TraceSmallMultiplesController;
    expect(controller.getSnapshot()).toMatchObject({
      alignmentMode: 'starts',
      synchronizeViewports: true,
    });
    expect(onPrimaryControllerChange).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Baseline' }),
    );
    const initialEmbeddedViewerRenderCount = embeddedViewerRenderState.count;

    const alignment = container.querySelector<HTMLSelectElement>(
      '[aria-label="Small-multiples alignment"]',
    )!;
    alignment.value = 'bounds';
    flushSync(() => alignment.dispatchEvent(new Event('change', { bubbles: true })));
    expect(controller.getSnapshot().alignmentMode).toBe('bounds');
    expect(embeddedViewerRenderState.count).toBe(initialEmbeddedViewerRenderCount);

    const synchronize = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    flushSync(() => synchronize.click());
    expect(controller.getSnapshot().synchronizeViewports).toBe(false);
    expect(embeddedViewerRenderState.count).toBe(initialEmbeddedViewerRenderCount);

    flushSync(() =>
      container
        ?.querySelector('[data-trace-id="candidate-b"]')
        ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })),
    );
    expect(controller.getSnapshot().activeTraceId).toBe('candidate-b');
    expect(embeddedViewerRenderState.count).toBe(initialEmbeddedViewerRenderCount);

    flushSync(() => root?.unmount());
    root = null;
    expect(onControllerChange).toHaveBeenLastCalledWith(null);
    expect(onPrimaryControllerChange).toHaveBeenLastCalledWith(null);
    await Promise.resolve();
    expect(() => controller.subscribe(() => undefined)).toThrow('disposed');
  });

  it('applies primary-only viewer configuration without duplicating it across cards', () => {
    embeddedViewerRenderState.reactConfigByTitle.clear();
    const sharedReactConfig = { hideHelpWidgetTrigger: true };
    const primaryReactConfig = { ...sharedReactConfig, showDefaultWidgets: false };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <TraceSmallMultiplesViewer
          items={[
            createItem('baseline', 'Baseline', 0, 10),
            createItem('candidate-a', 'Candidate A', 100, 120),
            createItem('candidate-b', 'Candidate B', 200, 230),
          ]}
          host={{ displayMode: 'inline' }}
          reactConfig={sharedReactConfig}
          primaryReactConfig={primaryReactConfig}
          availableWidthPx={800}
        />,
      );
    });

    expect(embeddedViewerRenderState.reactConfigByTitle.get('Baseline')).toBe(primaryReactConfig);
    expect(embeddedViewerRenderState.reactConfigByTitle.get('Candidate A')).toBe(sharedReactConfig);
    expect(embeddedViewerRenderState.reactConfigByTitle.get('Candidate B')).toBe(sharedReactConfig);
  });

  it('updates coordinator bounds when a stable engine publishes a graph replacement', () => {
    const onControllerChange = vi.fn();
    const fixture = createMutableItemFixture('baseline', 'Baseline', 0, 10);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <TraceSmallMultiplesViewer
          items={[fixture.item]}
          host={{ displayMode: 'inline' }}
          availableWidthPx={800}
          onControllerChange={onControllerChange}
        />,
      );
    });

    const controller = onControllerChange.mock.calls[0]?.[0] as TraceSmallMultiplesController;
    expect(controller.getSnapshot().traces[0]).toMatchObject({ minTimeMs: 0, maxTimeMs: 10 });

    flushSync(() => fixture.replaceBounds(100, 140));

    expect(controller.getSnapshot().traces[0]).toMatchObject({ minTimeMs: 100, maxTimeMs: 140 });
  });
});

function createItem(
  id: string,
  label: string,
  minTimeMs: number,
  maxTimeMs: number,
): TraceSmallMultiplesViewerItem {
  return {
    id,
    label,
    sourceKind: 'test',
    engine: {
      getSnapshot: () => ({ primaryTraceGraph: { minTimeMs, maxTimeMs } }),
      subscribe: () => () => undefined,
    } as unknown as TraceEngine,
  };
}

/** Creates one stable engine fixture that can publish immutable graph-bound replacements. */
function createMutableItemFixture(
  id: string,
  label: string,
  initialMinTimeMs: number,
  initialMaxTimeMs: number,
) {
  let primaryTraceGraph = { minTimeMs: initialMinTimeMs, maxTimeMs: initialMaxTimeMs };
  const listeners = new Set<() => void>();
  const engine = {
    getSnapshot: () => ({ primaryTraceGraph }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as TraceEngine;
  return {
    item: { id, label, sourceKind: 'test', engine } satisfies TraceSmallMultiplesViewerItem,
    replaceBounds: (minTimeMs: number, maxTimeMs: number) => {
      primaryTraceGraph = { minTimeMs, maxTimeMs };
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

/** Creates the bounded context exposed by the embedded-viewer test double. */
function createEmbeddedContext(startTimeMs: number, endTimeMs: number): EmbeddedTraceContext {
  return {
    version: 1,
    sourceKind: 'test',
    engineRevision: 1,
    selectedSpanCount: 0,
    selectedSpans: [],
    selectedSpansTruncated: false,
    visibleTimeWindow: { startTimeMs, endTimeMs },
    displayedProcessCount: 1,
    totalProcessCount: 1,
  };
}
