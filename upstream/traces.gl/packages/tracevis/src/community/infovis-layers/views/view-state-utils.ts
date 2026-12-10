export {
  mergeViewStates,
  validateViewState,
  type OptionalViewState,
} from '@deck.gl-community/infovis-layers';

/**
 * Allows individual coordinates in a view state's vector fields to be omitted.
 * Retained locally because upstream exports only the orthographic specialization.
 */
export type OptionalizedViewState<T> = {
  [K in keyof T]: T[K] extends [number, number] | undefined
    ? [number | undefined, number | undefined] | undefined
    : T[K] extends [number, number, number] | undefined
      ? [number | undefined, number | undefined, number | undefined] | undefined
      : T[K] extends [number, number] | number | undefined
        ? [number | undefined, number | undefined] | undefined
        : T[K] extends [number, number, number] | [number, number] | undefined
          ? | [number | undefined, number | undefined, number | undefined]
            | [number | undefined, number | undefined]
            | undefined
          : T[K];
};
