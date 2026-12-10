import { describe, expect, it } from 'vitest';

import { buildJSONTrace } from '../ingestion/json-trace';
import { TraceGraph } from './trace-graph';
import {
  createDatasetRuntimeTraceGraphForTest,
  createTraceDatasetFromJSONTraceForTest,
} from './trace-graph-test-fixtures';
import { encodeProcessThreadRef } from './trace-id-encoder';
import { TraceOwnerRefRegistry } from './trace-owner-ref-registry';
import { brand } from './trace-types';

import type { ArrowTraceProcessMetadata } from '../ingestion/arrow-trace';
import type { TraceDataset } from '../trace-dataset';
import type { TraceThreadId } from './trace-types';

function createTestTraceGraph(
  traceDataset: TraceDataset,
  options?: Parameters<typeof createDatasetRuntimeTraceGraphForTest>[1],
): TraceGraph {
  return createDatasetRuntimeTraceGraphForTest(traceDataset, options);
}

describe('TraceOwnerRefRegistry', () => {
  it('advances process topology only when owner membership or ordering metadata changes', () => {
    const registry = new TraceOwnerRefRegistry();
    const processId = brand<'rank', string>('process/a');
    const threadId = brand<'stream', string>('process/a/thread/a');

    expect(registry.processTopologyGeneration).toBe(0);
    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A',
      stepNum: 0,
    });
    expect(registry.processTopologyGeneration).toBe(1);

    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A',
      processOrder: 7,
      stepNum: 0,
    });
    registry.upsertThread({
      type: 'trace-thread',
      processId,
      threadId,
      name: 'Thread A',
    });
    expect(registry.processTopologyGeneration).toBe(2);
    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A',
      processOrder: 7,
      stepNum: 0,
    });
    expect(registry.processTopologyGeneration).toBe(2);

    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A root',
      processOrder: 7,
      stepNum: 0,
      userData: { depth: 0, root: true },
    });
    expect(registry.processTopologyGeneration).toBe(3);
    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A root',
      processOrder: 7,
      stepNum: 0,
      userData: { depth: 0, root: true },
    });
    expect(registry.processTopologyGeneration).toBe(3);

    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A root',
      processOrder: 7,
      stepNum: 0,
      userData: { depth: 1, root: true },
    });
    expect(registry.processTopologyGeneration).toBe(4);
    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A root',
      processOrder: 7,
      rankNum: 8,
      stepNum: 0,
      userData: { depth: 1, root: true },
    });
    expect(registry.processTopologyGeneration).toBe(5);
    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A root',
      processOrder: 7,
      stepNum: 0,
      userData: { depth: 1, root: true },
    });
    expect(registry.processTopologyGeneration).toBe(5);
    expect(registry.getOwnerProcessSnapshots()[0]?.sourceRankNum).toBe(8);
    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A root',
      processOrder: 0,
      rankNum: 8,
      stepNum: 0,
      userData: { depth: 1, root: true },
    });
    expect(registry.processTopologyGeneration).toBe(6);

    registry.upsertProcess({
      type: 'trace-process',
      processId: brand<'rank', string>('process/b'),
      name: 'Process B',
      stepNum: 0,
    });
    expect(registry.processTopologyGeneration).toBe(7);
  });

  it('captures immutable owner metadata and canonical refs together in one registry snapshot', () => {
    const registry = new TraceOwnerRefRegistry();
    const processId = brand<'rank', string>('process/a');
    const threadId = brand<'stream', string>('process/a/thread/a');
    const processRef = registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A',
      processOrder: 4,
      stepNum: 0,
      tags: ['original'],
    });
    const threadRef = registry.upsertThread({
      type: 'trace-thread',
      processId,
      threadId,
      name: 'Thread A',
      isSyntheticName: true,
    });

    const { ownerRefSnapshot, ownerProcesses } = registry.createSnapshotWithOwnerProcesses();
    const originalOwnerProcesses = registry.getOwnerProcessSnapshots();
    registry.upsertProcess({
      type: 'trace-process',
      processId,
      name: 'Process A updated',
      stepNum: 0,
      tags: ['updated'],
    });
    registry.upsertThread({
      type: 'trace-thread',
      processId,
      threadId,
      name: 'Thread A updated',
      isSyntheticName: false,
    });

    expect(ownerRefSnapshot.processRefs).toEqual([processRef]);
    expect(ownerRefSnapshot.threadRefs).toEqual([threadRef]);
    expect(ownerRefSnapshot.processIdsByIndex).toEqual([processId]);
    expect(ownerRefSnapshot.threadRefsByProcessRef.get(processRef)).toEqual([threadRef]);
    expect(ownerProcesses).toEqual([
      expect.objectContaining({
        processId,
        rankNum: 0,
        name: 'Process A',
        processOrder: 4,
        tags: ['original'],
        threads: [expect.objectContaining({ threadId, name: 'Thread A', isSyntheticName: true })],
      }),
    ]);
    expect(ownerProcesses[0]?.threadMap[threadId]?.name).toBe('Thread A');
    expect(ownerProcesses[0]?.threadMap[threadId]?.isSyntheticName).toBe(true);
    expect(originalOwnerProcesses[0]?.threads[0]?.isSyntheticName).toBe(true);
    expect(registry.getOwnerProcessSnapshots()[0]?.threads[0]?.isSyntheticName).toBe(false);
    expect(
      registry.createSnapshotWithOwnerProcesses().ownerProcesses[0]?.threadMap[threadId]
        ?.isSyntheticName,
    ).toBe(false);
  });

  it('preserves owner refs while appending owners and allows TraceGraph to reuse the snapshot', () => {
    const processAId = brand<'rank', string>('process/a');
    const processBId = brand<'rank', string>('process/b');
    const threadAId = brand<'stream', string>('process/a/thread/a');
    const threadBId = brand<'stream', string>('process/b/thread/b');
    const registry = new TraceOwnerRefRegistry();

    const processARef = registry.upsertProcess({
      type: 'trace-process',
      processId: processAId,
      name: 'Process A',
      stepNum: 0,
    });
    const threadARef = registry.upsertThread({
      type: 'trace-thread',
      processId: processAId,
      threadId: threadAId,
      name: 'Thread A',
    });
    const firstSnapshot = registry.createSnapshot();

    registry.upsertProcess({
      type: 'trace-process',
      processId: processAId,
      name: 'Process A updated',
      processOrder: 4,
      stepNum: 0,
    });
    registry.upsertProcess({
      type: 'trace-process',
      processId: processBId,
      name: 'Process B',
      processOrder: 0,
      stepNum: 0,
    });
    const threadBRef = registry.upsertThread({
      type: 'trace-thread',
      processId: processBId,
      threadId: threadBId,
      name: 'Thread B',
    });
    const secondSnapshot = registry.createSnapshot();
    const ownerProcesses = registry.getOwnerProcessSnapshots();
    const processes = ownerProcesses.map((process): ArrowTraceProcessMetadata => ({
      ...process,
      threads: [...process.threads],
      threadMap: { ...process.threadMap },
      instants: [],
      instantMap: {},
      threadInstantMap: {},
      counters: [],
      counterMap: {},
      threadCounterMap: {},
      remoteDependencies: [],
    }));
    const emptyTraceDataset = createTraceDatasetFromJSONTraceForTest(
      buildJSONTrace([], [], { name: 'owner-ref-registry-test' }),
    );
    const traceDataset = {
      ...emptyTraceDataset,
      processes,
      ownerRefSnapshot: secondSnapshot,
      stats: {
        ...emptyTraceDataset.stats,
        processCount: processes.length,
        threadCount: processes.reduce((count, process) => count + process.threads.length, 0),
      },
    } satisfies TraceDataset;
    const traceGraph = createTestTraceGraph(traceDataset);

    expect(firstSnapshot.processRefById.get(processAId)).toBe(processARef);
    expect(firstSnapshot.threadRefById.get(threadAId)).toBe(threadARef);
    expect(secondSnapshot.processRefById.get(processAId)).toBe(processARef);
    expect(secondSnapshot.threadRefById.get(threadAId)).toBe(threadARef);
    expect(secondSnapshot.processRefById.get(processBId)).not.toBe(processARef);
    expect(secondSnapshot.threadRefById.get(threadBId)).toBe(threadBRef);
    expect(ownerProcesses.map((process) => process.rankNum)).toEqual([0, 1]);
    expect(ownerProcesses.map((process) => process.name)).toEqual([
      'Process A updated',
      'Process B',
    ]);
    expect(traceDataset.ownerRefSnapshot.processIdsByIndex).toEqual([processAId, processBId]);
    expect(traceGraph.getProcessRefs()).toEqual(secondSnapshot.processRefs);
    expect(traceGraph.getThreadRefs()).toEqual(secondSnapshot.threadRefs);
  });

  it('keeps duplicate ingestion thread ids distinct across processes', () => {
    const processAId = brand<'rank', string>('process/a');
    const processBId = brand<'rank', string>('process/b');
    const sharedThreadId = brand<'stream', string>('shared-thread');
    const registry = new TraceOwnerRefRegistry();

    const processARef = registry.upsertProcess({
      type: 'trace-process',
      processId: processAId,
      name: 'Process A',
      stepNum: 0,
    });
    const processBRef = registry.upsertProcess({
      type: 'trace-process',
      processId: processBId,
      name: 'Process B',
      stepNum: 0,
    });
    const threadARef = registry.upsertThread({
      type: 'trace-thread',
      processId: processAId,
      threadId: sharedThreadId as TraceThreadId,
      name: 'Thread A',
    });
    const threadBRef = registry.upsertThread({
      type: 'trace-thread',
      processId: processBId,
      threadId: sharedThreadId as TraceThreadId,
      name: 'Thread B',
    });
    const snapshot = registry.createSnapshot();

    expect(threadARef).not.toBe(threadBRef);
    expect(snapshot.threadRefsByProcessRef.get(processARef)).toEqual([threadARef]);
    expect(snapshot.threadRefsByProcessRef.get(processBRef)).toEqual([threadBRef]);
    expect(snapshot.threadIdByRef.get(threadARef)).toBe(sharedThreadId);
    expect(snapshot.threadIdByRef.get(threadBRef)).toBe(sharedThreadId);
  });

  it('preserves process-local thread slots when registrations arrive out of process order', () => {
    const registry = new TraceOwnerRefRegistry();
    const processIds = ['process/a', 'process/b', 'process/c'].map((processId) =>
      brand<'rank', string>(processId),
    );
    const processRefs = processIds.map((processId, processIndex) =>
      registry.upsertProcess({
        type: 'trace-process',
        processId,
        name: `Process ${processIndex}`,
        stepNum: 0,
      }),
    );
    const sharedThreadId = brand<'stream', string>('shared-thread');
    const secondThreadId = brand<'stream', string>('second-thread');
    const registrations = [
      [processIds[2]!, sharedThreadId],
      [processIds[0]!, sharedThreadId],
      [processIds[2]!, secondThreadId],
      [processIds[1]!, sharedThreadId],
    ] as const;
    const threadRefs = registrations.map(([processId, threadId], threadIndex) =>
      registry.upsertThread({
        type: 'trace-thread',
        processId,
        threadId,
        name: `Thread ${threadIndex}`,
      }),
    );
    const snapshot = registry.createSnapshot();

    expect(threadRefs).toEqual([
      encodeProcessThreadRef(2, 0),
      encodeProcessThreadRef(0, 0),
      encodeProcessThreadRef(2, 1),
      encodeProcessThreadRef(1, 0),
    ]);
    expect(snapshot.threadRefsByProcessRef.get(processRefs[0]!)).toEqual([threadRefs[1]]);
    expect(snapshot.threadRefsByProcessRef.get(processRefs[1]!)).toEqual([threadRefs[3]]);
    expect(snapshot.threadRefsByProcessRef.get(processRefs[2]!)).toEqual([
      threadRefs[0],
      threadRefs[2],
    ]);
  });
});
