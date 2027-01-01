// What an app must supply to draw the shared charts. The charts hold no color,
// radius or typeface of their own, so restyling one app can't touch the other.

import type { ComponentType } from "react";
import type { DimensionValue, TextProps } from "react-native";

type ChartTextProps = TextProps & {
  variant?: "caption" | "label";
  tone?: "primary" | "secondary" | "muted";
};

export interface ChartLook {
  /** The app's own text component, which brings its typeface and text colors. */
  Text: ComponentType<ChartTextProps>;
  colors: {
    /** Bars of a single-series `BarChart`. */
    bar: string;
    /** `StackedAreaChart` bands in stack order; repeats when there are more bands. */
    bands: readonly string[];
    /** What is behind the chart, drawn as the gap between neighbouring bands. */
    surface: string;
    /** Tooltips and the empty part of a `HorizontalBars` track. */
    raised: string;
    /** Baselines and tooltip edges. */
    border: string;
    /** `BarChart` gridlines. */
    gridline: string;
    /** `StackedAreaChart` gridlines: drawn over the bands, so must read on a fill too. */
    bandGridline: string;
    /** The line through the hovered point of a `StackedAreaChart`. */
    crosshair: string;
  };
  radius: { swatch: number; bar: number; track: number; tooltip: number };
  /** Label column of `HorizontalBars`, never wider than 200. */
  rowLabelWidth: DimensionValue;
}
