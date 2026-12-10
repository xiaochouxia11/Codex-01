import { z } from 'zod';

import { createTracevisAutomationUnavailableResult } from './tracevis-automation';

import type { CommandManager as CommandManagerType } from '../panels/lib/commands/command-manager';
import type {
  EmbeddedTraceContext,
  EmbeddedTraceController,
  TraceComparisonAggregateAnalysis,
  TraceComparisonController,
  TraceComparisonControllerSnapshot,
  TraceComparisonMatchingAdapter,
  TraceComparisonRoleSnapshot,
  TraceComparisonSelectedSpan,
  TraceComparisonVisualPair,
  TraceComparisonVisualSpan,
} from '../trace-layers/trace';
import type { TracevisAutomationUnavailableResult } from './tracevis-automation';

const MAX_COMPARISON_SCAN_LIMIT = 250_000;
const DEFAULT_COMPARISON_SCAN_LIMIT = 100_000;
const MAX_COMPARISON_GROUP_LIMIT = 64;
const DEFAULT_COMPARISON_GROUP_LIMIT = 32;
const MAX_COMPARISON_ID_LENGTH = 512;
const MAX_COMPARISON_LABEL_LENGTH = 240;

/** Optional comparison commands supplied by the public traces.gl automation package. */
export const TRACEVIS_COMPARISON_AUTOMATION_COMMAND_IDS = [
  'tracevis.trace.getComparisonSummary',
] as const;

/** Stable identifier for one comparison automation command. */
export type TracevisComparisonAutomationCommandId =
  (typeof TRACEVIS_COMPARISON_AUTOMATION_COMMAND_IDS)[number];

/** Dynamic comparison inputs owned by an embedding application. */
export type TracevisAutomationComparisonSource = {
  /** Current public comparison controller. */
  readonly controller: TraceComparisonController;
  /** Host-owned adapter defining exact matching and aggregate grouping semantics. */
  readonly matchingAdapter: TraceComparisonMatchingAdapter;
};

/** Bounded options for producing one automation-safe comparison summary. */
export type TracevisAutomationComparisonSummaryOptions = {
  /** Maximum canonical spans inspected independently in each trace. */
  readonly maxInspectedSpansPerTrace?: number;
  /** Maximum adapter-defined aggregate groups retained in output. */
  readonly maxGroups?: number;
  /** Whether to include the current scalar selected-pair comparison. */
  readonly includeSelection?: boolean;
};

/** Bounded trace-role metadata included in an automation comparison summary. */
export type TracevisAutomationComparisonRoleSummary = Omit<
  TraceComparisonRoleSnapshot,
  'id' | 'label'
> & {
  /** Stable model-safe identity for this comparison role. */
  readonly id: string;
  /** Human-readable model-safe label for this comparison role. */
  readonly label: string;
};

/** Bounded selected-span identity with graph-local runtime refs removed. */
export type TracevisAutomationComparisonSelectedSpan = {
  /** Stable trace role containing the span. */
  readonly role: 'primary' | 'comparison';
  /** Bounded stable external span id, or null when unavailable. */
  readonly spanId: string | null;
  /** Bounded span name, or null when unavailable. */
  readonly name: string | null;
};

/** Scalar details for one selected span in an automation-safe comparison pair. */
export type TracevisAutomationComparisonPairSpan = Omit<
  TraceComparisonVisualSpan,
  'spanRef' | 'name'
> & {
  /** Bounded stable external span id, or null when unavailable. */
  readonly spanId: string | null;
  /** Bounded human-readable span name. */
  readonly name: string;
};

/** Scalar selected-pair comparison with runtime refs and theme colors removed. */
export type TracevisAutomationComparisonPair = Omit<
  TraceComparisonVisualPair,
  'primary' | 'comparison' | 'style'
