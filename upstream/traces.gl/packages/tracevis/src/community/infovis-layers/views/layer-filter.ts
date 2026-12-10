import { makeLayerFilter as makeCommunityLayerFilter } from '@deck.gl-community/infovis-layers';

import type { FilterContext } from '@deck.gl/core';

/** Per-viewport regular-expression inclusion or exclusion rules. */
export type DeclarativeLayerFilter = Parameters<typeof makeCommunityLayerFilter>[0];

/**
 * Compiles viewport rules with the published helper, hiding unconfigured views.
 * Both configured view IDs and their rules are captured when the filter is created.
 */
export function makeLayerFilter(
  filters: DeclarativeLayerFilter,
): (context: FilterContext) => boolean {
  const configuredViewIds = new Set(Object.keys(filters));
  const filter = makeCommunityLayerFilter(filters);
  return (context) => configuredViewIds.has(context.viewport.id) && filter(context);
}
