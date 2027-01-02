// HighScore's look for the charts it shares with Workshop. Only the drawing
// code is shared; every color, corner and typeface is set here.
import {
  type BarChartProps,
  type ChartLook,
  type HorizontalBarsProps,
  type StackedAreaChartProps,
  BarChart as UnthemedBarChart,
  HorizontalBars as UnthemedHorizontalBars,
  StackedAreaChart as UnthemedStackedAreaChart,
} from "@workshop/ui/charts";
import { Text } from "./Text";
import { tokens } from "./tokens";

// Dark-surface categorical palette (dataviz reference instance), validated
// against this app's canvas: adjacent bands stay ≥8 ΔE apart under CVD.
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
    bar: tokens.neon.pink,
    bands: BAND_COLORS,
    // HighScore cards are transparent, so the surface behind a band is the canvas.
    surface: tokens.bg.canvas,
    raised: tokens.bg.elevated,
    border: tokens.border.default,
    gridline: tokens.border.subtle,
    bandGridline: "rgba(255,255,255,0.22)",
    crosshair: tokens.text.primary,
  },
  radius: {
    swatch: tokens.radius.sm,
    bar: tokens.radius.sm,
    track: tokens.radius.sm,
    tooltip: tokens.radius.sm,
  },
  rowLabelWidth: "40%",
};

export const BarChart = (props: BarChartProps) => <UnthemedBarChart {...props} look={look} />;

export const StackedAreaChart = (props: StackedAreaChartProps) => (
  <UnthemedStackedAreaChart {...props} look={look} />
);

export const HorizontalBars = (props: HorizontalBarsProps) => (
  <UnthemedHorizontalBars {...props} look={look} />
);