> & {
  /** Primary selected-span metrics, or null for a comparison-only addition. */
  readonly primary: TracevisAutomationComparisonPairSpan | null;
  /** Comparison selected-span metrics, or null for a primary-only removal. */
  readonly comparison: TracevisAutomationComparisonPairSpan | null;
};

/** Immutable automation-safe summary of the currently mounted two-trace comparison. */
export type TracevisAutomationComparisonSummary = {
  /** Stable comparison-summary schema version. */
  readonly version: 1;
  /** Monotonic comparison-controller revision represented by this result. */
  readonly revision: number;
  /** Primary baseline trace metadata. */
  readonly primary: TracevisAutomationComparisonRoleSummary;
  /** Comparison candidate trace metadata. */
  readonly comparison: TracevisAutomationComparisonRoleSummary;
  /** Current alignment transform and bounded supporting anchors. */
  readonly alignment: TraceComparisonControllerSnapshot['alignment'];
  /** Shared visible window expressed in the primary trace clock. */
  readonly primaryVisibleTimeWindow: TraceComparisonControllerSnapshot['primaryVisibleTimeWindow'];
  /** Shared visible window expressed in the comparison trace clock. */
  readonly comparisonVisibleTimeWindow: TraceComparisonControllerSnapshot['comparisonVisibleTimeWindow'];
  /** Current selected identities and explicit match evidence without runtime refs. */
  readonly selection: {
    /** Role where the current selection originated. */
    readonly sourceRole: 'primary' | 'comparison' | null;
    /** Selected primary span identity, or null. */
    readonly primary: TracevisAutomationComparisonSelectedSpan | null;
    /** Selected comparison span identity, or null. */
    readonly comparison: TracevisAutomationComparisonSelectedSpan | null;
    /** Whether exact stable-id linking is enabled. */
    readonly linkSelectionBySpanId: boolean;
    /** Evidence describing how the peer selection was resolved. */
    readonly linkStatus: TraceComparisonControllerSnapshot['selection']['linkStatus'];
  };
  /** Scalar comparison for the current selected pair, when selection metrics are available. */
  readonly selectedPair: TracevisAutomationComparisonPair | null;
  /** Bounded adapter-defined aggregate metrics and explicit completeness evidence. */
  readonly analysis: TraceComparisonAggregateAnalysis;
};

/** Successful result from the read-only comparison-summary command. */
export type TracevisAutomationComparisonSummarySuccess = {
  /** Indicates that a bounded comparison summary was produced. */
  readonly ok: true;
  /** Current bounded two-trace comparison summary. */
  readonly comparison: TracevisAutomationComparisonSummary;
  /** Current bounded primary-viewer context. */
  readonly context: EmbeddedTraceContext;
};

/** Result returned when no two-trace comparison is currently available. */
export type TracevisAutomationComparisonUnavailableResult = {
  /** Indicates that the comparison request was rejected. */
  readonly ok: false;
  /** Safe machine-readable comparison readiness failure. */
  readonly error: {
    /** Stable failure code. */
    readonly code: 'comparison_not_ready';
    /** Safe next-action guidance. */
    readonly message: string;
  };
  /** No comparison summary exists until two traces are mounted. */
  readonly comparison: null;
  /** Current bounded primary-viewer context. */
  readonly context: EmbeddedTraceContext;
};

/** Result of the read-only comparison-summary command. */
export type TracevisAutomationComparisonSummaryResult =
  | TracevisAutomationComparisonSummarySuccess
  | TracevisAutomationComparisonUnavailableResult
  | TracevisAutomationUnavailableResult;

/** Inputs for registering the optional two-trace comparison command provider. */
export type RegisterTraceComparisonAutomationCommandsOptions = {
  /** Registry that will own the comparison command. */
  readonly manager: CommandManagerType;
  /** Dynamically returns the mounted primary controller or null between trace loads. */
  readonly getController: () => EmbeddedTraceController | null;
  /** Dynamically returns comparison inputs or null until two traces are mounted. */
  readonly getComparisonSource: () => TracevisAutomationComparisonSource | null;
};

