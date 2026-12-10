import { describe, expect, it } from 'vitest';

import { buildSyntheticArrowTraceFixture } from './test-stubs/synthetic-arrow-trace';
import { buildTraceDatasetFromReadyTraceChunks } from './trace-chunk-graph-assembler';
import {
  applyTraceDatasetProcessOrder,
  buildTraceProcessHierarchyRootMap,
  extendTraceProcessOrder,
  haveSameTraceProcessOwners,
  moveTraceProcessOrder,
  reconcileTraceProcessOrder,
} from './trace-process-order';

describe('trace process ordering', () => {
  it('preserves preferred tracks and appends newly discovered source processes', () => {
    const processes = [
      { processId: 'first', rankNum: 0 },
      { processId: 'second', rankNum: 1 },
      { processId: 'new', rankNum: 2 },
    ];

    expect(reconcileTraceProcessOrder(processes, ['second', 'first'])).toEqual([
      'second',
      'first',
      'new',
    ]);
    expect(reconcileTraceProcessOrder(processes, ['missing', 'second', 'second'])).toEqual([
      'second',
      'first',
      'new',
    ]);
  });

  it('retains absent session preferences until their process tracks appear again', () => {
    const visibleProcesses = [
      { processId: 'first', rankNum: 0 },
      { processId: 'new', rankNum: 1 },
    ];

    expect(extendTraceProcessOrder(visibleProcesses, ['missing', 'first'])).toEqual([
      'missing',
      'first',
      'new',
    ]);
    expect(reconcileTraceProcessOrder(visibleProcesses, ['missing', 'first', 'new'])).toEqual([
      'first',
      'new',
    ]);
    expect(
      reconcileTraceProcessOrder(
        [
          { processId: 'first', rankNum: 0 },
          { processId: 'missing', rankNum: 1 },
          { processId: 'new', rankNum: 2 },
        ],
        ['missing', 'first', 'new'],
      ),
    ).toEqual(['missing', 'first', 'new']);
  });

  it('reorders only visible tracks while retaining temporarily absent preference slots', () => {
    const processes = [
      { processId: 'first', rankNum: 0 },
      { processId: 'second', rankNum: 1 },
    ];

    expect(
      extendTraceProcessOrder(processes, ['missing', 'first', 'second'], ['second', 'first']),
    ).toEqual(['missing', 'second', 'first']);
    expect(
      extendTraceProcessOrder(processes, ['first', 'missing', 'second'], ['second', 'first']),
    ).toEqual(['second', 'missing', 'first']);
  });

  it('deduplicates session preferences while appending and reordering newly visible tracks', () => {
    const processes = [
      { processId: 'first', rankNum: 0 },
      { processId: 'new', rankNum: 1 },
    ];

    expect(
      extendTraceProcessOrder(processes, ['missing', 'first', 'missing'], ['new', 'new', 'first']),
    ).toEqual(['missing', 'new', 'first']);
  });

  it('treats the shallowest available track as its hierarchy root', () => {
    const processes = [
      { processId: 'first', rankNum: 0, userData: { depth: 1 } },
      { processId: 'second', rankNum: 1, userData: { depth: 2 } },
      { processId: 'third', rankNum: 2, userData: { depth: 3 } },
    ];

    expect(Array.from(buildTraceProcessHierarchyRootMap(processes))).toEqual([
      ['first', 'first'],
      ['second', 'first'],
      ['third', 'first'],
    ]);
  });

  it('groups explicit process hierarchies before resolving descendant drag targets', () => {
    const processes = [
      {
        processId: 'parent-a',
        rankNum: 0,
        userData: { depth: 0, processRole: 'role-a' },
      },
      {
        processId: 'parent-b',
        rankNum: 1,
        userData: { depth: 0, processRole: 'role-b' },
      },
      {
        processId: 'child-a',
        rankNum: 2,
        userData: { depth: 1, processRole: 'role-a' },
      },
      {
        processId: 'child-b',
        rankNum: 3,
        userData: { depth: 1, processRole: 'role-b' },
      },
    ];

    expect(reconcileTraceProcessOrder(processes)).toEqual([
      'parent-a',
      'child-a',
      'parent-b',
      'child-b',
    ]);
    expect(buildTraceProcessHierarchyRootMap(processes).get('child-a')).toBe('parent-a');
    expect(buildTraceProcessHierarchyRootMap(processes).get('child-b')).toBe('parent-b');
    expect(moveTraceProcessOrder(processes, [], 'child-b', 'child-a')).toEqual([
      'parent-b',
      'child-b',
      'parent-a',
      'child-a',
    ]);
  });

  it('keeps depthless role roots and their descendants together when moving tracks', () => {
    const processes = [
      { processId: 'parent-a', rankNum: 0, userData: { processRole: 'role-a' } },
      { processId: 'parent-b', rankNum: 1, userData: { processRole: 'role-b' } },
      { processId: 'child-a', rankNum: 2, userData: { depth: 1, processRole: 'role-a' } },
      { processId: 'grandchild-a', rankNum: 3, userData: { depth: 2, processRole: 'role-a' } },
      { processId: 'child-b', rankNum: 4, userData: { depth: 1, processRole: 'role-b' } },
    ];

    expect(reconcileTraceProcessOrder(processes)).toEqual([
      'parent-a',
      'child-a',
      'grandchild-a',
      'parent-b',
      'child-b',
    ]);
    expect(Array.from(buildTraceProcessHierarchyRootMap(processes))).toEqual([
      ['parent-a', 'parent-a'],
      ['child-a', 'parent-a'],
      ['grandchild-a', 'parent-a'],
      ['parent-b', 'parent-b'],
      ['child-b', 'parent-b'],
    ]);
    expect(moveTraceProcessOrder(processes, [], 'parent-a', 'parent-b')).toEqual([
      'parent-b',
      'child-b',
      'parent-a',
      'child-a',
      'grandchild-a',
    ]);
    expect(moveTraceProcessOrder(processes, [], 'child-a', 'child-b')).toEqual([
      'parent-b',
      'child-b',
      'parent-a',
      'child-a',
      'grandchild-a',
    ]);
  });

  it('moves a parent and its contiguous hierarchy descendants together', () => {
    const processes = [
      { processId: 'parent', rankNum: 0, userData: { depth: 0 } },
      { processId: 'child', rankNum: 1, userData: { depth: 1 } },
      { processId: 'grandchild', rankNum: 2, userData: { depth: 2 } },
      { processId: 'sibling', rankNum: 3, userData: { depth: 0 } },
      { processId: 'last', rankNum: 4, userData: { depth: 0 } },
    ];

    expect(moveTraceProcessOrder(processes, [], 'parent', 'sibling')).toEqual([
      'sibling',
      'parent',
      'child',
      'grandchild',
      'last',
    ]);
    expect(moveTraceProcessOrder(processes, [], 'parent', 'child')).toEqual([
      'parent',
      'child',
      'grandchild',
      'sibling',
      'last',
    ]);
  });

  it('anchors upward hierarchy moves before the entire destination parent group', () => {
    const processes = [
      { processId: 'parent-a', rankNum: 0, userData: { depth: 0 } },
      { processId: 'child-a', rankNum: 1, userData: { depth: 1 } },
      { processId: 'parent-b', rankNum: 2, userData: { depth: 0 } },
      { processId: 'child-b', rankNum: 3, userData: { depth: 1 } },
    ];

    expect(moveTraceProcessOrder(processes, [], 'parent-b', 'child-a')).toEqual([
      'parent-b',
      'child-b',
      'parent-a',
      'child-a',
    ]);
  });

  it('moves a dragged descendant together with its entire root hierarchy', () => {
    const processes = [
      { processId: 'parent-a', rankNum: 0, userData: { depth: 0 } },
      { processId: 'child-a', rankNum: 1, userData: { depth: 1 } },
      { processId: 'grandchild-a', rankNum: 2, userData: { depth: 2 } },
      { processId: 'parent-b', rankNum: 3, userData: { depth: 0 } },
      { processId: 'child-b', rankNum: 4, userData: { depth: 1 } },
    ];

    expect(moveTraceProcessOrder(processes, [], 'grandchild-a', 'child-b')).toEqual([
      'parent-b',
      'child-b',
      'parent-a',
      'child-a',
      'grandchild-a',
    ]);
    expect(moveTraceProcessOrder(processes, [], 'child-a', 'parent-a')).toEqual([
      'parent-a',
      'child-a',
      'grandchild-a',
      'parent-b',
      'child-b',
    ]);
  });

  it('changes only visual process metadata and retains every canonical Arrow and ref owner', () => {
    const fixture = buildSyntheticArrowTraceFixture({
      identityKey: 'trace-process-order',
      processCount: 3,
      rowCount: 9,
    });
    const dataset = buildTraceDatasetFromReadyTraceChunks({
      name: 'trace-process-order',
      ...fixture.materializationInputs,
    });
    const sourceProcessIds = dataset.processes.map((process) => process.processId);
    const preferredProcessIds = [sourceProcessIds[2]!, sourceProcessIds[0]!, sourceProcessIds[1]!];

    const orderedDataset = applyTraceDatasetProcessOrder(dataset, preferredProcessIds);

    expect(orderedDataset.processes.map((process) => process.processId)).toEqual(sourceProcessIds);
    expect(orderedDataset.processes.map((process) => process.rankNum)).toEqual(
      dataset.processes.map((process) => process.rankNum),
    );
    expect(
      orderedDataset.processes
        .toSorted(
          (left, right) =>
            (left.processOrder ?? left.rankNum) - (right.processOrder ?? right.rankNum),
        )
        .map((process) => process.processId),
    ).toEqual(preferredProcessIds);
    expect(orderedDataset.revision).toBe(dataset.revision + 1);
    expect(orderedDataset.chunks).toBe(dataset.chunks);
    expect(orderedDataset.ownerRefSnapshot).toBe(dataset.ownerRefSnapshot);
    expect(orderedDataset.processSpanTableMap).toBe(dataset.processSpanTableMap);
    expect(orderedDataset.crossProcessDependencyTable).toBe(dataset.crossProcessDependencyTable);
    expect(haveSameTraceProcessOwners(dataset.processes, orderedDataset.processes)).toBe(true);
    expect(applyTraceDatasetProcessOrder(orderedDataset, preferredProcessIds)).toBe(orderedDataset);
  });

  it('rejects owner changes while accepting process-order-only metadata changes', () => {
    const userData = { depth: 0 };
    const previousProcesses = [{ processId: 'worker', rankNum: 0, userData, processOrder: 0 }];

    expect(
      haveSameTraceProcessOwners(previousProcesses, [
        { processId: 'worker', rankNum: 0, userData, processOrder: 3 },
      ]),
    ).toBe(true);
    expect(
      haveSameTraceProcessOwners(previousProcesses, [
        { processId: 'worker', rankNum: 1, userData, processOrder: 3 },
      ]),
    ).toBe(false);
    expect(
      haveSameTraceProcessOwners(previousProcesses, [
        { processId: 'worker', rankNum: 0, userData: { depth: 0 }, processOrder: 3 },
      ]),
    ).toBe(false);
  });
});
