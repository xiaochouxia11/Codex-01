---
sidebar_position: 8
title: Track groups and arrangements
description: Build hierarchical track trees and persist bounded, portable ordering, visibility, and collapse state.
---

# Track groups and arrangements

traces.gl separates immutable track identity and hierarchy from mutable presentation state. A host
defines stable groups and leaves once, then lets users reorder sibling subtrees, hide tracks, and
collapse groups without rewriting process ids, span references, dependencies, or Arrow tables.

The [standalone demo](/demo?trace=manual-layout-trace) shows a **Reference guides** group in the
sidebar's **Extensions** section. Try its expand/collapse control, reorder its two child tracks,
switch between the guide presets, and copy the current arrangement as JSON.

## Define a fixed hierarchy

Each `TraceTrackDescriptor` has a stable `id`, a `kind`, and an optional `parentId`. Only a group
may own children. Parent relationships are application metadata, not saved-view state:

```ts
import { buildTracePreparedTrackState } from 'traces.gl/trace-layers/trace';

const tracks = [
  { id: 'host-17', label: 'Host 17', kind: 'group', type: 'host' },
  { id: 'host-17/gpu', label: 'GPU', kind: 'leaf', type: 'gpu', parentId: 'host-17' },
  { id: 'host-17/cpu', label: 'CPU', kind: 'leaf', type: 'cpu', parentId: 'host-17' },
] as const;

const trackState = buildTracePreparedTrackState({
  tracks,
  arrangement: {
    trackOrder: ['host-17', 'host-17/gpu', 'host-17/cpu'],
    hiddenTrackIds: [],
    collapsedTrackIds: [],
  },
});
```

Preparation validates duplicate ids, missing parents, non-group parents, and cycles. It then
normalizes every preferred order into a parent-first preorder in which each subtree is contiguous.
Preferred ids order siblings only. Unknown ids are removed and newly available tracks are appended
in deterministic descriptor order.

`TracePreparedTrackRow` includes depth, root ownership, direct-child count, previous and next
sibling ids, direct visibility/collapse flags, and inherited suppression. React and deck.gl
consumers can use this immutable metadata without traversing the hierarchy during rendering.

## Wire the Track Manager

`TraceTrackManager` publishes controlled state changes; the host remains the sole state owner:

```tsx
import { TraceTrackManager } from 'traces.gl/trace-layers/react';

<TraceTrackManager
  trackState={trackState}
  onTrackOrderChange={setTrackOrder}
  onToggleTrackVisibility={toggleTrackVisibility}
  onToggleTrackCollapse={toggleTrackCollapse}
  onSetAllTracksVisible={setAllTracksVisible}
/>;
```

Drag-and-drop and arrow-key movement are sibling-only. Moving a group moves its complete contiguous
subtree; moving a nested track reorders it among children of the same parent. Search-filtered
keyboard movement skips non-matching siblings while preserving every stable id in the resulting
arrangement. Cross-parent drops are rejected because saved arrangements do not reparent tracks.

Hiding a group suppresses its linked layers and descendants while keeping the directly hidden row
available in the Track Manager for restoration. Collapsing a group keeps the group row visible but
suppresses descendant rows and linked extension layers. Neither operation edits a child's direct
hidden flag, so expanding or showing the group restores the child's previous state.

## Create portable saved arrangements

Use the strict version-one document when state should cross component, URL, or persistence
boundaries:

```ts
import {
  createTraceSavedTrackArrangement,
  parseTraceSavedTrackArrangement,
  reconcileTraceSavedTrackArrangement,
  serializeTraceSavedTrackArrangement,
} from 'traces.gl/trace-layers/trace';

const saved = createTraceSavedTrackArrangement({
  id: 'gpu-first',
  label: 'GPU first',
  arrangement: trackState.arrangement,
});

const json = serializeTraceSavedTrackArrangement(saved);
const parsed = json ? parseTraceSavedTrackArrangement(json) : null;
const restored = parsed ? reconcileTraceSavedTrackArrangement(tracks, parsed) : null;
```

The schema contains only `version`, `id`, `label`, and three stable-id arrays: `trackOrder`,
`hiddenTrackIds`, and `collapsedTrackIds`. Parsing rejects unknown fields, duplicate ids, invalid
versions, more than 256 ids per array, strings longer than 256 characters, and documents larger
than 16 KiB encoded as UTF-8. Reconciliation removes ids unavailable in the current viewer and
restores canonical hierarchy order.

`TraceTrackArrangementPresetSelect` renders a controlled, themeable selector for application-
defined presets or previously saved documents. traces.gl does not read or write browser storage,
URLs, source locations, credentials, trace rows, or raw trace payloads. The host decides whether a
validated document belongs in memory, a share link, a file, or an application-owned store.

## Extension tracks

Viewer extensions use the same hierarchy and arrangement contract. Pass their descriptors and the
host-owned arrangement to `createTraceViewerExtensionRegistry`, consume `registry.trackState` in
the Track Manager, and pass the stable registry generation to `DeckTraceGraph`. Layers attached to
hidden or ancestor-suppressed tracks are omitted before rendering. See
[Viewer extensions](./extensions.md) for the complete prepared-data boundary.
