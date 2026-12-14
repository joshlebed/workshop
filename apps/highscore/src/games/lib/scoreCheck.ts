// Teach v2's "what will this post record" states and their copy (spec:
// docs/highscore-score-validation-spec.md, "States and copy"). Pure — the
// hook (`useScoreCheck`) gathers the inputs, this decides what is shown, and
// the paste sheet, the game board and the share card all render the result.

import type { GameScoreUnit, ScoreInputRejection } from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import type { ScoreFeatureRole } from "@workshop/shared/scoreCandidates";
import type { PreviewAnswer } from "../api/teach";
import { formatGameDateLabel } from "./gameDate";
import type { LocalScoreRead } from "./localRecognition";

export type ScoreCheckView =
  /** Nothing to say: no text yet. */
  | { kind: "none" }
  /** The preview is in flight and still inside the short wait. */
  | { kind: "checking" }
  /** The preview is late or failed — the user posts without it. */
  | { kind: "no_preview" }
  /** The text is only a link or a title: nothing to post yet. */
  | { kind: "no_result_text"; copy: string }
  /** The text positively matches another game; the user chooses where it goes. */
  | { kind: "wrong_game"; copy: string; otherGameId: string; otherTitle: string }
  | { kind: "score"; copy: string; value: number; unit: GameScoreUnit | null }
  | { kind: "no_result"; copy: string }
  | { kind: "unread"; copy: string };

export const SCORE_COPY = {
  noResult: "No score today. This posts and ranks last.",
  unread: "Couldn't read a score. Tap yours:",
  noResultText: "We got the link but not your result. Paste your result to post a score.",
  notRight: "Not right?",
  didNotFinish: "I didn't finish",
  checking: "Checking…",
  pickAnother: "Pick another",
  useAnyway: "Use it anyway",
  fixScore: "Fix score",
  adjusted: "adjusted",
} as const;

/** "Score: 944", "Score: 7 (counted 🏆)" for a computed value, "Score: 23h 00m" for a time. */
export function scoreReadCopy(
  value: number,
  derivation: string | null,
  unit: GameScoreUnit | null = null,
): string {
  const shown = formatScoreValue(value, unit);
  return derivation ? `Score: ${shown} (${derivation})` : `Score: ${shown}`;
}

export function wrongGameCopy(otherTitle: string): string {
  return `This looks like a ${otherTitle} score.`;
}

/** "This is the same result you posted yesterday. Post anyway?" */
export function sameTextCopy(otherDay: string, today: string): string {
  const label = formatGameDateLabel(otherDay, today);
  const when = label === "Yesterday" || label === "Today" ? label.toLowerCase() : `on ${label}`;
  return `This is the same result you posted ${when}. Post anyway?`;
}

const ROLE_NOUN: Partial<Record<ScoreFeatureRole, string>> = {
  puzzle_number: "the puzzle number",
  date: "part of the date",
  streak: "your streak",
  percentile: "a ranking",
};

/** Short tag under a chip the labels say is not the score. */
export const ROLE_TAG: Partial<Record<ScoreFeatureRole, string>> = {
  puzzle_number: "puzzle #",
  date: "date",
  streak: "streak",
  percentile: "ranking",
};

/**
 * "That looks like the puzzle number. Use it anyway?" — null when the label
 * gives no reason to ask (it is the score, or nothing in particular).
 */
export function roleMismatchCopy(role: ScoreFeatureRole | undefined): string | null {
  const noun = role ? ROLE_NOUN[role] : undefined;
  return noun ? `That looks like ${noun}. Use it anyway?` : null;
}

export function rejectedView(reason: ScoreInputRejection): ScoreCheckView {
  // Link-only and title-only are the same thing to the player: the share
  // sheet handed over the page, not the result.
  if (reason === "url_only" || reason === "title_only") {
    return { kind: "no_result_text", copy: SCORE_COPY.noResultText };
  }
  if (reason === "future_day") {
    return { kind: "no_result_text", copy: "That day hasn't happened yet." };
  }
  if (reason === "too_long") {
    return {
      kind: "no_result_text",
      copy: "That's too long to be a result. Paste just the score.",
    };
  }
  return { kind: "none" };
}

function localReadView(read: LocalScoreRead): ScoreCheckView {
  return read.kind === "score"
    ? {
        kind: "score",
        copy: scoreReadCopy(read.value, null, read.unit),
        value: read.value,
        unit: read.unit,
      }
    : { kind: "no_result", copy: SCORE_COPY.noResult };
}

/**
 * Which state the score box is in. Order matters: nothing to post beats
 * everything; a wrong-game match is settled before the reading is shown
 * (the reading is of the wrong game's text); then what the parser made of it.
 */
