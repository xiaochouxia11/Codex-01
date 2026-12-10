# Hierarchical tracks and portable arrangements

traces.gl treats hierarchy as immutable descriptor metadata and arrangement as controlled
presentation state.

```ts
const tracks = [
  { id: 'host', label: 'Host', kind: 'group', type: 'host' },
  { id: 'gpu', label: 'GPU', kind: 'leaf', type: 'gpu', parentId: 'host' },
  { id: 'cpu', label: 'CPU', kind: 'leaf', type: 'cpu', parentId: 'host' },
] as const;
```

`buildTracePreparedTrackState` validates the hierarchy and returns canonical parent-first,
contiguous subtree rows. Each row already contains depth, root id, sibling pointers, direct-child
count, direct hidden/collapsed flags, and inherited suppression. Renderers must consume those
prepared rows rather than traverse or regroup descriptors.

`moveTraceTrackSubtree` moves a complete group subtree before or after a sibling subtree. Nested
leaves can move only among siblings, and `canMoveTraceTrackSubtree` rejects cross-parent moves.
`TraceTrackManager` exposes these semantics through native drag-and-drop and arrow keys and adds an
accessible expand/collapse action when the host supplies `onToggleTrackCollapse`.

## Saved documents

`createTraceSavedTrackArrangement`, `parseTraceSavedTrackArrangement`, and
`serializeTraceSavedTrackArrangement` enforce a strict version-one JSON schema and a 16 KiB encoded
UTF-8 limit. Each of the order, hidden, and collapsed arrays accepts at most 256 unique ids, with a
maximum of 256 characters per id. Unknown fields, missing fields, invalid versions, and duplicates
are rejected.

`reconcileTraceSavedTrackArrangement` removes ids absent from the current descriptors and returns a
canonical `TraceTrackArrangement`. The document intentionally contains no group definitions, trace
data, source URLs, credentials, or host persistence metadata. Parent relationships continue to
come from the current descriptors, which prevents an imported arrangement from reparenting tracks.

Use `TraceTrackArrangementPresetSelect` for a controlled, themed list of host-defined presets:

```tsx
<TraceTrackArrangementPresetSelect
  arrangements={savedArrangements}
  activeArrangementId={activeArrangementId}
  onApplyArrangement={(saved) => {
    setArrangement(reconcileTraceSavedTrackArrangement(tracks, saved));
    setActiveArrangementId(saved.id);
  }}
/>
```

The library never reads or writes local storage. Hosts choose whether validated saved documents
remain in memory, appear in a URL, or are persisted by an application-owned service.