const comparisonSummaryArgsSchema = z
  .object({
    maxInspectedSpansPerTrace: z.number().int().min(1).max(MAX_COMPARISON_SCAN_LIMIT).optional(),
    maxGroups: z.number().int().min(1).max(MAX_COMPARISON_GROUP_LIMIT).optional(),
    includeSelection: z.boolean().optional(),
  })
  .strict();

/** Registers the comparison-summary provider and returns an idempotent cleanup. */
export function registerTraceComparisonAutomationCommands({
  manager,
  getController,
  getComparisonSource,
}: RegisterTraceComparisonAutomationCommandsOptions): () => void {
  const unregister = manager.registerCommand({
    id: 'tracevis.trace.getComparisonSummary',
    label: 'Summarize trace comparison',
    description: 'Returns bounded two-trace comparison metrics and completeness evidence.',
    exposure: 'automation',
    argsSchema: comparisonSummaryArgsSchema,
    do: (args) => {
      const controller = getController();
      if (!controller) {
        return createTracevisAutomationUnavailableResult();
      }
      return buildTracevisAutomationComparisonSummaryResult(controller, getComparisonSource(), {
        maxInspectedSpansPerTrace: args?.maxInspectedSpansPerTrace as number | undefined,
        maxGroups: args?.maxGroups as number | undefined,
        includeSelection: args?.includeSelection as boolean | undefined,
      });
    },
  });
  let cleanedUp = false;
  return () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    unregister();
  };
}

/** Builds one bounded read-only comparison result from the current dynamic provider. */
export function buildTracevisAutomationComparisonSummaryResult(
  controller: EmbeddedTraceController,
  source: TracevisAutomationComparisonSource | null,
  options: TracevisAutomationComparisonSummaryOptions = {},
): TracevisAutomationComparisonSummaryResult {
  const context = controller.getContext();
  const snapshot = source?.controller.getSnapshot();
  if (!source || !snapshot?.comparison) {
    return {
      ok: false,
      error: {
        code: 'comparison_not_ready',
        message:
          'Load a primary and comparison trace in a comparison-enabled traces.gl view before requesting a comparison summary.',
      },
      comparison: null,
      context,
    };
  }

  const analysis = source.controller.buildAggregateAnalysis(source.matchingAdapter, {
    maxInspectedSpansPerTrace: normalizeComparisonLimit(
      options.maxInspectedSpansPerTrace,
      DEFAULT_COMPARISON_SCAN_LIMIT,
      MAX_COMPARISON_SCAN_LIMIT,
      'maxInspectedSpansPerTrace',
    ),
    maxGroups: normalizeComparisonLimit(
      options.maxGroups,
      DEFAULT_COMPARISON_GROUP_LIMIT,
      MAX_COMPARISON_GROUP_LIMIT,
      'maxGroups',
    ),
  });
  const selectedPair =
    options.includeSelection === false
      ? null
      : projectComparisonPair(
          source.controller.buildSelectionVisualOverlay({ includeUnmatched: true }).pairs[0] ??
            null,
          snapshot.selection.primary,
          snapshot.selection.comparison,
        );
  return {
    ok: true,
    comparison: {
      version: 1,
      revision: snapshot.revision,
      primary: projectComparisonRole(snapshot.primary),
      comparison: projectComparisonRole(snapshot.comparison),
      alignment: {
        mode: snapshot.alignment.mode,
        traceOffsetMs: snapshot.alignment.traceOffsetMs,
        traceScale: snapshot.alignment.traceScale,
        anchors: snapshot.alignment.anchors.map((anchor) => ({
          primaryTimeMs: anchor.primaryTimeMs,
          comparisonTimeMs: anchor.comparisonTimeMs,
          ...(anchor.label ? { label: boundText(anchor.label, MAX_COMPARISON_LABEL_LENGTH) } : {}),
        })),
      },
      primaryVisibleTimeWindow: snapshot.primaryVisibleTimeWindow,
      comparisonVisibleTimeWindow: snapshot.comparisonVisibleTimeWindow,
      selection: {
        sourceRole: snapshot.selection.sourceRole,
        primary: projectSelectedSpan(snapshot.selection.primary),
        comparison: projectSelectedSpan(snapshot.selection.comparison),
        linkSelectionBySpanId: snapshot.selection.linkSelectionBySpanId,
        linkStatus: snapshot.selection.linkStatus,
      },
      selectedPair,
      analysis,
    },
    context,
  };
}

