## MappedArrowTable

`MappedArrowTable<T>` is a readonly string-keyed row lookup view layered on top of `IndexedArrowTable<T>`.

Instead of starting from an ordered list of visible raw row indexes alone, it owns a `Map<string, number>` that maps stable string keys to raw row indexes. The table preserves the insertion order of that map as its visible row order.

### Intended Use

- Resolve rows directly by stable string keys.
- Keep an explicit key-to-row mapping alongside the normal indexed row view behavior.
- Reuse the same column-access based filtering and sorting model as `IndexedArrowTable`.

### Public Surface

- All inherited `IndexedArrowTable` APIs
- `rowIndexMap`
- `rowKeys`
- `getRowIndex(rowKey)`
- `getRowKey(rowIndex)`
- `getByKey(rowKey)`
- `atMapped(rowIndex)`

### Important Behavior

- The visible row order is the insertion order of `rowIndexMap`.
- `filter()`, `sort()`, and `slice()` preserve the string keys and return new `MappedArrowTable` instances.
- Child columns are still exposed as `IndexedArrowVector` views. There is intentionally no separate `MappedArrowVector` type right now.

### Example

```ts
const mapped = new MappedArrowTable(
  table,
  new Map([
    ['rank-2', 2],
    ['rank-0', 0],
  ]),
);

mapped.getRowIndex('rank-0'); // 0
mapped.getByKey('rank-2');

const sorted = mapped.sort((currentTable, leftRowIndex, rightRowIndex) =>
  (currentTable.getValue(leftRowIndex, 'name') ?? '').localeCompare(
    currentTable.getValue(rightRowIndex, 'name') ?? '',
  ),
);
```

### Related Types

- [indexed-arrow-table.md](./indexed-arrow-table.md)
- [indexed-arrow-vector.md](./indexed-arrow-vector.md)
