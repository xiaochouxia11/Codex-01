/** Configurable colors for the deck visualization surface, axes, and measurement overlays. */
export type DeckTraceGraphVisualizationTheme = {
  /** CSS color applied behind the deck visualization. */
  readonly canvasBackgroundColor?: string;
  /** RGBA color used by timeline tick labels and measurement lines and ticks. */
  readonly timelineAxisTextColor?: readonly [number, number, number, number];
  /** Optional measurement-value text color; defaults to the measurement line color. */
  readonly measurementLabelColor?: readonly [number, number, number, number];
  /** Optional measurement-value fill; defaults to contrasting with its text. */
  readonly measurementLabelBackgroundColor?: readonly [number, number, number, number];
  /** RGBA color used by timeline grid lines. */
  readonly timelineAxisGridColor?: readonly [number, number, number, number];
  /** RGBA color used by the minimap timeline baseline. */
  readonly timelineAxisLineColor?: readonly [number, number, number, number];
  /** RGBA color used by thread labels in the left-side legend. */
  readonly threadLabelColor?: readonly [number, number, number, number];
  /** RGBA color used by horizontal process-row separator lines. */
  readonly rowSeparatorColor?: readonly [number, number, number, number];
  /** RGBA wash behind a process containing selected spans. */
  readonly selectedProcessBackgroundColor?: readonly [number, number, number, number];
  /** RGBA color used only for span labels rendered outside their span fills. */
  readonly outsideSpanLabelColor?: readonly [number, number, number, number];
};

/** Shared light visualization palette, with a white canvas and black-on-yellow measurements. */
export const LIGHT_TRACE_VISUALIZATION_THEME = {
  measurementLabelColor: [0, 0, 0, 255],
  measurementLabelBackgroundColor: [250, 204, 21, 255],
  canvasBackgroundColor: '#fff',
  timelineAxisTextColor: [24, 32, 47, 255],
  timelineAxisGridColor: [24, 32, 47, 48],
  timelineAxisLineColor: [24, 32, 47, 90],
  threadLabelColor: [51, 51, 51, 255],
  rowSeparatorColor: [24, 32, 47, 160],
  outsideSpanLabelColor: [24, 32, 47, 255],
} as const satisfies DeckTraceGraphVisualizationTheme;
/** Shared dark visualization palette, usable without host CSS variables. */
export const DARK_TRACE_VISUALIZATION_THEME = {
  measurementLabelColor: [0, 0, 0, 255],
  measurementLabelBackgroundColor: [250, 204, 21, 255],
  canvasBackgroundColor: '#111722',
  timelineAxisTextColor: [232, 235, 242, 255],
  timelineAxisGridColor: [145, 153, 171, 72],
  timelineAxisLineColor: [145, 153, 171, 120],
  threadLabelColor: [232, 235, 242, 255],
  rowSeparatorColor: [145, 153, 171, 128],
  selectedProcessBackgroundColor: [129, 140, 248, 24],
  outsideSpanLabelColor: [232, 235, 242, 255],
} as const satisfies DeckTraceGraphVisualizationTheme;
