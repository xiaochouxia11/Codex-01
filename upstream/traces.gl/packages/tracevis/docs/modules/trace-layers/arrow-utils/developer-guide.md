# Arrow View Developer Guide

## Why These Helpers Exist

`IndexedArrowTable` and `MappedArrowTable` let the app derive new row views over an existing Arrow table without rebuilding the underlying binary column buffers.

This is useful when the app needs to:

- filter a large Arrow table down to a smaller visible subset
- sort rows for UI presentation
- chain multiple view transformations
- keep memory usage low by reusing the original columnar storage

Instead of materializing a brand new Arrow table after every filter or sort, these helpers keep one authoritative backing table and store only cheap row-level view metadata.

## When To Use `IndexedArrowTable`

Use `IndexedArrowTable` when the app needs a reordered or filtered row view and row identity is still positional.

Good fits:

- UI tables that need sorting, filtering, slicing, or limiting
- intermediate views built from SQL filters or panel controls
- pipelines that want to preserve Arrow column storage and avoid copy-heavy table rebuilds

Key behavior:

- it wraps a backing `arrow.Table`
- it stores visible rows as an `Int32Array` of raw row indexes
- `sort()` and `filter()` return new indexed views over the same backing table
- `getChild()` returns an indexed vector view over the same backing column
- constructing `new IndexedArrowTable(table)` with no index array is a passthrough view over all rows

## When To Use `MappedArrowTable`

Use `MappedArrowTable` when the app needs the same cheap indexed view behavior, but also needs stable string-key lookup for rows.

Good fits:

- run-id keyed lookup tables
- UI selectors where rows should be retrieved by a stable string identifier
- stores that currently keep both a `Map<string, number>` and a separate unique-row index list

Key behavior:

- it extends `IndexedArrowTable`
- it preserves the insertion order of `rowIndexMap` as visible row order
- `getByKey()` and `getRowIndex()` support stable keyed lookup
- `sort()`, `filter()`, and `slice()` preserve the mapped keys

## Choosing Between Them

Pick `IndexedArrowTable` when you only need a visible row set and order.

Pick `MappedArrowTable` when you need both:

- a visible row set and order
- stable string-key lookup into that view

If the app needs duplicate-preserving visible rows plus keyed lookup that resolves one canonical row per key, `MappedArrowTable` may not be sufficient by itself. In that case, keep the existing structure or add a more specialized helper.

## Recommended Usage Pattern

Prefer this pattern:

1. Keep one authoritative raw Arrow table.
2. Build indexed or mapped views for filtering and sorting.
3. Pass those views into UI code instead of rebuilding Arrow tables.
4. Read values through `getValue()` or `getChild()` when only specific columns are needed.

This keeps filtering and sorting cheap while preserving the performance benefits of Arrow’s columnar storage.

## Arrow Table Materialization

Sometimes the app does need a real `arrow.Table` snapshot instead of a cheap view wrapper.

Use `materializeArrowTable()` when a boundary requires a concrete Arrow table, for example:

- uploading a table into SQL with `addSqlTable(...)`
- handing data to code that only accepts `arrow.Table`
- freezing the current visible row order into a standalone Arrow snapshot

`materializeArrowTable()` rebuilds one concrete Arrow table from the current visible rows and columns:

- it preserves the current visible row order
- it preserves duplicates when the indexed view contains them
- it materializes only at the boundary where a real Arrow table is actually required

Avoid calling `materializeArrowTable()` in the middle of normal UI sort and filter flows. The main benefit of `IndexedArrowTable` and `MappedArrowTable` is that they let the app keep working against cheap row views without rebuilding binary columnar tables after every interaction.
