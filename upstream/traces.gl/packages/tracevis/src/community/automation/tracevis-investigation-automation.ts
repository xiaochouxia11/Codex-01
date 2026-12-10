import { z } from 'zod';

import type { CommandManager as CommandManagerType } from '../panels/lib/commands/command-manager';
import type {
  EmbeddedTraceController,
  EmbeddedTraceInvestigationDossierOptions,
  TraceSpanInvestigationDependencySummary,
  TraceSpanInvestigationSpanSummary,
  TraceAnalysisSessionSnapshot,
  TraceSpanId,
} from '../trace-layers/trace';

/** Commands contributed by the reusable evidence-first investigation provider. */
export const TRACEVIS_INVESTIGATION_AUTOMATION_COMMAND_IDS = [
  'tracevis.trace.investigateSpan',
  'tracevis.trace.followEvidence',
  'tracevis.trace.startAnalysis',
  'tracevis.trace.getAnalysisStatus',
] as const;

/** Stable identifier for one evidence-first investigation command. */
export type TracevisInvestigationAutomationCommandId =
  (typeof TRACEVIS_INVESTIGATION_AUTOMATION_COMMAND_IDS)[number];

/** Inputs for registering the reusable bounded investigation provider. */
export type RegisterTracevisInvestigationAutomationCommandsOptions = {
  /** Existing app-owned composable command registry. */
  readonly manager: CommandManagerType;
  /** Dynamically returns the mounted controller or null between trace loads. */
  readonly getController: () => EmbeddedTraceController | null;
  /** Starts one app-owned durable why-slow session for the current selection. */
  readonly startAnalysis: (
    options: Partial<
      Pick<EmbeddedTraceInvestigationDossierOptions, 'dependencyLimit' | 'maxDepth'>
    >,
  ) => TraceAnalysisSessionSnapshot | Error;
  /** Returns one retained app-owned session by exact opaque id. */
  readonly getAnalysisStatus: (sessionId: string) => TraceAnalysisSessionSnapshot | Error;
};

const exactInvestigationArgsSchema = z
  .object({
    spanId: z.string().optional(),
    spanSelector: z.string().optional(),
    dependencyLimit: z.number().int().min(1).max(20).optional(),
    maxDepth: z.number().int().min(1).max(8).optional(),
    includePeerComparison: z.boolean().optional(),
  })
  .strict()
  .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null);
const startAnalysisArgsSchema = z
  .object({
    dependencyLimit: z.number().int().min(1).max(20).optional(),
    maxDepth: z.number().int().min(1).max(8).optional(),
  })
  .strict();
const getAnalysisStatusArgsSchema = z.object({ sessionId: z.string().min(1).max(96) }).strict();
const followEvidenceArgsSchema = z
  .object({
    relationship: z.enum(['parent', 'child', 'incoming_dependency', 'outgoing_dependency']),
    spanId: z.string().min(1).max(512).optional(),
    spanSelector: z.string().min(1).max(512).optional(),
    index: z.number().int().min(0).max(19).optional(),
    dependencyLimit: z.number().int().min(1).max(20).optional(),
    dependencyId: z.string().min(1).max(512).optional(),
    action: z.enum(['select', 'focus', 'zoom']).default('focus'),
  })
  .strict()
  .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null)
  .refine(
    ({ relationship, dependencyId }) =>
      dependencyId == null ||
      relationship === 'incoming_dependency' ||
      relationship === 'outgoing_dependency',
  );

