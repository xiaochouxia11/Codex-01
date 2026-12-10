import type { TraceDataset } from './trace-dataset';

/** Lightweight process metadata required for stable visual track ordering. */
export type TraceOrderableProcess = {
  /** Stable process identity; ordering must never change this value. */
  readonly processId: string;
  /** Stable ingestion slot used when no explicit visual order exists. */
  readonly rankNum: number;
  /** Optional visual position independent of the stable ingestion slot. */
  readonly processOrder?: number;
  /** Optional hierarchy metadata describing the process track. */
  readonly userData?: Readonly<Record<string, unknown>>;
};

/** Returns whether two canonical process lists differ only in their visual ordering metadata. */
export function haveSameTraceProcessOwners(
  previousProcesses: readonly TraceOrderableProcess[],
  nextProcesses: readonly TraceOrderableProcess[],
): boolean {
  if (previousProcesses === nextProcesses) {
    return true;
  }
  if (previousProcesses.length !== nextProcesses.length) {
    return false;
  }

  return previousProcesses.every((previousProcess, processIndex) => {
    const nextProcess = nextProcesses[processIndex];
    if (!nextProcess) {
      return false;
    }
    if (previousProcess === nextProcess) {
      return true;
    }

    const previousFields = Object.keys(previousProcess).filter((field) => field !== 'processOrder');
    const nextFields = Object.keys(nextProcess).filter((field) => field !== 'processOrder');
    if (previousFields.length !== nextFields.length) {
      return false;
    }

    const previousOwner = previousProcess as unknown as Readonly<Record<string, unknown>>;
    const nextOwner = nextProcess as unknown as Readonly<Record<string, unknown>>;
    return previousFields.every(
      (field) => Object.hasOwn(nextOwner, field) && previousOwner[field] === nextOwner[field],
    );
  });
}

/** Returns whether two datasets retain the same canonical span, dependency, and process owners. */
export function haveSameTraceDatasetProcessOwners(
  previousDataset: TraceDataset,
  nextDataset: TraceDataset,
): boolean {
  return (
    previousDataset === nextDataset ||
    (previousDataset.chunks === nextDataset.chunks &&
      previousDataset.spanRefs === nextDataset.spanRefs &&
      previousDataset.ownerRefSnapshot === nextDataset.ownerRefSnapshot &&
      previousDataset.processSpanTableMap === nextDataset.processSpanTableMap &&
      previousDataset.sameProcessDependencyTableMap === nextDataset.sameProcessDependencyTableMap &&
      previousDataset.crossProcessDependencyTable === nextDataset.crossProcessDependencyTable &&
      previousDataset.outgoingDependencyAdjacency === nextDataset.outgoingDependencyAdjacency &&
      previousDataset.spanRefSourcesByProcessIndex === nextDataset.spanRefSourcesByProcessIndex &&
      previousDataset.sameProcessDependencyRefSourcesByProcessIndex ===
        nextDataset.sameProcessDependencyRefSourcesByProcessIndex &&
      haveSameTraceProcessOwners(previousDataset.processes, nextDataset.processes))
  );
}

/** Returns known processes in preferred visual order, appending newly discovered processes. */
export function reconcileTraceProcessOrder(
  processes: readonly TraceOrderableProcess[],
  preferredProcessIds: readonly string[] = [],
): string[] {
  const processesById = new Map(processes.map((process) => [process.processId, process]));
  const seenProcessIds = new Set<string>();
  const orderedProcessIds: string[] = [];

  for (const processId of preferredProcessIds) {
    if (processesById.has(processId) && !seenProcessIds.has(processId)) {
      orderedProcessIds.push(processId);
      seenProcessIds.add(processId);
    }
  }

  const sourceProcesses = processes
    .map((process, sourceIndex) => ({ process, sourceIndex }))
    .sort(
      (left, right) =>
        (left.process.processOrder ?? left.process.rankNum) -
          (right.process.processOrder ?? right.process.rankNum) ||
        left.sourceIndex - right.sourceIndex,
    );
  for (const { process } of sourceProcesses) {
    if (!seenProcessIds.has(process.processId)) {
      orderedProcessIds.push(process.processId);
      seenProcessIds.add(process.processId);
    }
  }

  return groupTraceProcessHierarchies(orderedProcessIds, processesById);
}

