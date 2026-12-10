# Widgets

`traces.gl/widgets` combines published deck.gl-community HTML widgets with local implementations.
`CommandToggleWidget`, `CommandResetViewWidget` and their props are forwarded from the public
`@deck.gl-community/widgets` 9.4.1 API and retain caller-owned command wiring. Existing local
module paths retain those same exports without separate widget bodies.

The package provides the required `@luma.gl/webgl` and `@luma.gl/webgpu` adapter peers at the same
version as `@luma.gl/core`. Strict package managers can resolve the upstream widgets entrypoint
without relying on workspace hoisting. These dependencies do not enable WebGPU rendering.

The package declares `@types/supercluster` as a dependency because the upstream widgets entrypoint
exposes clustering types. This keeps those declarations available to strict TypeScript consumers,
not only to this repository's development build; the type package contains no JavaScript runtime.

Other widgets remain local, including `ToastWidget`, which subscribes to the traces.gl-owned
`toastManager` instance rather than the upstream singleton. Source lives under
`src/community/widgets`; shared managers and panel primitives stay under `src/community/panels`.

## Docs

- [Widget API reference](./api-reference/widgets/README.md)
- [Panel managers and utilities](../panels/api-reference/managers/README.md)
