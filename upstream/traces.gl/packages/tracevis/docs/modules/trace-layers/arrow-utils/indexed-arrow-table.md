## IndexedArrowTable

`IndexedArrowTable<T>` is a readonly row/column view over a backing `arrow.Table<T>`.

Instead of copying or rebuilding Arrow columns, it stores an `Int32Array` of raw row indexes and resolves visible rows and column values through that index list. This makes it useful for sorting and filtering Arrow-backed data without touching unrelated binary columns.

### Intended Use

- Keep the original Arrow table as the canonical storage.
- Create cheap derived row views by reordering or filtering row indexes.
- Read only the specific child columns needed for predicates or comparators.

### Public Surface

- `table`: backing `arrow.Table<T>`
- `schema`: backing `arrow.Schema<T>`
- `indexes`: visible raw row indexes
- `numRows`
- `numCols`
- `getRawIndex(rowIndex)`
- `get(rowIndex)`
- `at(rowIndex)`
- `getValue(rowIndex, columnName)`
- `getChild(columnName)`
- `slice(begin, end)`
- `filter(predicate)`
- `sort(compare)`
- `toArray()`
- `[Symbol.iterator]()`

### Important Behavior

- `get()` and `at()` delegate to the backing Arrow table so the row typing stays aligned with Arrow’s own `StructRowProxy<T>` behavior.
- `getValue()` and `getChild()` go through cached child vectors.
- `filter()` and `sort()` are column-access based and do not call `table.get()` internally.
- This is not a drop-in replacement for `arrow.Table`. It does not try to mirror `concat`, `select`, `setChild`, `batches`, or `data`.

### Example

```ts
const indexed = new IndexedArrowTable(table, [3, 1, 4]);

const activeRows = indexed.filter(
  (currentTable, rowIndex) => currentTable.getValue(rowIndex, 'active') ?? false,
);

const sorted = activeRows.sort(
  (currentTable, leftRowIndex, rightRowIndex) =>
    (currentTable.getValue(rightRowIndex, 'durationMs') ?? 0) -
    (currentTable.getValue(leftRowIndex, 'durationMs') ?? 0),
);
```

### Related Types

- [indexed-arrow-vector.md](./indexed-arrow-vector.md)
- [mapped-arrow-table.md](./mapped-arrow-table.md)
