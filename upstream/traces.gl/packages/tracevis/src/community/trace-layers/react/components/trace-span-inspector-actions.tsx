import { useState } from 'react';
import {
  CheckIcon,
  CopyIcon,
  CrosshairIcon,
  ListTreeIcon,
  LocateFixedIcon,
  SparklesIcon,
} from 'lucide-react';
import {
  buildTraceSpanContext,
  formatTraceSpanInvestigationPrompt,
  serializeTraceSpanContext,
} from '../../trace';
import { Button } from './ui';

import type { ReactNode } from 'react';
import type { SpanRef, TraceGraph } from '../../trace';

/** Props for portable actions rendered beside a selected TraceSpanCard. */
export type TraceSpanInspectorActionsProps = {
  /** Graph that owns the selected span. */
  readonly traceGraph: Readonly<TraceGraph>;
  /** Exact selected span ref. */
  readonly spanRef: SpanRef;
  /** Whether the current view filters the selected span out. */
  readonly isFiltered: boolean;
  /** Whether the selected span currently owns focused layout mode. */
  readonly focused: boolean;
  /** Centers and zooms the viewer to the selected span. */
  readonly onNavigateToSpanRef: (spanRef: SpanRef) => void;
  /** Enters or exits focused layout mode for the selected span. */
  readonly onFocusSpanRef: (spanRef: SpanRef) => void;
  /** Optionally opens the selected span as a Span Tree root. */
  readonly onOpenSpanTree?: (spanRef: SpanRef) => void;
  /** Optional clipboard adapter for non-browser hosts and tests. */
  readonly writeText?: (text: string) => void | Promise<void>;
  /** Opens a user-reviewed Codex why-slow task for this exact selection, when supported. */
  readonly onInvestigateWithCodex?: () => void;
};

/** Renders navigation and bounded LLM-context actions for one selected span. */
export function TraceSpanInspectorActions({
  traceGraph,
  spanRef,
  isFiltered,
  focused,
  onNavigateToSpanRef,
  onFocusSpanRef,
  onOpenSpanTree,
  writeText,
  onInvestigateWithCodex,
}: TraceSpanInspectorActionsProps) {
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const navigationDisabledTitle = isFiltered
    ? 'This span is hidden by the active filters'
    : undefined;
  const focusDisabled = isFiltered && !focused;

  const copyBoundedText = async (kind: 'context' | 'prompt') => {
    const context = buildTraceSpanContext(traceGraph, spanRef);
    const text =
      context == null
        ? null
        : kind === 'context'
          ? serializeTraceSpanContext(context)
          : formatTraceSpanInvestigationPrompt(context);
    if (!text) {
      setCopyStatus('failed');
      return;
    }
    try {
      await resolveClipboardWriter(writeText)(text);
      setCopyStatus(kind === 'context' ? 'context-copied' : 'prompt-copied');
    } catch {
      setCopyStatus('failed');
    }
  };

  return (
    <div
      className="flex items-center gap-1"
      data-tracevis-component="trace-span-inspector-actions"
      data-testid="trace-span-inspector-actions"
    >
      <InspectorActionButton
        label="Go to selected span"
        title={navigationDisabledTitle ?? 'Center and zoom to this span'}
        disabled={isFiltered}
        onClick={() => onNavigateToSpanRef(spanRef)}
      >
        <LocateFixedIcon aria-hidden="true" className="size-3.5" />
      </InspectorActionButton>
      <InspectorActionButton
        label={focused ? 'Exit focused span mode' : 'Focus on selected span'}
        pressed={focused}
        title={
          focusDisabled
            ? navigationDisabledTitle!
            : `${focused ? 'Exit' : 'Enter'} focused span mode (F)`
        }
        disabled={focusDisabled}
        onClick={() => onFocusSpanRef(spanRef)}
      >
        <CrosshairIcon aria-hidden="true" className="size-3.5" />
      </InspectorActionButton>
      <InspectorActionButton
        label="Copy span context"
        title="Copy bounded structured context as JSON"
        onClick={() => void copyBoundedText('context')}
      >
        {copyStatus === 'context-copied' ? (
          <CheckIcon aria-hidden="true" className="size-3.5" />
        ) : (
          <CopyIcon aria-hidden="true" className="size-3.5" />
        )}
      </InspectorActionButton>
      <InspectorActionButton
        label="Copy investigation prompt"
        title="Copy an LLM-ready prompt with bounded span context"
        onClick={() => void copyBoundedText('prompt')}
      >
        {copyStatus === 'prompt-copied' ? (
          <CheckIcon aria-hidden="true" className="size-3.5" />
        ) : (
          <SparklesIcon aria-hidden="true" className="size-3.5" />
        )}
      </InspectorActionButton>
      {onInvestigateWithCodex ? (
        <Button
          aria-label="Ask Codex why the selected span is slow"
          onClick={onInvestigateWithCodex}
          size="sm"
          title="Open Codex with a prepared selected-span investigation prompt"
          type="button"
          variant="outline"
        >
          <SparklesIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Why slow?</span>
        </Button>
      ) : null}
      {onOpenSpanTree ? (
        <InspectorActionButton
          label="Open selected span in Span Tree"
          title="Use this span as the Span Tree root"
          onClick={() => onOpenSpanTree(spanRef)}
        >
          <ListTreeIcon aria-hidden="true" className="size-3.5" />
        </InspectorActionButton>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {getCopyStatusMessage(copyStatus)}
      </span>
    </div>
  );
}

type CopyStatus = 'idle' | 'context-copied' | 'prompt-copied' | 'failed';

function InspectorActionButton({
  label,
  title,
  disabled = false,
  pressed,
  onClick,
  children,
}: {
  label: string;
  title: string;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      className="w-7 px-0"
      title={title}
      disabled={disabled}
      onClick={onClick}
      size="sm"
      variant="outline"
    >
      {children}
    </Button>
  );
}

function resolveClipboardWriter(
  writeText: TraceSpanInspectorActionsProps['writeText'],
): (text: string) => void | Promise<void> {
  if (writeText) {
    return writeText;
  }
  return (text) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      throw new Error('Clipboard access is unavailable.');
    }
    return navigator.clipboard.writeText(text);
  };
}

function getCopyStatusMessage(status: CopyStatus): string {
  switch (status) {
    case 'context-copied':
      return 'Span context copied.';
    case 'prompt-copied':
      return 'Investigation prompt copied.';
    case 'failed':
      return 'Unable to copy span context.';
    default:
      return '';
  }
}
