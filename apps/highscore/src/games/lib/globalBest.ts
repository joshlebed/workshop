// What the board says about the day's global best: rules and copy, no
// rendering. The server sends one anonymous number (`GlobalBest`), so nothing
// here can say who holds it or whether a match is also a tie.

import {
  formatScoreValue,
  type Game,
  type GameStandingsEntry,
  GLOBAL_BEST_MIN_PLAYERS,
  type GlobalBest,
} from "@workshop/shared/games";
import { formatGameDateLabel } from "./gameDate";

export interface GlobalBestView {
  label: string;
  /** The number to show; null when it is hidden or there is none. */
  value: string | null;
  /** The viewer's own score is the best, alone or tied. */
  matched: boolean;
  /** Kept back until the viewer posts or asks for the day's spoilers. */
  hidden: boolean;
  caption: string;
  /** The link to the choice; null while the number is hidden. */
  action: string | null;
}

export function globalBestView({
  best,
  game,
  mine,
  saving,
  hidden,
  date,
  today,
}: {
  best: GlobalBest;
  game: Pick<Game, "scoreDirection" | "scoreUnit">;
  /** The viewer's row for this day, a score still being saved included. */
  mine: Pick<GameStandingsEntry, "scoreValue" | "scoreSource"> | undefined;
  /** That row has not been confirmed, so it is not compared yet. */
  saving: boolean;
  hidden: boolean;
  date: string;
  today: string;
}): GlobalBestView {
  const isToday = date === today;
  const label = isToday
    ? "Today's global best"
    : `Global best · ${formatGameDateLabel(date, today)}`;
  const own = mine?.scoreValue ?? null;
  const action = !best.sharing
    ? "Count mine"
    : own !== null && !best.scoreShared && !saving
      ? "Count this one"
      : "You're in";

  if (best.scoreValue === null) {
    return {
      label,
      value: null,
      matched: false,
      hidden: false,
      caption: isToday
        ? `Needs scores from ${GLOBAL_BEST_MIN_PLAYERS} players who opted in`
        : "Not enough players opted in",
      action,
    };
  }
  if (hidden) {
    return {
      label,
      value: null,
      matched: false,
      hidden: true,
      caption: "Post your score to see it",
      action: null,
    };
  }

  const value = formatScoreValue(best.scoreValue, game.scoreUnit);
  const view = { label, value, matched: false, hidden: false, action };
  const plain = { ...view, caption: "From players who opted in" };
  if (own === null || saving) return plain;
  // Two times that read the same are a match, whatever their fractions.
  if (formatScoreValue(own, game.scoreUnit) === value) {
    return { ...view, matched: true, caption: "You matched it" };
  }
  const beats = game.scoreDirection === "asc" ? own < best.scoreValue : own > best.scoreValue;
  if (!beats) return plain;
  if (!best.scoreShared) return { ...view, caption: "Your score beats it but isn't counted" };
  if (mine?.scoreSource === "picked") {
    return { ...view, caption: "Your score beats it, but scores you pick yourself aren't counted" };
  }
  // Counted and better: this number is about to be replaced by the next read.
  return plain;
}

/** What opting in would do from here, and the one score it would include. */
export type GlobalBestOffer = "score" | "future";

export const GLOBAL_BEST_TITLE = {
  off: "Count your scores in the global best?",
  on: "Your scores count in the global best",
} as const;

export function globalBestTerms(sharing: boolean, offer: GlobalBestOffer): string[] {
  return [
    "It's each game's best score of the day, shown to everyone signed in. Scores are self-reported.",
    "Only the number shows, never your name, photo, note or result text. Friends who can see your score may recognize it.",
    sharing
      ? "Scores you posted before you opted in aren't counted."
      : offer === "score"
        ? "This score and every one you post from now on will count. Older scores won't."
        : "Every score you post from now on will count. Older scores won't.",
    "Stop at any time and all your scores drop out right away.",
  ];
}
