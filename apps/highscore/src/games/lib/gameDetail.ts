// Rules for the game detail's header (apps/highscore/CLAUDE.md → "Game detail
// for any game") and the home's "Add more games"
// card. Pure so the components stay thin: the screen passes in what the
// queries returned and draws what comes back.

import type { ChallengeLinkPreview } from "@workshop/shared/challengeLinks";
import type { PokesPerson } from "@workshop/shared/games";
import { challengeAddAction, challengeIsCurrent } from "./challengeLanding";

/** Shown for a person with no usable name. */
const NAMELESS = "Someone";

function nameOf(displayName: string | null | undefined): string {
  return displayName?.trim() || NAMELESS;
}

export interface AlsoPlay {
  /** The (at most two) people named; each name opens their profile. */
  people: { userId: string; name: string }[];
  /** How many more, shown as "+N". */
  more: number;
  /** The whole line as plain text (its accessibility label). */
  text: string;
}

/**
 * "Also play: Sam, Riley +3" — friends who have the game in My Games but are
 * not on the board for the day shown. Null when there is nobody to name.
 */
export function alsoPlayLine(
  friendsWithGame: readonly PokesPerson[],
  boardUserIds: ReadonlySet<string>,
): AlsoPlay | null {
  const all = friendsWithGame
    .filter((f) => !boardUserIds.has(f.id))
    .map((f) => ({ userId: f.id, name: nameOf(f.displayName) }));
  if (all.length === 0) return null;
  const people = all.slice(0, 2);
  const more = Math.max(0, all.length - 2);
  const shown = people.map((p) => p.name).join(", ");
  return { people, more, text: `Also play: ${shown}${more > 0 ? ` +${more}` : ""}` };
}

/**
 * The challenge a `?challenge=<token>` resolved to, when it belongs on this
 * game's detail: the link names this game and the viewer is not the
 * challenger. Anything else (a 404, a token for another game, your own link)
 * is ignored quietly.
 */
export function challengeForGame(
  preview: ChallengeLinkPreview | null | undefined,
  gameId: string,
  viewerId: string | null,
): ChallengeLinkPreview | null {
  if (!preview || preview.game.id !== gameId) return null;
  if (preview.viewer?.isSelf || preview.challenger.userId === viewerId) return null;
  return preview;
}

/**
 * The day a challenge is about: the link's own day while it is the viewer's
 * today (`challengeIsCurrent`, the landing's rule), else the viewer's today: a
 * day-old or day-ahead link opens the game on the current day.
 */
export function challengeDay(challenge: ChallengeLinkPreview, today: string): string {
  return challengeIsCurrent(challenge, today) ? challenge.periodKey : today;
}

/**
 * The banner's one line, or null when it should not show: only on the
 * challenge's day, and only until the viewer has a score for that day.
 */
export function challengeBannerText(input: {
  challenge: ChallengeLinkPreview | null;
  /** The day the board is showing. */
  date: string;
  today: string;
  /** The viewer has a score on the board for `date`. */
  viewerPosted: boolean;
}): string | null {
  const { challenge, date, today, viewerPosted } = input;
  if (!challenge || viewerPosted) return null;
  if (date !== challengeDay(challenge, today)) return null;
  const name = nameOf(challenge.challenger.displayName);
  // The score is for the link's day: only quoted while that day is the viewer's.
  return challenge.score && challengeIsCurrent(challenge, today)
    ? `${name} challenged you. ${challenge.score.display} to beat.`
    : `${name} challenged you to ${challenge.game.title}.`;
}

export interface PinnedChallengeScore {
  userId: string;
  name: string;
  avatarVersion: string | null;
  /** Already formatted by the server (`formatScoreValue`). */
  display: string;
  /**
   * The Add button's words, by the `/c` landing's rule (`challengeAddAction`):
   * "Add {name}" while the link still makes friends at once, else "Send
   * friend request", so the detail and the landing never disagree.
   */
  addLabel: string;
}

/**
 * The challenger's one shared score, pinned on top of the board for a viewer
 * who is not their friend (a friend sees them on the board itself). Only on
 * the link's day while it is the viewer's today, only while the link carries
 * a score, and only when the read knew the viewer (no `viewer` = the
 * relationship is unknown, so nothing is offered).
 */
export function pinnedChallengeScore(input: {
  challenge: ChallengeLinkPreview | null;
  date: string;
  today: string;
  /** The challenger already has a row on the board (they are friends now). */
  challengerOnBoard: boolean;
}): PinnedChallengeScore | null {
  const { challenge, date, today, challengerOnBoard } = input;
  if (!challenge?.score || !challengeIsCurrent(challenge, today) || challengerOnBoard) return null;
  if (!challenge.viewer || challenge.viewer.isFriend) return null;
  if (date !== challenge.periodKey) return null;
  return {
    userId: challenge.challenger.userId,
    name: nameOf(challenge.challenger.displayName),
    avatarVersion: challenge.challenger.avatarVersion,
    display: challenge.score.display,
    // The pending state has its own line ("Request sent"), so only the Add words here.
    addLabel: challengeAddAction({ challenger: challenge.challenger, instant: challenge.instant })
      .label,
  };
}

