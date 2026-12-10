import { describe, expect, it, vi } from 'vitest';

import { CommandManager } from '../panels/lib/commands/command-manager';
import { registerTracevisInvestigationAutomationCommands } from './tracevis-investigation-automation';

import type { EmbeddedTraceController, TraceAnalysisSessionSnapshot } from '../trace-layers/trace';

describe('traces.gl investigation automation provider', () => {
  it('registers strict bounded evidence and durable session commands', async () => {
    const manager = new CommandManager();
    const investigateSpanDossier = vi.fn(() => ({ ok: true, dossier: {}, context: {} }));
    const session = createSession();
    const cleanup = registerTracevisInvestigationAutomationCommands({
      manager,
      getController: () => ({ investigateSpanDossier }) as unknown as EmbeddedTraceController,
      startAnalysis: vi.fn(() => session),
      getAnalysisStatus: vi.fn(() => session),
    });

    expect(manager.listCommands({ exposure: 'automation' }).map(({ id }) => id)).toEqual([
      'tracevis.trace.investigateSpan',
      'tracevis.trace.followEvidence',
      'tracevis.trace.startAnalysis',
      'tracevis.trace.getAnalysisStatus',
    ]);
    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.investigateSpan',
        { maxDepth: 4, includePeerComparison: true },
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(investigateSpanDossier).toHaveBeenCalledWith({
      maxDepth: 4,
      includePeerComparison: true,
    });
    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.startAnalysis',
        { maxDepth: 3 },
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({ sessionId: 'analysis_1' });
    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.getAnalysisStatus',
        { sessionId: 'analysis_1' },
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({ sessionId: 'analysis_1' });

    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.investigateSpan',
        { maxDepth: 9 },
        { exposure: 'automation' },
      ),
    ).resolves.toBeInstanceOf(Error);
    cleanup();
    cleanup();
    expect(manager.listCommands({ exposure: 'automation' })).toEqual([]);
  });

  it('fails safely when the mounted controller lacks investigation support', async () => {
    const manager = new CommandManager();
    registerTracevisInvestigationAutomationCommands({
      manager,
      getController: () => null,
      startAnalysis: () => new Error('not ready'),
      getAnalysisStatus: () => new Error('missing'),
    });

    await expect(
      manager.executeCommandAsync('tracevis.trace.investigateSpan', {}, { exposure: 'automation' }),
    ).resolves.toBeInstanceOf(Error);
  });

  it('follows only an explicitly requested exact graph-bound evidence relationship', async () => {
    const manager = new CommandManager();
    const focusSpan = vi.fn(() => ({ ok: true, context: {} }));
    const investigateSpan = vi.fn(() => ({
      ok: true as const,
      context: {},
      evidence: {
        parent: { spanId: 'parent', spanSelector: 'revision:parent' },
        children: [{ spanId: 'child', spanSelector: 'revision:child' }],
        incomingDependencies: [
          {
            dependencyId: 'edge-1',
            peerSpan: { spanId: 'upstream', spanSelector: 'revision:upstream' },
          },
        ],
        outgoingDependencies: [],
      },
    }));
    registerTracevisInvestigationAutomationCommands({
      manager,
      getController: () => ({ investigateSpan, focusSpan }) as unknown as EmbeddedTraceController,
      startAnalysis: () => createSession(),
      getAnalysisStatus: () => createSession(),
    });

    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.followEvidence',
        { relationship: 'incoming_dependency', dependencyId: 'edge-1' },
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(focusSpan).toHaveBeenCalledWith('upstream', 'revision:upstream');

    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.followEvidence',
        { relationship: 'incoming_dependency', dependencyId: 'missing' },
        { exposure: 'automation' },
      ),
    ).resolves.toBeInstanceOf(Error);
    expect(focusSpan).toHaveBeenCalledTimes(1);

    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.followEvidence',
        { relationship: 'child', dependencyId: 'edge-1' },
        { exposure: 'automation' },
      ),
    ).resolves.toBeInstanceOf(Error);
  });

  it('preserves the authoritative default evidence budget while following child indices', async () => {
    const manager = new CommandManager();
    const focusSpan = vi.fn(() => ({ ok: true, context: {} }));
    const investigateSpan = vi.fn((options: { dependencyLimit?: number }) => ({
      ok: true as const,
      context: {},
      evidence: {
        parent: undefined,
        children:
          options.dependencyLimit === 20
            ? [{ spanId: 'unexpected-long-child', spanSelector: 'revision:unexpected' }]
            : [{ spanId: 'visible-child', spanSelector: 'revision:visible' }],
        incomingDependencies: [],
        outgoingDependencies: [],
      },
    }));
    registerTracevisInvestigationAutomationCommands({
      manager,
      getController: () => ({ investigateSpan, focusSpan }) as unknown as EmbeddedTraceController,
      startAnalysis: () => createSession(),
      getAnalysisStatus: () => createSession(),
    });

    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.followEvidence',
        { relationship: 'child', index: 0 },
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({ ok: true });

    expect(investigateSpan).toHaveBeenCalledWith({ includePeerComparison: false });
    expect(focusSpan).toHaveBeenCalledWith('visible-child', 'revision:visible');
  });

  it('preserves an explicitly requested bounded evidence budget and validates its range', async () => {
    const manager = new CommandManager();
    const focusSpan = vi.fn(() => ({ ok: true, context: {} }));
    const investigateSpan = vi.fn(({ dependencyLimit }: { dependencyLimit?: number }) => ({
      ok: true as const,
      context: {},
      evidence: {
        parent: undefined,
        children:
          dependencyLimit === 3
            ? [{ spanId: 'three-edge-child', spanSelector: 'revision:three' }]
            : [{ spanId: 'different-child', spanSelector: 'revision:different' }],
        incomingDependencies: [],
        outgoingDependencies: [],
      },
    }));
    registerTracevisInvestigationAutomationCommands({
      manager,
      getController: () => ({ investigateSpan, focusSpan }) as unknown as EmbeddedTraceController,
      startAnalysis: () => createSession(),
      getAnalysisStatus: () => createSession(),
    });

    await expect(
      manager.executeCommandAsync(
        'tracevis.trace.followEvidence',
        { relationship: 'child', index: 0, dependencyLimit: 3 },
        { exposure: 'automation' },
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(investigateSpan).toHaveBeenCalledWith({
      dependencyLimit: 3,
      includePeerComparison: false,
    });
    expect(focusSpan).toHaveBeenCalledWith('three-edge-child', 'revision:three');

    for (const dependencyLimit of [0, 21, 1.5]) {
      await expect(
        manager.executeCommandAsync(
          'tracevis.trace.followEvidence',
          { relationship: 'child', dependencyLimit },
          { exposure: 'automation' },
        ),
      ).resolves.toBeInstanceOf(Error);
    }
    expect(investigateSpan).toHaveBeenCalledOnce();
  });
});

/** Builds one tiny immutable session fixture. */
function createSession(): TraceAnalysisSessionSnapshot {
  return {
    version: 1,
    sessionId: 'analysis_1',
    generation: 1,
    scope: { sourceKind: 'chrome-trace', engineRevision: 1, selectedSpanId: 'selected' },
    status: 'completed',
    steps: [],
    findings: [],
    actions: [],
    limitations: [],
    truncated: { steps: false, findings: false, actions: false, limitations: false },
  };
}