/** Reconciles session process preferences and optionally reorders visible tracks in place. */
export function extendTraceProcessOrder(
  processes: readonly TraceOrderableProcess[],
  preferredProcessIds: readonly string[] = [],
  reorderedProcessIds?: readonly string[],
): string[] {
  const seenProcessIds = new Set<string>();
  const processOrder: string[] = [];

  for (const processId of preferredProcessIds) {
    if (!seenProcessIds.has(processId)) {
      processOrder.push(processId);
      seenProcessIds.add(processId);
    }
  }

  for (const processId of reconcileTraceProcessOrder(processes, preferredProcessIds)) {
    if (!seenProcessIds.has(processId)) {
      processOrder.push(processId);
      seenProcessIds.add(processId);
    }
  }

  if (reorderedProcessIds === undefined) {
    return processOrder;
  }

  const visibleProcessIds = new Set(processes.map((process) => process.processId));
  const reorderedVisibleProcessIds = reconcileTraceProcessOrder(processes, reorderedProcessIds);
  let reorderedProcessIndex = 0;

  return processOrder.map((processId) =>
    visibleProcessIds.has(processId)
      ? reorderedVisibleProcessIds[reorderedProcessIndex++]!
      : processId,
  );
}

/** Maps every visible process to the shallowest available root in its own hierarchy. */
export function buildTraceProcessHierarchyRootMap(
  processes: readonly TraceOrderableProcess[],
  preferredProcessIds: readonly string[] = [],
): ReadonlyMap<string, string> {
  const processesById = new Map(processes.map((process) => [process.processId, process]));
  const rootsByProcessId = new Map<string, string>();
  let activeRoot: TraceOrderableProcess | undefined;

  for (const processId of reconcileTraceProcessOrder(processes, preferredProcessIds)) {
    const process = processesById.get(processId);
    if (!process) {
      continue;
    }

    const processDepth = readTraceProcessHierarchyDepth(process);
    const activeRootDepth = activeRoot ? readTraceProcessHierarchyDepth(activeRoot) : null;
    const processHierarchyId = readTraceProcessHierarchyId(process);
    const activeRootHierarchyId = activeRoot ? readTraceProcessHierarchyId(activeRoot) : null;
    const sharesActiveRootHierarchy =
      processHierarchyId !== null && processHierarchyId === activeRootHierarchyId;

    if (
      !activeRoot ||
      processDepth === null ||
      (activeRootDepth === null && !sharesActiveRootHierarchy) ||
      (activeRootDepth !== null && processDepth <= activeRootDepth) ||
      (processHierarchyId !== null &&
        activeRootHierarchyId !== null &&
        processHierarchyId !== activeRootHierarchyId)
    ) {
      activeRoot = process;
    }

    rootsByProcessId.set(processId, activeRoot.processId);
  }

  return rootsByProcessId;
}

/** Moves a process and its contiguous hierarchy descendants to another visual track position. */
export function moveTraceProcessOrder(
  processes: readonly TraceOrderableProcess[],
  preferredProcessIds: readonly string[],
  sourceProcessId: string,
  targetProcessId: string,
): string[] {
  const processOrder = reconcileTraceProcessOrder(processes, preferredProcessIds);
  const hierarchyRoots = buildTraceProcessHierarchyRootMap(processes, processOrder);
  const sourceProcessIndex = processOrder.indexOf(
    hierarchyRoots.get(sourceProcessId) ?? sourceProcessId,
  );
  const targetProcessIndex = processOrder.indexOf(
    hierarchyRoots.get(targetProcessId) ?? targetProcessId,
  );
  if (sourceProcessIndex < 0 || targetProcessIndex < 0) {
    return processOrder;
  }

  const processesById = new Map(processes.map((process) => [process.processId, process]));
  const sourceIndex = sourceProcessIndex;
  const targetIndex = targetProcessIndex;
  if (sourceIndex === targetIndex) {
    return processOrder;
  }
  const sourceEndIndex = findTraceProcessGroupEnd(processOrder, processesById, sourceIndex);
  const targetEndIndex = findTraceProcessGroupEnd(processOrder, processesById, targetIndex);
  const movingProcessIds = processOrder.slice(sourceIndex, sourceEndIndex);
  const movingProcessIdSet = new Set(movingProcessIds);
  const remainingProcessIds = processOrder.filter(
    (processId) => !movingProcessIdSet.has(processId),
  );
  const insertionAnchor =
    sourceIndex < targetIndex ? processOrder[targetEndIndex - 1] : processOrder[targetIndex];
  const anchorIndex = remainingProcessIds.indexOf(insertionAnchor!);
  const insertionIndex = sourceIndex < targetIndex ? anchorIndex + 1 : anchorIndex;
  remainingProcessIds.splice(insertionIndex, 0, ...movingProcessIds);
  return remainingProcessIds;
}

