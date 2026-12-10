import { z } from 'zod';

import { CommandManager } from '../panels/lib/commands/command-manager';
import {
  MAX_EMBEDDED_TRACE_CAUSAL_DEPENDENCIES,
  MAX_EMBEDDED_TRACE_CAUSAL_DEPTH,
  MAX_EMBEDDED_TRACE_CAUSAL_KEYWORD_LENGTH,
  MAX_EMBEDDED_TRACE_CAUSAL_KEYWORDS,
  MAX_EMBEDDED_TRACE_CAUSAL_SPANS,
} from '../trace-layers/trace';

import type {
  CommandDescriptor,
  CommandManager as CommandManagerType,
  CommandState,
} from '../panels/lib/commands/command-manager';
import type {
  EmbeddedTraceCausalQueryOptions,
  EmbeddedTraceContext,
  EmbeddedTraceController,
  EmbeddedTraceControllerError,
  EmbeddedTraceControllerResult,
  EmbeddedTraceCriticalPathResult,
  EmbeddedTraceDependencyPathsQueryOptions,
  EmbeddedTraceDependencyPathsResult,
  EmbeddedTraceDependencySummaryResult,
  EmbeddedTraceSpanContextResult,
  EmbeddedTraceSpanSearchResult,
  TraceSpanId,
} from '../trace-layers/trace';

const TRACEVIS_AUTOMATION_VERSION = 1;

/** Commands exposed by the reusable loaded-trace automation facade. */
export const TRACEVIS_AUTOMATION_COMMAND_IDS = [
  'tracevis.trace.findSpans',
  'tracevis.trace.getSpanContext',
  'tracevis.trace.getDependencyPaths',
  'tracevis.trace.getDependencySummary',
  'tracevis.trace.getCriticalPath',
  'tracevis.trace.selectSpan',
  'tracevis.trace.focusSpan',
  'tracevis.trace.zoomToSpan',
  'tracevis.trace.clearSelection',
  'tracevis.trace.centerOnTime',
  'tracevis.trace.fitTimeWindow',
  'tracevis.trace.resetView',
  'tracevis.trace.setAllProcessesExpanded',
] as const;

/** Stable identifier for one public traces.gl automation command. */
export type TracevisAutomationCommandId = (typeof TRACEVIS_AUTOMATION_COMMAND_IDS)[number];

/** Bounded automation snapshot returned whether or not a trace is mounted. */
export type TracevisAutomationSnapshot =
  | {
      /** Snapshot schema version. */
      readonly version: 1;
      /** Indicates that a loaded trace can accept commands. */
      readonly ready: true;
      /** Current bounded controller context. */
      readonly context: EmbeddedTraceContext;
    }
  | {
      /** Snapshot schema version. */
      readonly version: 1;
      /** Indicates that no loaded trace can accept commands. */
      readonly ready: false;
      /** No context exists before a trace is loaded. */
      readonly context: null;
    };

/** Command failure returned before a traces.gl controller is mounted. */
export type TracevisAutomationUnavailableResult = {
  /** Indicates that the command was rejected. */
  readonly ok: false;
  /** Safe machine-readable not-ready failure. */
  readonly error: EmbeddedTraceControllerError;
  /** No context exists before a trace is loaded. */
  readonly context: null;
};

/** Result returned by the loaded-trace automation command registry. */
export type TracevisAutomationCommandResult =
  | EmbeddedTraceControllerResult
  | EmbeddedTraceDependencyPathsResult
  | EmbeddedTraceDependencySummaryResult
  | EmbeddedTraceCriticalPathResult
  | EmbeddedTraceSpanContextResult
  | EmbeddedTraceSpanSearchResult
  | TracevisAutomationUnavailableResult;

/** Stable app-owned facade shared by browser transports and direct integrations. */
export type TracevisAutomationFacade<TSnapshot = unknown> = {
  /** Automation contract version. */
  readonly version: 1;
  /** Schema-validated automation command operations. */
  readonly commands: {
    /** Lists metadata for commands explicitly exposed to automation. */
    readonly list: () => readonly CommandDescriptor[];
    /** Executes one automation-exposed command. */
    readonly execute: (commandId: string, args?: CommandState) => Promise<unknown | Error>;
  };
  /** Returns the current bounded app-owned snapshot. */
  readonly getSnapshot: () => TSnapshot;
};

/** Inputs for creating a facade over an existing composable command registry. */
export type CreateTracevisAutomationFacadeOptions<TSnapshot> = {
  /** Command registry containing app-owned automation providers. */
  readonly manager: CommandManagerType;
  /** Returns one bounded app-owned snapshot. */
  readonly getSnapshot: () => TSnapshot;
};

/** Inputs for registering the standard loaded-trace automation command provider. */
export type RegisterEmbeddedTraceAutomationCommandsOptions = {
  /** Registry that will own the standard loaded-trace commands. */
  readonly manager: CommandManagerType;
  /** Dynamically returns the mounted controller or null between trace loads. */
  readonly getController: () => EmbeddedTraceController | null;
};

