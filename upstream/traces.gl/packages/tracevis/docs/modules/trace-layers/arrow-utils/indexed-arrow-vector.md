## IndexedArrowVector

`IndexedArrowVector<T>` is a readonly child-column view used by `IndexedArrowTable`.

It wraps one backing `arrow.Vector<T>` together with a visible-row index list and exposes values in the table view’s current row order.

### Intended Use

- Represent one visible child column from an indexed Arrow table.
- Avoid materializing or copying a new Arrow vector for filtered or sorted row subsets.
- Reuse the same visible ordering as the parent indexed table.

### Public Surface

- `vector`: backing `arrow.Vector<T>`
- `indexes`: visible raw row indexes
- `length`
- `get(index)`
- `at(index)`
- `slice(begin, end)`
- `toArray()`
- `[Symbol.iterator]()`

### Important Behavior

- Values are read lazily from the backing vector using the visible index list.
- `slice()` keeps sharing the same backing vector and only slices the index list.
- This type is intentionally simple. It does not try to emulate the full Arrow vector API.

### Example

```ts
const indexed = new IndexedArrowTable(table, [2, 0]);
const names = indexed.getChild('name');

names?.get(0); // value from raw row 2
names?.at(-1); // value from raw row 0
```

### Related Types

- [indexed-arrow-table.md](./indexed-arrow-table.md)