/** Replaces only process-order metadata while retaining all canonical Arrow and ref owners. */
export function applyTraceDatasetProcessOrder(
  dataset: TraceDataset,
  preferredProcessIds: readonly string[],
): TraceDataset {
  const processOrder = reconcileTraceProcessOrder(dataset.processes, preferredProcessIds);
  const orderByProcessId = new Map(
    processOrder.map((processId, processIndex) => [processId, processIndex]),
  );
  let hasOrderChange = false;
  const processes = dataset.processes.map((process) => {
    const nextProcessOrder = orderByProcessId.get(process.processId);
    if (
      nextProcessOrder === undefined ||
      (process.processOrder ?? process.rankNum) === nextProcessOrder
    ) {
      return process;
    }
    hasOrderChange = true;
    return { ...process, processOrder: nextProcessOrder };
  });

  if (!hasOrderChange) {
    return dataset;
  }

  return { ...dataset, revision: dataset.revision + 1, processes };
}

/** Keeps explicitly identified process hierarchies together in shallowest-first visual order. */
function groupTraceProcessHierarchies(
  processOrder: readonly string[],
  processesById: ReadonlyMap<string, TraceOrderableProcess>,
): string[] {
  const groupedProcessIds: string[] = [];
  const seenProcessIds = new Set<string>();
  const processIdsByHierarchy = new Map<string, string[]>();

  for (const processId of processOrder) {
    const process = processesById.get(processId);
    const hierarchyId = process ? readTraceProcessHierarchyId(process) : null;
    if (hierarchyId === null) {
      continue;
    }

    const hierarchyProcessIds = processIdsByHierarchy.get(hierarchyId);
    if (hierarchyProcessIds) {
      hierarchyProcessIds.push(processId);
    } else {
      processIdsByHierarchy.set(hierarchyId, [processId]);
    }
  }

  for (const processId of processOrder) {
    if (seenProcessIds.has(processId)) {
      continue;
    }
    const process = processesById.get(processId);
    const hierarchyId = process ? readTraceProcessHierarchyId(process) : null;
    if (hierarchyId === null) {
      groupedProcessIds.push(processId);
      seenProcessIds.add(processId);
      continue;
    }

    const hierarchyProcessIds = (processIdsByHierarchy.get(hierarchyId) ?? []).toSorted(
      (leftId, rightId) => {
        const leftDepth = readTraceProcessHierarchyDepth(processesById.get(leftId)!);
        const rightDepth = readTraceProcessHierarchyDepth(processesById.get(rightId)!);
        return (leftDepth ?? 0) - (rightDepth ?? 0);
      },
    );

    for (const hierarchyProcessId of hierarchyProcessIds) {
      groupedProcessIds.push(hierarchyProcessId);
      seenProcessIds.add(hierarchyProcessId);
    }
  }

  return groupedProcessIds;
}

/** Reads a finite hierarchy depth without assigning missing tracks an artificial root depth. */
function readTraceProcessHierarchyDepth(process: TraceOrderableProcess): number | null {
  const depth = process.userData?.depth;
  return typeof depth === 'number' && Number.isFinite(depth) ? depth : null;
}

/** Reads explicit hierarchy identity shared by all process lanes in the same visual group. */
function readTraceProcessHierarchyId(process: TraceOrderableProcess): string | null {
  const hierarchyId = process.userData?.hierarchyId ?? process.userData?.processRole;
  return typeof hierarchyId === 'string' && hierarchyId.length > 0 ? hierarchyId : null;
}

/** Finds the exclusive end of a parent and its contiguous deeper hierarchy tracks. */
function findTraceProcessGroupEnd(
  processOrder: readonly string[],
  processesById: ReadonlyMap<string, TraceOrderableProcess>,
  processIndex: number,
): number {
  const process = processesById.get(processOrder[processIndex]!);
  if (!process) {
    return processIndex + 1;
  }
  const depth = readTraceProcessHierarchyDepth(process);
  const hierarchyId = readTraceProcessHierarchyId(process);
  if (depth === null && hierarchyId === null) {
    return processIndex + 1;
  }

  let endIndex = processIndex + 1;
  while (endIndex < processOrder.length) {
    const nextProcess = processesById.get(processOrder[endIndex]!);
    if (!nextProcess) {
      break;
    }
    const nextDepth = readTraceProcessHierarchyDepth(nextProcess);
    const nextHierarchyId = readTraceProcessHierarchyId(nextProcess);
    if (
      nextDepth === null ||
      (depth !== null && nextDepth <= depth) ||
      (hierarchyId !== null && nextHierarchyId !== null && hierarchyId !== nextHierarchyId) ||
      (depth === null && hierarchyId !== nextHierarchyId)
    ) {
      break;
    }
    endIndex += 1;
  }
  return endIndex;
}
