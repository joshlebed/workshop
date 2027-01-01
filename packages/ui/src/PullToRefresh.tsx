// Workshop's look for the shared pull-to-refresh in `./unthemed`.
import { Easing } from "react-native";
import { tokens } from "./theme";
import {
  type PullToRefreshLook,
  type PullToRefreshProps,
  PullToRefresh as UnthemedPullToRefresh,
} from "./unthemed/pull-to-refresh";

const { fast, base, easeOut } = tokens.motion;

const look: PullToRefreshLook = {
  spinner: tokens.accent.default,
  spinnerBackground: tokens.bg.surface,
  // One curve and the motion tokens, like every other animation (5.2).
  webMotion: {
    pin: { move: fast, fade: fast },
    settle: { move: base, fade: base },
    cancel: { move: base, fade: fast },
    easing: Easing.bezier(...easeOut),
  },
};

export const PullToRefresh = (props: PullToRefreshProps) => (
  <UnthemedPullToRefresh {...props} look={look} />
);
