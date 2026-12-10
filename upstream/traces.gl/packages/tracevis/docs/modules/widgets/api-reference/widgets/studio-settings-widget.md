# Studio settings widget

`createStudioSettingsWidget` wraps the schema-driven `StudioSettingsPanel` in a floating
`ModalWidget`. The panel uses the shared `SettingsSchema`, `SettingsState`, and
`onSettingsChange` contracts.

```ts
import { createStudioSettingsWidget } from 'traces.gl/widgets';

const widget = createStudioSettingsWidget({
  schema,
  applicationSchema,
  settings,
  onSettingsChange,
  fontFamily: 'system-ui, sans-serif',
});
```

The widget uses `presentation: 'floating'`, so the open panel does not render a backdrop or block
deck interaction outside its bounds. Its header is draggable, and its navigation rail can collapse
when horizontal space is limited.

The launcher and panel share newly authored SVG settings artwork. The launcher remains a filled
gear and inherits the widget theme through its icon mask; panel icons use the surrounding text
color. No icon font, external image request, or additional icon dependency is required.

The panel can render two schema groups:

- `schema` supplies URL-shareable visualization settings.
- `applicationSchema` supplies host-local settings such as interaction, widget behavior,
  experimental flags, or diagnostics.

Dependency-shape cards use the normal `lineRoutingMode` setting descriptor. They render previews
for straight, arc, and step routing while writing the selected value through the shared settings
callback.
