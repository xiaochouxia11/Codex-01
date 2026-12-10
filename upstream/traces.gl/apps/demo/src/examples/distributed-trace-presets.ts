import type { VisSettings } from 'traces.gl/trace-layers/trace';

/** A presentation preset that reuses the selected sample's loaded trace. */
export type TracevisDatasetPreset = {
  /** Stable catalog-local identifier. */
  readonly id: string;
  /** Label shown in the sample's preset selector. */
  readonly name: string;
  /** Explains the intended investigation and initial visibility. */
  readonly description: string;
  /** Visual process order; canonical storage and refs remain unchanged. */
  readonly processOrder: readonly string[];
  /** Processes expanded when explicitly applying this preset. */
  readonly expandedProcessIds: readonly string[];
  /** Viewer controls to reset when applying the preset. */
  readonly settings: Partial<VisSettings>;
  /** Optional elapsed window in milliseconds relative to the trace start. */
  readonly elapsedWindowMs?: readonly [number, number];
};

const cpuIds = [0, 1, 2, 3].map((rank) => `rank-${rank}:${77852 + rank}`);
const gpuIds = [0, 1, 2, 3].map((rank) => `rank-${rank}:${rank}`);

/** Two complementary starting views for the bundled four-rank training trace. */
export const DISTRIBUTED_TRACE_PRESETS: readonly TracevisDatasetPreset[] = [
  {
    id: 'cpu-gpu-causality',
    name: 'CPU–GPU causality',
    description:
      'CPU above GPU for each rank. Rank 0 expanded, first training iteration in view. Select a launch or kernel to inspect its dependencies. Global arrows, including inferred parent edges, start hidden.',
    processOrder: cpuIds.flatMap((cpu, rank) => [cpu, gpuIds[rank]!]),
    expandedProcessIds: [cpuIds[0]!, gpuIds[0]!],
    // The bundled rank-0 ProfilerStep#4 ends within the first 20 seconds of mock trace time.
    elapsedWindowMs: [0, 20_000],
    settings: {
      traceColorSchemeId: 'activity',
      sameProcessDependencyMode: 'none',
      crossProcessDependencyMode: 'none',
      dependencyDisplayMode: 'exclude',
      dependencyKeywords: ['PARENT'],
      minDependencyWaitTimeMs: 0,
      threadDisplayMode: 'active',
      sortThreads: false,
      showPathsOnly: false,
    },
  },
  {
    id: 'distributed-communication',
    name: 'Distributed communication',
    description:
      'All four GPUs expanded and adjacent, CPUs collapsed below. Compare compute and NCCL activity across ranks over the full trace; arrows appear on selection.',
    processOrder: [...gpuIds, ...cpuIds],
    expandedProcessIds: gpuIds,
    settings: {
      traceColorSchemeId: 'activity',
      sameProcessDependencyMode: 'none',
      crossProcessDependencyMode: 'none',
      dependencyDisplayMode: 'exclude',
      dependencyKeywords: ['PARENT'],
      minDependencyWaitTimeMs: 0,
      threadDisplayMode: 'active',
      sortThreads: false,
      showPathsOnly: false,
    },
  },
];
