import type { ReactElement } from "react";
import type { EasingFunction } from "react-native";

export interface PullToRefreshProps {
  /**
   * Runs the refresh. The spinner shows from the pull until this settles, and
   * only then: the wrapper owns that state, so it can never be driven by a
   * background read (a query's `isRefetching` is also true for refetches no
   * one pulled for, and on iOS a `RefreshControl` told to refresh while its
   * screen is covered comes back with the spinner frozen).
   */
  onRefresh: () => Promise<unknown>;
  /**
   * The scrollable list. Must be a single React element that accepts
   * `refreshControl`, `alwaysBounceVertical`, and `overScrollMode` props
   * (FlatList, SectionList, ScrollView, ScrollViewContainer).
   */
  children: ReactElement;
}

/** How long the web spinner takes to travel and to fade, in ms. */
interface SpinnerMotion {
  move: number;
  fade: number;
}

/** What an app must supply to draw the shared pull-to-refresh. */
export interface PullToRefreshLook {
  spinner: string;
  /** The disc Android draws behind its spinner. */
  spinnerBackground: string;
  /** Web only: iOS and Android animate their own spinner. */
  webMotion: {
    /** Into place when a refresh starts. */
    pin: SpinnerMotion;
    /** Away when the refresh is done. */
    settle: SpinnerMotion;
    /** Away when the pull was too short. */
    cancel: SpinnerMotion;
    /** React Native's default curve when omitted. */
    easing?: EasingFunction;
  };
}
