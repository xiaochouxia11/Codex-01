# URL Parameters

`URLParameter` descriptors document URL deep-link parameters and define how to serialize and parse
them.

They live in:

- `src/community/panels/lib/url-parameters/url-parameters.ts`

## Descriptor

```ts
type URLParameter<TState = unknown> = {
  name: string;
  description: string;
  serialize(state: TState): string | readonly string[] | undefined;
  deserialize(value: string | readonly string[] | null, state: TState): void;
};
```

`name` is the query parameter key emitted by URL serialization and accepted while parsing deep
links.

## Utilities

- `serializeUrlParameters(state, parameters)` returns a canonical query-value map.
- `parseUrlParametersIntoState(state, parameters, paramsOrSearch)` calls descriptor `deserialize`
  handlers and returns resolved canonical values.
- `getRecognizedUrlParameterKeys(parameters)` returns configured names so apps can avoid warning on
  known parameters.

## Example

```ts
const parameters: URLParameter<AppState>[] = [
  {
    name: 'run',
    description: 'Run identifier to load.',
    serialize: (state) => state.runId,
    deserialize: (value, state) => {
      state.runId = typeof value === 'string' ? value : null;
    },
  },
];
```
