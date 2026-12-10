# Trace style

Trace style combines viewer-wide labels and typography with a <code>TraceColorScheme</code>. These
APIs are exported from <code>traces.gl/trace-layers/trace</code>.

    import {
      DEFAULT_TRACE_COLOR_SCHEME,
      DEFAULT_TRACE_STYLE,
      makeTraceStyle,
      type TraceColorScheme,
      type TraceStyle,
    } from 'traces.gl/trace-layers/trace';

## TraceStyle

<code>TraceStyle</code> is the complete shared style contract:

| Field                                | Meaning                                                    |
| ------------------------------------ | ---------------------------------------------------------- |
| <code>colorScheme</code>             | Active color scheme for spans, threads, and processes.     |
| <code>fontFamily</code>              | CSS font stack used by deck text layers.                   |
| <code>labels</code>                  | Singular process, thread, and span labels shown by the UI. |
| <code>SUBMIT_MIN_WAIT_TIME_MS</code> | Optional validity threshold for SUBMIT dependencies.       |
| <code>HIDDEN_STREAMS</code>          | Optional stream types hidden from the graph.               |

Use <code>makeTraceStyle(overrides)</code> to merge partial overrides onto
<code>DEFAULT_TRACE_STYLE</code>, including a nested merge of <code>labels</code>.

    const traceStyle = makeTraceStyle({
      labels: {
        processLabel: 'Rank',
        threadLabel: 'Stream',
        spanLabel: 'Block',
      },
    });

## TraceColorScheme

<code>TraceColorScheme</code> names one color strategy and may provide ref-native hooks for span
fill, border, combined style, text, thread, and keyword presentation. Ref-native hooks receive a
<code>SpanRef</code> plus a narrow <code>TraceGraph</code> accessor source, so render paths do not
have to materialize full span objects.

The built-ins are:

- <code>PROCESS_TRACE_COLOR_SCHEME</code>: stable colors by canonical process name.
- <code>PERFETTO_TRACE_COLOR_SCHEME</code>: Perfetto-style colors derived from span names.
- <code>DEFAULT_TRACE_COLOR_SCHEME</code>: currently the process scheme.

If a scheme needs optional span attributes, declare <code>requiredSpanAttributePaths</code>. Use
<code>collectTraceColorSchemeAttributePaths(...)</code> when preparing source data and
<code>isTraceColorSchemeAvailable(...)</code> before offering a scheme for a loaded graph.

When a combined <code>getSpanStyleForRef</code> hook already resolves every keyword-derived block
color, set <code>keywordPresentationHandledBySpanStyle: true</code>. This prevents the renderer from
reading the same keywords again when that hook intentionally returns no style for an ordinary span.
Use the optional <code>getSpanKeywordsIfPresent</code> graph accessor to distinguish spans without
keywords without allocating a fresh empty keyword array. Existing schemes that do not declare
ownership retain their original keyword-presentation fallback.

## Related APIs

- [TraceEngine and prepared render state](./trace-engine.md)
- [TraceVisSettings](./trace-vis-settings.md)
- [TraceGraph](./trace-graph.md)