/** Inputs for the convenience loaded-trace automation facade factory. */
export type CreateEmbeddedTraceAutomationFacadeOptions = {
  /** Dynamically returns the mounted controller or null between trace loads. */
  readonly getController: () => EmbeddedTraceController | null;
  /** Optionally registers additional app-owned providers before the facade is exposed. */
  readonly registerCommands?: (manager: CommandManagerType) => void;
};

const spanCommandArgsSchema = z
  .object({
    spanId: z.string(),
    spanSelector: z.string().optional(),
  })
  .strict();
const findSpansCommandArgsSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .refine((query) => !query.startsWith('/')),
    limit: z.number().int().min(1).max(16).optional(),
    searchScope: z.enum(['name', 'all-fields']).optional(),
  })
  .strict();
const focusCommandArgsSchema = z
  .object({
    spanId: z.string().optional(),
    spanSelector: z.string().optional(),
  })
  .strict()
  .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null);
const causalQueryArgsShape = {
  spanId: z.string().optional(),
  spanSelector: z.string().optional(),
  maxDepth: z.number().int().min(1).max(MAX_EMBEDDED_TRACE_CAUSAL_DEPTH).optional(),
  maxSpans: z.number().int().min(1).max(MAX_EMBEDDED_TRACE_CAUSAL_SPANS).optional(),
  maxDependencies: z.number().int().min(1).max(MAX_EMBEDDED_TRACE_CAUSAL_DEPENDENCIES).optional(),
  dependencyKeywords: z
    .array(z.string().trim().min(1).max(MAX_EMBEDDED_TRACE_CAUSAL_KEYWORD_LENGTH))
    .max(MAX_EMBEDDED_TRACE_CAUSAL_KEYWORDS)
    .optional(),
} as const;
const causalQueryArgsSchema = z
  .object(causalQueryArgsShape)
  .strict()
  .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null);
const dependencyPathsCommandArgsSchema = z
  .object({
    ...causalQueryArgsShape,
    direction: z.enum(['upstream', 'downstream', 'both']).optional(),
  })
  .strict()
  .refine(({ spanId, spanSelector }) => spanSelector == null || spanId != null);
const emptyCommandArgsSchema = z.object({}).strict();
const centerOnTimeArgsSchema = z.object({ timeMs: z.number().finite() }).strict();
const fitTimeWindowArgsSchema = z
  .object({
    startTimeMs: z.number().finite(),
    endTimeMs: z.number().finite(),
  })
  .strict()
  .refine(({ startTimeMs, endTimeMs }) => endTimeMs > startTimeMs);
const setAllProcessesExpandedArgsSchema = z.object({ expand: z.boolean() }).strict();

/** Creates a stable automation facade over a composable command registry and snapshot provider. */
export function createTracevisAutomationFacade<TSnapshot>({
  manager,
  getSnapshot,
}: CreateTracevisAutomationFacadeOptions<TSnapshot>): TracevisAutomationFacade<TSnapshot> {
  return {
    version: TRACEVIS_AUTOMATION_VERSION,
    commands: {
      list: () => manager.listCommands({ exposure: 'automation' }),
      execute: (commandId, args) =>
        manager.executeCommandAsync(commandId, args, { exposure: 'automation' }),
    },
    getSnapshot,
  };
}

/** Creates the standard loaded-trace facade with a private composable command registry. */
export function createEmbeddedTraceAutomationFacade({
  getController,
  registerCommands,
}: CreateEmbeddedTraceAutomationFacadeOptions): TracevisAutomationFacade<TracevisAutomationSnapshot> {
  const manager = new CommandManager();
  registerEmbeddedTraceAutomationCommands({ manager, getController });
  registerCommands?.(manager);
  return createTracevisAutomationFacade({
    manager,
    getSnapshot: () => createEmbeddedTraceAutomationSnapshot(getController()),
  });
}