/** Replaces host-owned trace identities with stable model-safe role metadata. */
function projectComparisonRole(
  role: TraceComparisonRoleSnapshot,
): TracevisAutomationComparisonRoleSummary {
  return {
    role: role.role,
    id: role.role,
    label: role.role === 'primary' ? 'Primary trace' : 'Comparison trace',
    minTimeMs: role.minTimeMs,
    maxTimeMs: role.maxTimeMs,
    durationMs: role.durationMs,
    processCount: role.processCount,
    threadCount: role.threadCount,
    spanCount: role.spanCount,
    dependencyCount: role.dependencyCount,
  };
}

/** Validates one direct-builder limit against the same bounds as the command schema. */
function normalizeComparisonLimit(
  value: number | undefined,
  defaultValue: number,
  maximumValue: number,
  label: string,
): number {
  if (value === undefined) {
    return defaultValue;
  }
  if (!Number.isInteger(value) || value < 1 || value > maximumValue) {
    throw new Error(`${label} must be an integer between 1 and ${maximumValue}.`);
  }
  return value;
}

/** Removes graph-local refs and bounds identity text for one selected span. */
function projectSelectedSpan(
  span: TraceComparisonSelectedSpan | null,
): TracevisAutomationComparisonSelectedSpan | null {
  return span
    ? {
        role: span.role,
        spanId: span.spanId === null ? null : boundText(span.spanId, MAX_COMPARISON_ID_LENGTH),
        name: span.name === null ? null : boundText(span.name, MAX_COMPARISON_LABEL_LENGTH),
      }
    : null;
}

/** Removes runtime refs and theme colors from one scalar selected-pair comparison. */
function projectComparisonPair(
  pair: TraceComparisonVisualPair | null,
  primarySelection: TraceComparisonSelectedSpan | null,
  comparisonSelection: TraceComparisonSelectedSpan | null,
): TracevisAutomationComparisonPair | null {
  if (!pair) {
    return null;
  }
  return {
    id: boundText(pair.id, MAX_COMPARISON_ID_LENGTH),
    label: boundText(pair.label, MAX_COMPARISON_LABEL_LENGTH),
    primary: projectComparisonPairSpan(pair.primary, primarySelection),
    comparison: projectComparisonPairSpan(pair.comparison, comparisonSelection),
    change: pair.change,
    direction: pair.direction,
    delta: pair.delta,
    ratio: pair.ratio,
  };
}

/** Projects one selected-pair span without exposing its graph-local ref. */
function projectComparisonPairSpan(
  span: TraceComparisonVisualSpan | null,
  selection: TraceComparisonSelectedSpan | null,
): TracevisAutomationComparisonPairSpan | null {
  if (!span) {
    return null;
  }
  return {
    role: span.role,
    spanId:
      selection?.spanId == null ? null : boundText(selection.spanId, MAX_COMPARISON_ID_LENGTH),
    name: boundText(span.name, MAX_COMPARISON_LABEL_LENGTH),
    startTimeMs: span.startTimeMs,
    durationMs: span.durationMs,
    outgoingDependencyCount: span.outgoingDependencyCount,
  };
}

/** Bounds model-facing text without preserving an oversized host string. */
function boundText(value: string, maxLength: number): string {
  return value.slice(0, maxLength);
}
