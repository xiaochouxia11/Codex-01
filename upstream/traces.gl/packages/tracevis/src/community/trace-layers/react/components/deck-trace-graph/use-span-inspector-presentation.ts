import { useCallback, useEffect, useState } from 'react';

import {
  persistSpanInspectorPresentation,
  readSpanInspectorPresentation,
} from './span-inspector-popup-utils';

import type { SpanInspectorPresentation } from './span-inspector-popup-utils';

/** Return the persisted span-inspector presentation and a setter that saves each change. */
export function useSpanInspectorPresentation(
  defaultPresentation: SpanInspectorPresentation = 'sidebar',
): readonly [SpanInspectorPresentation, (presentation: SpanInspectorPresentation) => void] {
  const [presentation, setPresentation] = useState<SpanInspectorPresentation>(() =>
    readSpanInspectorPresentation(defaultPresentation),
  );
  // A mounted trace view can switch products without remounting this hook. Re-resolve the
  // view-specific fallback on that transition while continuing to prefer any saved user choice.
  useEffect(() => {
    setPresentation(readSpanInspectorPresentation(defaultPresentation));
  }, [defaultPresentation]);
  const updatePresentation = useCallback((nextPresentation: SpanInspectorPresentation) => {
    setPresentation(nextPresentation);
    persistSpanInspectorPresentation(nextPresentation);
  }, []);
  return [presentation, updatePresentation] as const;
}