/** Registers all generic loaded-trace commands and returns an idempotent provider cleanup. */
export function registerEmbeddedTraceAutomationCommands({
  manager,
  getController,
}: RegisterEmbeddedTraceAutomationCommandsOptions): () => void {
  const unregister = [
    manager.registerCommand({
      id: 'tracevis.trace.findSpans',
      label: 'Find spans',
      description: 'Finds bounded literal matches in the currently loaded trace.',
      exposure: 'automation',
      argsSchema: findSpansCommandArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.findSpans(
            args?.query as string,
            args?.limit as number | undefined,
            args?.searchScope as 'name' | 'all-fields' | undefined,
          ),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.getSpanContext',
      label: 'Inspect span context',
      description: 'Returns bounded structured context for one exact or selected span.',
      exposure: 'automation',
      argsSchema: focusCommandArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          redactTracevisAutomationSpanAttributes(
            controller.getSpanContext(
              args?.spanId as TraceSpanId | undefined,
              args?.spanSelector as string | undefined,
            ),
          ),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.getDependencyPaths',
      label: 'Inspect dependency paths',
      description: 'Returns bounded cycle-safe dependency paths for one exact or selected span.',
      exposure: 'automation',
      argsSchema: dependencyPathsCommandArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.getDependencyPaths(args as EmbeddedTraceDependencyPathsQueryOptions),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.getDependencySummary',
      label: 'Summarize dependencies',
      description: 'Returns bounded dependency and latency aggregates for one span.',
      exposure: 'automation',
      argsSchema: causalQueryArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.getDependencySummary(args as EmbeddedTraceCausalQueryOptions),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.getCriticalPath',
      label: 'Inspect critical path',
      description: 'Returns a bounded critical-path candidate through one span.',
      exposure: 'automation',
      argsSchema: causalQueryArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.getCriticalPath(args as EmbeddedTraceCausalQueryOptions),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.selectSpan',
      label: 'Select span',
      description: 'Selects one exact span in the currently loaded trace.',
      exposure: 'automation',
      argsSchema: spanCommandArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.selectSpan(
            args?.spanId as TraceSpanId,
            args?.spanSelector as string | undefined,
          ),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.focusSpan',
      label: 'Focus span',
      description: 'Focuses one exact span or the current primary selection.',
      exposure: 'automation',
      argsSchema: focusCommandArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.focusSpan(
            args?.spanId as TraceSpanId | undefined,
            args?.spanSelector as string | undefined,
          ),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.zoomToSpan',
      label: 'Zoom to span',
      description: 'Selects and zooms to one exact span.',
      exposure: 'automation',
      argsSchema: spanCommandArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.zoomToSpan(
            args?.spanId as TraceSpanId,
            args?.spanSelector as string | undefined,
          ),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.clearSelection',
      label: 'Clear selection',
      description: 'Clears all span and dependency selection state.',
      exposure: 'automation',
      argsSchema: emptyCommandArgsSchema,
      do: () =>
        withEmbeddedTraceController(getController, (controller) => controller.clearSelection()),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.centerOnTime',
      label: 'Center on time',
      description: 'Centers the current viewport on one absolute trace timestamp.',
      exposure: 'automation',
      argsSchema: centerOnTimeArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.centerOnTime(args?.timeMs as number),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.fitTimeWindow',
      label: 'Fit time window',
      description: 'Fits the viewport to one finite increasing trace-time window.',
      exposure: 'automation',
      argsSchema: fitTimeWindowArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.fitTimeWindow(args?.startTimeMs as number, args?.endTimeMs as number),
        ),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.resetView',
      label: 'Reset view',
      description: 'Resets the viewport to the current trace bounds.',
      exposure: 'automation',
      argsSchema: emptyCommandArgsSchema,
      do: () => withEmbeddedTraceController(getController, (controller) => controller.resetView()),
    }),
    manager.registerCommand({
      id: 'tracevis.trace.setAllProcessesExpanded',
      label: 'Expand or collapse all processes',
      description: 'Expands or collapses every process in the currently loaded trace.',
      exposure: 'automation',
      argsSchema: setAllProcessesExpandedArgsSchema,
      do: (args) =>
        withEmbeddedTraceController(getController, (controller) =>
          controller.setAllProcessesExpanded(args?.expand as boolean),
        ),
    }),
  ];
  let cleanedUp = false;
  return () => {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    unregister.forEach((cleanup) => cleanup());
  };
}

/** Creates the stable bounded snapshot for the current mounted-controller state. */
export function createEmbeddedTraceAutomationSnapshot(
  controller: EmbeddedTraceController | null,
): TracevisAutomationSnapshot {
  return controller
    ? { version: 1, ready: true, context: controller.getContext() }
    : { version: 1, ready: false, context: null };
}

/** Creates the stable unavailable result shared by optional automation providers. */
export function createTracevisAutomationUnavailableResult(): TracevisAutomationUnavailableResult {
  return {
    ok: false,
    error: {
      code: 'viewer_not_ready',
      message: 'Load a trace in traces.gl before executing viewer commands.',
    },
    context: null,
  };
}

/** Delegates to the current controller while preserving the stable unloaded-viewer result. */
function withEmbeddedTraceController(
  getController: () => EmbeddedTraceController | null,
  execute: (controller: EmbeddedTraceController) => TracevisAutomationCommandResult,
): TracevisAutomationCommandResult {
  const controller = getController();
  if (!controller) {
    return createTracevisAutomationUnavailableResult();
  }
  return execute(controller);
}

/** Removes arbitrary trace attributes before context crosses an automation boundary. */
function redactTracevisAutomationSpanAttributes(
  result: EmbeddedTraceSpanContextResult,
): EmbeddedTraceSpanContextResult {
  if (!result.ok) {
    return result;
  }
  return {
    ...result,
    spanContext: {
      ...result.spanContext,
      span: {
        ...result.spanContext.span,
        attributes: null,
      },
      truncated: {
        ...result.spanContext.truncated,
        attributes:
          result.spanContext.truncated.attributes || result.spanContext.span.attributes !== null,
      },
    },
  };
}