/** Registers bounded evidence, durable why-slow start, and session-status commands. */
export function registerTracevisInvestigationAutomationCommands({
  manager,
  getController,
  startAnalysis,
  getAnalysisStatus,
}: RegisterTracevisInvestigationAutomationCommandsOptions): () => void {
  const unregister = [
    manager.registerCommand({
      id: 'tracevis.trace.investigateSpan',
      label: 'Investigate span evidence',
      description:
        'Returns a bounded local evidence dossier with peer comparison and conservative hypotheses.',
      exposure: 'automation',
      argsSchema: exactInvestigationArgsSchema,
      do: (args) => {
        const controller = getController();
        if (!controller?.investigateSpanDossier) {
          return new Error('The mounted trace viewer does not support bounded investigation.');
        }
        return controller.investigateSpanDossier(
          (args ?? {}) as EmbeddedTraceInvestigationDossierOptions,
        );
      },
    }),
    manager.registerCommand({
      id: 'tracevis.trace.followEvidence',
      label: 'Follow exact span evidence',
      description: 'Follows one explicitly requested parent, child, or dependency relationship.',
      exposure: 'automation',
      argsSchema: followEvidenceArgsSchema,
      do: (args) =>
        followTracevisEvidence(getController(), args as z.infer<typeof followEvidenceArgsSchema>),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.startAnalysis',
      label: 'Start why-slow analysis',
      description:
        'Starts one durable bounded why-slow analysis for the current primary selection.',
      exposure: 'automation',
      argsSchema: startAnalysisArgsSchema,
      do: (args) => startAnalysis((args ?? {}) as z.infer<typeof startAnalysisArgsSchema>),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.getAnalysisStatus',
      label: 'Get why-slow analysis status',
      description: 'Returns one exact retained immutable why-slow analysis session.',
      exposure: 'automation',
      argsSchema: getAnalysisStatusArgsSchema,
      do: (args) =>
        getAnalysisStatus((args as z.infer<typeof getAnalysisStatusArgsSchema>).sessionId),
    }),
  ];
  let cleanedUp = false;
  return () => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (const cleanup of unregister.reverse()) cleanup();
  };
}

/** Selects only an exact bounded evidence peer from the current mounted graph revision. */
function followTracevisEvidence(
  controller: EmbeddedTraceController | null,
  options: z.infer<typeof followEvidenceArgsSchema>,
): unknown | Error {
  if (!controller?.investigateSpan) {
    return new Error('The mounted trace viewer does not support evidence navigation.');
  }

  const investigation = controller.investigateSpan({
    ...(options.spanId ? { spanId: options.spanId as TraceSpanId } : {}),
    ...(options.spanSelector ? { spanSelector: options.spanSelector } : {}),
    ...(options.dependencyLimit === undefined ? {} : { dependencyLimit: options.dependencyLimit }),
    includePeerComparison: false,
  });
  if (!investigation.ok) {
    return investigation;
  }

  const evidence = investigation.evidence;
  const index = options.index ?? 0;
  let selectedPeer: TraceSpanInvestigationSpanSummary | undefined;
  if (options.relationship === 'parent') {
    selectedPeer = index === 0 ? evidence.parent : undefined;
  } else if (options.relationship === 'child') {
    selectedPeer = evidence.children[index];
  } else {
    const dependencies =
      options.relationship === 'incoming_dependency'
        ? evidence.incomingDependencies
        : evidence.outgoingDependencies;
    const dependency = findTracevisEvidenceDependency(dependencies, options.dependencyId, index);
    selectedPeer = dependency?.peerSpan;
  }

  if (!selectedPeer?.spanId || !selectedPeer.spanSelector) {
    return new Error('The requested exact evidence is unavailable in the current trace.');
  }

  const spanId = selectedPeer.spanId as TraceSpanId;
  switch (options.action) {
    case 'select':
      return controller.selectSpan(spanId, selectedPeer.spanSelector);
    case 'zoom':
      return controller.zoomToSpan(spanId, selectedPeer.spanSelector);
    default:
      return controller.focusSpan(spanId, selectedPeer.spanSelector);
  }
}

/** Resolves one explicitly identified dependency without silently selecting another edge. */
function findTracevisEvidenceDependency(
  dependencies: readonly TraceSpanInvestigationDependencySummary[],
  dependencyId: string | undefined,
  index: number,
): TraceSpanInvestigationDependencySummary | undefined {
  return dependencyId
    ? dependencies.find((dependency) => dependency.dependencyId === dependencyId)
    : dependencies[index];
}
