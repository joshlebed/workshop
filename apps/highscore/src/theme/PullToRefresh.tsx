// HighScore's look for the pull-to-refresh it shares with Workshop.
import {
  type PullToRefreshLook,
  type PullToRefreshProps,
  PullToRefresh as UnthemedPullToRefresh,
} from "@workshop/ui/pull-to-refresh";
import { tokens } from "./tokens";

const look: PullToRefreshLook = {
  spinner: tokens.neon.pink,
  spinnerBackground: tokens.bg.surface,
  webMotion: {
    pin: { move: 180, fade: 120 },
    settle: { move: 220, fade: 200 },
    cancel: { move: 200, fade: 180 },
  },
};

export const PullToRefresh = (props: PullToRefreshProps) => (
  <UnthemedPullToRefresh {...props} look={look} />
);
