import { serializeUrlSearchParams as communitySerializeUrlSearchParams } from '@deck.gl-community/panels';

export {
  getRecognizedUrlParameterKeys,
  parseUrlParametersIntoState,
  serializeUrlParameters,
  type ParseUrlParametersIntoStateOptions,
  type URLParameter,
  type URLParameterValue,
} from '@deck.gl-community/panels';

/** Serializes URL search params while preserving readable RFC3339 colons and bare empty keys. */
export function serializeUrlSearchParams(searchParams: URLSearchParams): string {
  return communitySerializeUrlSearchParams(searchParams).replace(/%3A/g, ':');
}