/** The Add button's state under a pinned score. */
export type PinnedAddState = "add" | "pending" | "accepted";

export function pinnedAddState(
  challenge: ChallengeLinkPreview,
  joined: "accepted" | "pending" | null,
): PinnedAddState {
  if (joined) return joined;
  if (challenge.viewer?.isFriend) return "accepted";
  return challenge.viewer?.requestPending ? "pending" : "add";
}

/** Below this many games the home's "Add more games" card is the large one. */
const ADD_MORE_GAMES_LARGE_BELOW = 3;

export type AddMoreGamesSize = "hero" | "large" | "row";

/** "hero" fills the empty home; "large" under 1–2 games; one quiet row from 3 on. */
export function addMoreGamesSize(gameCount: number): AddMoreGamesSize {
  if (gameCount <= 0) return "hero";
  return gameCount < ADD_MORE_GAMES_LARGE_BELOW ? "large" : "row";
}

interface TeaserGame {
  game: { id: string; title: string; iconUrl: string | null };
  playerCount: number;
  inMyGames: boolean;
}

/**
 * Up to `limit` catalog games for the card's icon strip: ones the viewer does
 * not have, with an icon, most played first (the catalog's own order).
 */
export function catalogTeaser<T extends TeaserGame>(
  games: readonly T[],
  ownedIds: ReadonlySet<string>,
  limit = 4,
): T["game"][] {
  return games
    .filter((g) => !g.inMyGames && !ownedIds.has(g.game.id) && g.game.iconUrl)
    .slice()
    .sort((a, b) => b.playerCount - a.playerCount)
    .slice(0, limit)
    .map((g) => g.game);
}

/**
 * The card's one button, and its only words: the empty home's hero is "Add
 * some games", the card under 1–2 games "Add more games" (operator review).
 */
export function addMoreGamesButtonLabel(size: Exclude<AddMoreGamesSize, "row">): string {
  return size === "hero" ? "Add some games" : "Add more games";
}

/** Actions in the game detail header. */
export interface GameDetailHeaderButtons {
  /** Only a game outside My Games gets a standalone outlined Play button. */
  play: "outlined" | "stacked";
  dayPicker: boolean;
  /** The poke button, which opens the challenge menu. */
  poke: boolean;
  /** The game icon opens Manage library at the saved game. */
  manage: boolean;
}

/**
 * The game detail header. Outside My Games, Play stands alone.
 * In My Games: Play, the day picker, the poke button on
 * a current day whether or not the viewer has posted, and Manage library (the
 * board itself removes nothing). No Copy:
 * the challenge menu's link row is the one place a link is made.
 */
export function gameDetailHeaderButtons(input: {
  inLibrary: boolean;
  /** The day shown is the current one. */
  isToday: boolean;
}): GameDetailHeaderButtons {
  if (!input.inLibrary) {
    return { play: "outlined", dayPicker: false, poke: false, manage: false };
  }
  return { play: "stacked", dayPicker: true, poke: input.isToday, manage: true };
}

/** What the game page draws: the board, or what stands in for it. */
export type BoardPhase = "loading" | "games-error" | "detail-error" | "not-found" | "ready";

/**
 * My Games answers first, because it says whether the game is in it. Only when
 * it is not does the game's own read (`GET /v1/games/:id`) decide. A failed
 * refetch over a list we already have changes nothing.
 */
export function boardPhase(input: {
  /** The list and, for a game outside it, the game's own read. */
  games: { isPending: boolean; isError: boolean; hasData: boolean };
  detail: { loading: boolean; failed: boolean };
  /** The game is known, from either read. */
  hasGame: boolean;
}): BoardPhase {
  const { games, detail, hasGame } = input;
  if (games.isPending) return "loading";
  if (games.isError && !games.hasData) return "games-error";
  if (hasGame) return "ready";
  if (detail.loading) return "loading";
  return detail.failed ? "detail-error" : "not-found";
}

/**
 * How the header fits a phone. The day control sits under the title unless the
 * sidebar has it. `split` gives the title a line of its own above the actions;
 * `tight` keeps a long one beside them in smaller type.
 */
export function boardHeaderLayout(input: {
  title: string;
  buttons: Pick<GameDetailHeaderButtons, "dayPicker" | "poke">;
  wide: boolean;
  available: number;
  fontScale: number;
}): { phonePicker: boolean; split: boolean; tight: boolean } {
  const { title, buttons, wide, available, fontScale } = input;
  const phonePicker = buttons.dayPicker && !wide;
  // At 375pt about 11 pixel glyphs fit beside the actions. Leave extra room
  // for an unbroken word or a name that could otherwise run to three lines.
  const longName = title.length > 18 || /\S{12}/u.test(title);
  const width = available / Math.max(1, fontScale);
  const split = phonePicker && (width < 375 || (buttons.poke && longName && width < 402));
  return { phonePicker, split, tight: !split && longName && buttons.poke && width < 430 };
}
