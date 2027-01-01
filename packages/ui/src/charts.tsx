// Workshop's look for the shared charts in `./unthemed`.
import { Text } from "./Text";
import { tokens } from "./theme";
import {
  type BarChartProps,
  type ChartLook,
  type HorizontalBarsProps,
  type StackedAreaChartProps,
  BarChart as UnthemedBarChart,
  HorizontalBars as UnthemedHorizontalBars,
  StackedAreaChart as UnthemedStackedAreaChart,
} from "./unthemed/charts";

// Dark-surface categorical palette (dataviz reference instance), validated
// against this app's card surface: adjacent bands stay ≥8 ΔE apart under CVD.
// The last four are lighter tints of blue / yellow / violet / green for a
// chart with more than eight bands, ordered so neighbours stay ≥17 ΔE apart;
// they repeat a hue, so the legend, direct labels and tooltip carry identity.
const BAND_COLORS = [
  "#3987e5",
  "#d95926",
  "#199e70",
  "#c98500",
  "#d55181",
  "#008300",
  "#9085e9",
  "#e66767",
  "#88b7ef",
  "#dfb666",
  "#bcb6f2",
  "#66b566",
];

const look: ChartLook = {
  Text,
  colors: {
    bar: tokens.accent.default,
    bands: BAND_COLORS,
    surface: tokens.bg.surface,
    raised: tokens.bg.elevated,
    border: tokens.border.default,
    gridline: tokens.border.subtle,
    bandGridline: "rgba(255,255,255,0.22)",
    crosshair: tokens.text.primary,
  },
  radius: { swatch: 3, bar: 4, track: 3, tooltip: 8 },
  rowLabelWidth: 200,
};

export const BarChart = (props: BarChartProps) => <UnthemedBarChart {...props} look={look} />;

export const StackedAreaChart = (props: StackedAreaChartProps) => (
  <UnthemedStackedAreaChart {...props} look={look} />
);

export const HorizontalBars = (props: HorizontalBarsProps) => (
  <UnthemedHorizontalBars {...props} look={look} />
);
