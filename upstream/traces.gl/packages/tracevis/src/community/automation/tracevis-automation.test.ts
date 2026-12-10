import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { CommandManager } from '../panels/lib/commands/command-manager';
import {
  createEmbeddedTraceAutomationFacade,
  createTracevisAutomationFacade,
  registerEmbeddedTraceAutomationCommands,
  TRACEVIS_AUTOMATION_COMMAND_IDS,
} from './tracevis-automation';

import type {
  EmbeddedTraceContext,
  EmbeddedTraceController,
  EmbeddedTraceControllerResult,
} from '../trace-layers/trace';

describe('traces.gl automation facade', () => {
  it('composes app-owned providers over the shared command registry', async () => {
    const manager = new CommandManager();
    manager.registerCommand({
      id: 'host.user-only',
      do: () => 'hidden',
    });
    manager.registerCommand({
      id: 'host.echo',
      label: 'Echo value',
      exposure: 'automation',
      argsSchema: z.object({ value: z.string() }).strict(),
      do: (args) => ({ value: args?.value }),
    });
    const facade = createTracevisAutomationFacade({
      manager,
      getSnapshot: () => ({ ready: true }),
    });

    expect(facade.version).toBe(1);
    expect(facade.getSnapshot()).toEqual({ ready: true });
    expect(facade.commands.list().map(({ id }) => id)).toEqual(['host.echo']);
    await expect(facade.commands.execute('host.echo', { value: 'bounded' })).resolves.toEqual({
      value: 'bounded',
    });
    await expect(facade.commands.execute('host.echo', { value: 42 })).resolves.toBeInstanceOf(
      Error,
    );
    await expect(facade.commands.execute('host.user-only')).resolves.toBeInstanceOf(Error);
  });

  it('keeps one facade stable while mounted controllers are replaced', async () => {
    let controller: EmbeddedTraceController | null = null;
    const facade = createEmbeddedTraceAutomationFacade({ getController: () => controller });

    expect(facade.commands.list().map(({ id }) => id)).toEqual(TRACEVIS_AUTOMATION_COMMAND_IDS);
    expect(facade.getSnapshot()).toEqual({ version: 1, ready: false, context: null });
    await expect(facade.commands.execute('tracevis.trace.resetView', {})).resolves.toEqual({
      ok: false,
      error: {
        code: 'viewer_not_ready',
        message: 'Load a trace in traces.gl before executing viewer commands.',
      },
      context: null,
    });

    const first = createTestController('first');
    controller = first;
    expect(facade.getSnapshot()).toMatchObject({
      version: 1,
      ready: true,
      context: { sourceKind: 'first' },
    });

    const replacement = createTestController('replacement');
    controller = replacement;
    await expect(facade.commands.execute('tracevis.trace.resetView', {})).resolves.toMatchObject({
      ok: true,
      context: { sourceKind: 'replacement' },
    });
    expect(first.resetView).not.toHaveBeenCalled();
    expect(replacement.resetView).toHaveBeenCalledOnce();
  });

  it('unregisters the loaded-trace provider idempotently without removing host commands', () => {
    const manager = new CommandManager();
    manager.registerCommand({
      id: 'host.command',
      exposure: 'automation',
      do: () => undefined,
    });
    const cleanup = registerEmbeddedTraceAutomationCommands({
      manager,
      getController: () => null,
    });

    expect(manager.hasCommand('tracevis.trace.resetView')).toBe(true);
    cleanup();
    cleanup();

    expect(manager.hasCommand('tracevis.trace.resetView')).toBe(false);
    expect(manager.hasCommand('host.command')).toBe(true);
  });
});

/** Creates a minimal controller double for facade lifecycle tests. */
function createTestController(sourceKind: string): EmbeddedTraceController {
  const context = createTestContext(sourceKind);
  const success = (): EmbeddedTraceControllerResult => ({ ok: true, context });
  return {
    getContext: () => context,
    resetView: vi.fn(success),
  } as unknown as EmbeddedTraceController;
}

/** Creates one bounded context for facade lifecycle tests. */
function createTestContext(sourceKind: string): EmbeddedTraceContext {
  return {
    version: 1,
    sourceKind,
    engineRevision: 1,
    selectedSpanCount: 0,
    selectedSpans: [],
    selectedSpansTruncated: false,
    visibleTimeWindow: { startTimeMs: 0, endTimeMs: 1 },
    displayedProcessCount: 1,
    totalProcessCount: 1,
  };
}