export function resolveScoreCheck(input: {
  empty: boolean;
  /** The server's answer for the text on screen; undefined while it is out. */
  answer: PreviewAnswer | null | undefined;
  /** The short wait for the preview has run out. */
  waitedOut: boolean;
  /** The user chose "Post here anyway". */
  wrongGameDismissed: boolean;
  /**
   * The games list already says this game has no parser. Nothing can read its
   * texts, so there is nothing to wait for: the picker's state is known the
   * moment there is text, whatever the network is doing.
   */
  knownUntaught?: boolean;
  /**
   * What this device read with the game's own parse code. Shown whenever the
   * server has not answered — on its way, late, or failed — so a recognized
   * share states its score at once; the server's answer replaces it.
   */
  localRead?: LocalScoreRead | null;
}): ScoreCheckView {
  if (input.empty) return { kind: "none" };
  if (input.answer === undefined || input.answer === null) {
    if (input.localRead) return localReadView(input.localRead);
    if (input.answer === null) return { kind: "no_preview" };
    if (input.knownUntaught) return { kind: "unread", copy: SCORE_COPY.unread };
    return input.waitedOut ? { kind: "no_preview" } : { kind: "checking" };
  }
  if (input.answer.kind === "rejected") return rejectedView(input.answer.reason);

  const { preview } = input.answer;
  const other = preview.teach?.wrongGame;
  if (other && !input.wrongGameDismissed) {
    return {
      kind: "wrong_game",
      copy: wrongGameCopy(other.game.title),
      otherGameId: other.game.id,
      otherTitle: other.game.title,
    };
  }
  if (preview.parseStatus === "score" && preview.scoreValue !== null) {
    return {
      kind: "score",
      copy: scoreReadCopy(
        preview.scoreValue,
        preview.teach?.derivation ?? null,
        preview.scoreUnit ?? null,
      ),
      value: preview.scoreValue,
      unit: preview.scoreUnit ?? null,
    };
  }
  if (preview.parseStatus === "no_result") return { kind: "no_result", copy: SCORE_COPY.noResult };
  return { kind: "unread", copy: SCORE_COPY.unread };
}

/**
 * The line that states a row's score in words ("Score: 270"), or null when
 * the row needs none.
 *
 * - A picked "I didn't finish" always says so.
 * - In a game with no formatter every read row says it, however the row came
 *   to be read (at upload, by a pick, by the re-read after a teach, by the
 *   one-off re-read). Without a formatter a row's text is only the cleaned
 *   share, so two rows of one board must not differ by who happened to pick.
 * - In a game with a formatter the row's text already is the score, so only a
 *   pick the parser disagrees with (`adjusted`) says it: the number on the row
 *   may then not be the one that counts. A pick the parser agrees with is
 *   shown exactly like the parsed rows beside it. (The row that taught a
 *   parser stays `picked` for teach's bookkeeping; the board must not single
 *   it out — Size It Up, 2026-11-03.)
 *
 * `everyRow` is the account's teach capability: without it only picked rows
 * get the line, as before.
 */
export function scoreLineLabel(
  entry: {
    scoreSource?: string | undefined;
    parseStatus?: string | undefined;
    scoreValue: number | null;
    adjusted?: boolean | undefined;
  },
  game: { hasFormatter?: boolean | undefined; scoreUnit?: GameScoreUnit | null | undefined },
  everyRow: boolean,
): string | null {
  const shown = (value: number) => `Score: ${formatScoreValue(value, game.scoreUnit)}`;
  if (entry.scoreSource === "picked") {
    if (entry.parseStatus === "no_result") return "Didn't finish";
    if (entry.scoreValue === null) return null;
    if (game.hasFormatter === true && !entry.adjusted) return null;
    return shown(entry.scoreValue);
  }
  if (!everyRow || game.hasFormatter !== false) return null;
  if (entry.parseStatus === "no_result") return "No score";
  if (entry.parseStatus !== "score" || entry.scoreValue === null) return null;
  return shown(entry.scoreValue);
}

/**
 * The one state in which the Post button waits: the server has said there is
 * nothing to post (a link or a title with no result in it). Everything else —
 * a preview still on its way, a wrong-game match — is advice, not a gate: the
 * server parses the text at upload whether or not a preview ran, a post made
 * under a wrong-game warning is recorded as "posted here anyway", and a wrong
 * reading is one tap to fix from the row. Posting is never blocked on a
 * round trip.
 */
export function blocksPosting(view: ScoreCheckView): boolean {
  return view.kind === "no_result_text";
}
