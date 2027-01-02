// Games surface (spec §3) — shared types + the URL normalizer that dedupes
// the global game catalog. Pure runtime module exported via the `./games`
// subpath (like `./constants`): Metro can't resolve the barrel's `.js`
// re-exports, so the client must import this file directly —
// `import { normalizeGameUrl } from "@workshop/shared/games"`.

import { optional, orElse, rows } from "@workshop/shared/lenient";
import { z } from "zod";
import type { GameScoreEntrySource } from "./constants.js";
import type { GameRecognizer } from "./gameRecognition.js";
import type { ScoreFeature, ScoreFeatureRole, ScorePick } from "./scoreCandidates.js";
import type { ScoreSpec } from "./scoreParsing.js";
import type { SummarySpec } from "./summarySpec.js";

// Response schemas
//
// Shapes the clients read through `apiRequestParsed` are schemas here, and
// their types are inferred. Rules for a new or changed field:
//
// - Required only when the row means nothing without it (ids, title, day).
// - Otherwise give it a neutral fallback (`orElse`, `optional`), so a value
//   from a newer server costs that field, not the row or the screen.
// - `.default(x)` marks a field older servers left out.
// - A new field is `optional(...)`. Fields a schema doesn't name are dropped.
//
// Backend route tests read real responses with `expectContract`, which fails
// on any field these schemas drop, replace or fill in.

const GAME_SCORE_DIRECTIONS = ["asc", "desc"] as const;
export type GameScoreDirection = (typeof GAME_SCORE_DIRECTIONS)[number];

const nullableText = orElse(z.string().nullable().default(null), null);
const nullableNumber = orElse(z.number().nullable().default(null), null);
const flag = orElse(z.boolean().default(false), false);

/**
 * A stored spec, checked only as far as its interpreter needs: that skips a
 * rule it doesn't know. The full schemas compile every pattern, which is too
 * slow for each game of each response.
 */
function specSchema<Spec extends ScoreSpec | SummarySpec>() {
  const isSpec = (value: unknown): value is Spec =>
    typeof value === "object" &&
    value !== null &&
    "rules" in value &&
    Array.isArray(value.rules) &&
    value.rules.every((rule) => typeof rule === "object" && rule !== null);
  return orElse(z.custom<Spec>(isSpec).nullable().default(null), null);
}

/**
 * What a game's numeric score measures, when it is not a plain number. Set
 * by an accepted teach whose pick was a time (`0:42`, `23h 00m` — stored in
 * seconds) or by the registry; clients show such a score as a time.
 */
export const GAME_SCORE_UNITS = ["seconds"] as const;
export type GameScoreUnit = (typeof GAME_SCORE_UNITS)[number];

/**
 * A score the way a row shows it: `944` for a number; for seconds `0:42`
 * under an hour and `23h 00m` (`1h 05m 30s` when the seconds matter) past it.
 */
export function formatScoreValue(value: number, unit: GameScoreUnit | null | undefined): string {
  if (unit !== "seconds" || !Number.isFinite(value) || value < 0) return value.toLocaleString();
  const total = Math.round(value);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (h === 0) return `${m}:${two(s)}`;
  return s === 0 ? `${h}h ${two(m)}m` : `${h}h ${two(m)}m ${two(s)}s`;
}

/** A row in the global game catalog, deduped by `normalizedUrl`. */
export const gameSchema = z.object({
  id: z.string(),
  /** Canonical display/link URL (original scheme preserved). */
  url: z.string(),
  /** Dedup key — see `normalizeGameUrl`. */
  normalizedUrl: z.string(),
  title: z.string(),
  iconUrl: nullableText,
  /** Key into the shared game registry; null for unknown games. */
  gameKey: nullableText,
  /** The fallback is what the server stores for a direction it doesn't know. */
  scoreDirection: orElse(z.enum(GAME_SCORE_DIRECTIONS), "desc"),
  /**
   * Set when the score is a time in seconds (an accepted teach from a time
   * pick, or the registry); null for a plain number. Absent from older servers.
   */
  scoreUnit: optional(z.enum(GAME_SCORE_UNITS).nullable()),
  /**
   * User-taught parser spec (games the registry doesn't know). Null when
   * unset — and always null for registry games, whose specs live in code.
   */
  scoreSpec: specSchema<ScoreSpec>(),
  /**
   * User-taught recap formatter (the display-side twin of `scoreSpec`) —
   * which share lines the leaderboard rows / clipboard recaps keep. Null when
   * unset (full-text fallback); always null for registry games, whose
   * `formatShareBody` formatters live in code.
   */
  summarySpec: specSchema<SummarySpec>(),
  /**
   * The game has stored parse code — from the registry seed, a taught spec,
   * an operator, or teach v2. A client must not offer the old first-teach
   * flow for such a game even when `scoreSpec` is null: the server refuses a
   * non-admin teach over existing code. Absent from older servers.
   */
  hasParser: optional(z.boolean()),
  /**
   * The game has stored format code, so a row's `scoreSummary` is a recap
   * written for display and carries the score itself. Without one the summary
   * is just the cleaned share text — the client then says "Score: N" on the
   * row, for every player alike. Absent from older servers.
   */
  hasFormatter: optional(z.boolean()),
  createdAt: z.string(),
});
export type Game = z.infer<typeof gameSchema>;

/** Per-user membership of a game in "My Games" (ordered selection). */
const userGameSchema = z.object({
  gameId: z.string(),
  position: nullableNumber,
  addedAt: z.string(),
});
export type UserGame = z.infer<typeof userGameSchema>;

/**
 * What a game's stored parse code made of a score's text: a number
 * (`scoreValue`), a real share with no score — a loss (`no_result`), or text
 * the code could not read (`failed`; the row is unranked).
 */
const SCORE_PARSE_STATUSES = ["score", "no_result", "failed"] as const;
export type ScoreParseStatus = (typeof SCORE_PARSE_STATUSES)[number];

/**
 * The server-computed reading of a score. Present only on scores the server
 * parsed with the game's stored code; absent on scores the legacy parser
 * wrote, where a null `scoreValue` can mean a loss or an unread share and
 * the client still formats `scoreRaw` itself.
 */
const scoreCodeFieldsSchema = z.object({
  /** One this client doesn't know reads as absent: it formats `scoreRaw` itself. */
  parseStatus: optional(z.enum(SCORE_PARSE_STATUSES)),
  /**
   * The text to show for this score — the game's formatter output, or the
   * cleaned raw text when it has none. Null = nothing worth showing (a
   * URL-only share). Only meaningful when `parseStatus` is present.
   */
  scoreSummary: optional(z.string().nullable()),
});
export type ScoreCodeFields = z.infer<typeof scoreCodeFieldsSchema>;

/** Where a score's value came from: the game's parser, or the player's own pick. */
const SCORE_SOURCES = ["parsed", "picked"] as const;
export type ScoreSource = (typeof SCORE_SOURCES)[number];

/**
 * Teach v2's additions to a score, present only for a caller it is on for.
 * `parseStatus: "failed"` is what the product calls *unread*.
 */
const scorePickFieldsSchema = z.object({
  scoreSource: optional(z.enum(SCORE_SOURCES)),
  /** The player picked this score and the game's parser reads the text differently. */
  adjusted: optional(z.boolean()),
});
export type ScorePickFields = z.infer<typeof scorePickFieldsSchema>;

/** One posted score: `(gameId, userId, periodKey)` is the identity. */
const gameScoreSchema = z.object({
  ...scoreCodeFieldsSchema.shape,
  ...scorePickFieldsSchema.shape,
  gameId: z.string(),
  userId: z.string(),
  periodKey: z.string(),
  scoreValue: nullableNumber,
  scoreRaw: z.string(),
  /** The player's own note on this score (see `SCORE_NOTE_MAX_LENGTH`). Absent from older servers. */
  note: optional(z.string().nullable()),
  noteSpoiler: optional(z.boolean()),
  createdAt: z.string(),
  /** The revision the next post names (`expectedUpdatedAt`), so it has no fallback. */
  updatedAt: z.string(),
});
export type GameScore = z.infer<typeof gameScoreSchema>;

/**
 * One emoji's worth of reactions on a single score, aggregated for display.
 * Reactions are one-per-reactor (tapback model), so a given reactor appears in
 * at most one summary per score, and `viewerReacted` flags the summary holding
 * the viewer's own current reaction. Reactors stay inside the friend graph.
 */
const scoreReactionSummarySchema = z.object({
  emoji: z.string(),
  count: z.number(),
  reactors: rows(z.object({ userId: z.string(), displayName: nullableText })),
  viewerReacted: flag,
});
export type ScoreReactionSummary = z.infer<typeof scoreReactionSummarySchema>;

/** Credit includes teammates. Only entry.userId owns the result. */
export function hasScoreCredit(
  entry: Pick<GameStandingsEntry, "userId" | "playedWith">,
  userId: string | undefined | null,
): boolean {
  return entry.userId === userId || !!entry.playedWith?.some((p) => p.userId === userId);
}

/**
 * One row of a game's standings for a period. Covers the viewer and their
 * friends (G2a); the entry shape is the same either way.
 */
const gameStandingsEntrySchema = z.object({
  ...scoreCodeFieldsSchema.shape,
  ...scorePickFieldsSchema.shape,
  /** When true, the first visible teammate leads the byline. Ownership stays with userId. */
  viaTeammate: optional(z.boolean()),
  /**
   * Only this viewer can answer this invitation on the original score. Goes
   * into the answer's URL, so anything but an id reads as absent.
   */
  inviteId: optional(z.uuid()),
  /** Only the original poster can see unanswered invitations. */
  pendingInvites: optional(
    rows(
      z.object({
        userId: z.string(),
        displayName: nullableText,
        invitedAt: optional(z.string()),
      }),
    ),
  ),
  /** Accepted players, with the viewer's connections first. Older responses omit avatarVersion. */
  playedWith: optional(
    rows(
      z.object({
        userId: z.string(),
        displayName: nullableText,
        avatarVersion: optional(z.string().nullable()),
      }),
    ),
  ),
  /** The owner alone may change or delete this score. */
  userId: z.string(),
  displayName: nullableText,
  /**
   * Short content hash of the player's profile picture, or null when they have
   * none. Clients build the avatar image URL from it (`userAvatarImageUrl`):
   * null skips the fetch (no 404 → initials latch), and a new photo yields a
   * new URL so every already-mounted row re-fetches instead of keeping the
   * cached/failed image for the old one.
   */
  avatarVersion: nullableText,
  scoreRaw: nullableText,
  scoreValue: nullableNumber,
  /**
   * Standard competition rank (1, 2, 2, 4); null when no numeric score. With
   * teach v2 on for the viewer, a `no_result` row ranks in last place and only
   * a `failed` (unread) row has no rank.
   */
  rank: nullableNumber,
  updatedAt: nullableText,
  /**
   * Emoji reactions on this score from people inside the viewer's friend
   * graph (G2c). Always present; empty when nobody has reacted.
   */
  reactions: orElse(rows(scoreReactionSummarySchema).default([]), []),
  /** Replies visible to this viewer, excluding the player's note. Absent on older servers. */
  commentCount: optional(z.number()),
  /**
   * The player's own note on this score — "no hints", "played together",
   * "left hand only". Context for friends; it never changes the score or the
   * rank. Null when there is none; absent from older servers.
   */
  note: optional(z.string().nullable()),
  noteSpoiler: optional(z.boolean()),
});
export type GameStandingsEntry = z.infer<typeof gameStandingsEntrySchema>;

/** A period's standings block for one game — drives the leaderboard card. */
const gameStandingsSchema = z.object({
  periodKey: z.string(),
  entries: rows(gameStandingsEntrySchema),
  viewerHasPlayed: flag,
  /**
   * The viewer's current consecutive-day play streak for this game, as of
   * `periodKey` (see `computeGameStreak`). 0 when the run has lapsed (last play
   * older than the day before `periodKey`) or they've never played. Drives the
   * Games-home streak flame next to the title — a "play today to keep it" CTA.
   */
  viewerStreak: orElse(z.number().default(0), 0),
});
export type GameStandings = z.infer<typeof gameStandingsSchema>;

/** `GET /v1/games` — one element per game in My Games, in my order. */
const myGameSchema = z.object({
  ...userGameSchema.shape,
  game: gameSchema,
  standings: gameStandingsSchema,
  /**
   * Friends the viewer already poked or challenged in this game on
   * `periodKey` (the home row hands' "sent" state). Present exactly when
   * `GamesResponse.nudges` is.
   */
  nudgedUserIds: optional(rows(z.string())),
  /**
   * The subset of `nudgedUserIds` that were challenges (the rest were
   * pokes), so a lit hand can say which it was. Absent on older servers: read
   * as pokes.
   */
  challengedUserIds: optional(rows(z.string())),
  /**
   * How many days of this game the viewer has posted a score for in the last
   * `RECENT_SCORE_DAYS`, counting `periodKey` itself. Absent on older servers.
   */
  recentScoreCount: optional(z.int().nonnegative()),
  /** The day (`YYYY-MM-DD`) of the viewer's latest score; null = none. Absent on older servers. */
  lastPlayedOn: optional(
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  ),
});
export type MyGame = z.infer<typeof myGameSchema>;

/** The window `MyGame.recentScoreCount` counts. */
export const RECENT_SCORE_DAYS = 30;

/**
 * `PUT /v1/games/order` — save the whole order of My Games. The library may
 * have changed on another device since the list was read: an id that is not in
 * it is ignored (saving an order never adds a game), and a game the list
 * leaves out keeps its place after the listed ones.
 */
export interface SetGameOrderRequest {
  gameIds: string[];
}

export interface SetGameOrderResponse {
  /** My Games in the order saved. */
  gameIds: string[];
}

/**
 * Which optional Games features the server has on for this caller. A client
 * reads these before using a feature's endpoints, so a caller without one
 * never requests it (and never sees its 404).
 */
const gamesCapabilitiesSchema = z.object({
  /** `POST /v1/games/recognize` answers for this caller. */
  recognition: flag,
  /**
   * The server parses this caller's scores with stored game code, and
   * `POST /v1/games/:id/scores/preview` answers. Absent from servers that
   * predate it — treat that as off.
   */
  codeParsing: optional(z.boolean()),
  /**
   * Teach v2 is on for this caller: score previews with candidates, the
   * picker, "Fix score" and the teach endpoints. Absent from older servers.
   */
  teach: optional(z.boolean()),
});
export type GamesCapabilities = z.infer<typeof gamesCapabilitiesSchema>;

/**
 * The viewer's poke and challenge allowance for the day on the Games home,
 * present on a current day. Which friends were already nudged is per game
 * (`MyGame.nudgedUserIds`). Null means unlimited, so neither count has a
 * fallback: an allowance that can't be read is absent.
 */
const gamesNudgeAllowanceSchema = z.object({
  /** Daily allowance, pokes and challenges combined; null = unlimited (admin). */
  limit: z.number().nullable(),
  /** Left today across every game; null = unlimited. */
  remaining: z.number().nullable(),
  /** Always true; kept for apps on older JS (`GameNudgeState.canSend`). */
  canSend: orElse(z.boolean().default(true), true),
});
export type GamesNudgeAllowance = z.infer<typeof gamesNudgeAllowanceSchema>;

/** A leaderboard can appear on Home without a saved library membership. */
const homeGameSchema = myGameSchema.omit({ position: true, addedAt: true });
export type HomeGame = z.infer<typeof homeGameSchema>;

export const gamesResponseSchema = z.object({
  /** Today's invitations for games outside My Games, removed on answer. */
  invitedGames: optional(rows(homeGameSchema)),
  periodKey: z.string(),
  games: rows(myGameSchema, { failWhenNoneRead: true }),
  /** Absent from servers that predate capabilities — treat that as all off. */
  capabilities: optional(gamesCapabilitiesSchema),
  /**
   * On a current day: the viewer's poke and challenge allowance. Absent
   * otherwise (older servers, past days).
   */
  nudges: optional(gamesNudgeAllowanceSchema),
  /** The inbox badge (`InboxResponse.unreadCount`), so home needs no second request. */
  inboxUnread: optional(z.number()),
});
export type GamesResponse = z.infer<typeof gamesResponseSchema>;

/**
 * The viewer's nudge allowance and what they can still do on one board. As in
 * `GamesNudgeAllowance`, neither count has a fallback.
 */
const gameNudgeStateSchema = z.object({
  /** Daily allowance; null = unlimited (admin). */
  limit: z.number().nullable(),
  /** Nudges left today across every game; null = unlimited. */
  remaining: z.number().nullable(),
  /** Friends on this board the viewer has already nudged today. */
  nudgedUserIds: rows(z.string()),
  /**
   * The subset of `nudgedUserIds` that were challenges (the rest were pokes).
   * Absent on older servers.
   */
  challengedUserIds: optional(rows(z.string())),
  /**
   * Friends on this board who can be nudged: every one of them (the recipient
   * needs nothing). Kept for JS that still reads it to light a hand.
   */
  reachableUserIds: orElse(rows(z.string()).default([]), []),
  /**
   * Always true. Until Dec 2026 this said whether the viewer had a device
   * registered for notifications, which sending then required. Apps still on
   * that JS hold the send when it is false, so the server keeps sending it
   * (as true); nothing current reads it.
   */
  canSend: orElse(z.boolean().default(true), true),
});
export type GameNudgeState = z.infer<typeof gameNudgeStateSchema>;

/** `GET /v1/games/:id/leaderboard?period=` */
export const gameLeaderboardResponseSchema = z.object({
  gameId: z.string(),
  periodKey: z.string(),
  entries: rows(gameStandingsEntrySchema, { failWhenNoneRead: true }),
  /**
   * Present only when the viewer may nudge on this board: they have played
   * this game on `periodKey` and the day is still current. Absent on older
   * servers and on past days — treat that as "no nudging".
   */
  nudges: optional(gameNudgeStateSchema),
});
export type GameLeaderboardResponse = z.infer<typeof gameLeaderboardResponseSchema>;

/** Longest player note on a score, in characters (code points). */
export const SCORE_NOTE_MAX_LENGTH = 80;

/**
 * A typed note as it is stored: every run of whitespace (line breaks
 * included) becomes one space, and the ends are trimmed. Empty = no note.
 * The server applies the same rule, so a client counter that uses it agrees.
 */
export function normalizeScoreNote(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Length of a note as the server counts it (code points, not UTF-16 units). */
export function scoreNoteLength(note: string): number {
  return [...note].length;
}

/**
 * `PUT /v1/games/:id/scores/:periodKey/note` — set or clear the caller's note
 * on their own score for that day. `null` or blank clears it. Never changes
 * the score, its rank or its "posted" time.
 */
export interface SetScoreNoteRequest {
  note: string | null;
  noteSpoiler?: boolean;
}

export const setScoreNoteResponseSchema = z.object({
  note: z.string().nullable(),
  noteSpoiler: optional(z.boolean()),
});
export type SetScoreNoteResponse = z.infer<typeof setScoreNoteResponseSchema>;

/** `POST /v1/games/:id/nudges` */
export interface SendGameNudgeRequest {
  userId: string;
  periodKey: string;
}

/** `game_nudges.kind`: players see "poke" and "challenge", never "nudge". */
const GAME_NUDGE_KINDS = ["poke", "challenge"] as const;
export type GameNudgeKind = (typeof GAME_NUDGE_KINDS)[number];

export const sendGameNudgeResponseSchema = z.object({
  nudges: gameNudgeStateSchema,
  /**
   * What the send was, decided by the server: `poke` when the friend had
   * already posted that game that day, `challenge` when they had not (or do
   * not have the game). Absent on older servers (a poke).
   */
  kind: optional(z.enum(GAME_NUDGE_KINDS)),
  // No `pushed`: a sender never learns whether the friend has notifications.
  // The server still records it on `game_nudges.pushed` for the operator's
  // digest.
});
export type SendGameNudgeResponse = z.infer<typeof sendGameNudgeResponseSchema>;

/** A person as the pokes v2 surfaces list them. */
const pokesPersonSchema = z.object({
  id: z.string(),
  displayName: nullableText,
  /** Build the picture URL with `userAvatarImageUrl(id, avatarVersion)`; null = no picture. */
  avatarVersion: nullableText,
});
export type PokesPerson = z.infer<typeof pokesPersonSchema>;

/** `GET /v1/games/:id/challenge-candidates?periodKey=` row. */
export interface ChallengeCandidate extends PokesPerson {
  /** The viewer already challenged them on this game that day. */
  challenged: boolean;
}

/**
 * `GET /v1/games/:id/challenge-candidates?periodKey=`: the viewer's friends
 * who have not posted this game that day, in the challenge menu's two
 * sections. Each is sorted by days they posted this game in the last 30, then
 * days they posted any game in the last 30, then name.
 */
export interface ChallengeCandidatesResponse {
  gameId: string;
  periodKey: string;
  /** Friends with the game in My Games. */
  withGame: ChallengeCandidate[];
  /** Friends without it (the client shows 20, then "Show all"). */
  withoutGame: ChallengeCandidate[];
  allowance: GamesNudgeAllowance;
}

/**
 * `GET /v1/games/:id`: one game whether or not it is in the viewer's My
 * Games, for the game detail's "not in My Games" state.
 */
export const gameDetailResponseSchema = z.object({
  game: gameSchema,
  inLibrary: flag,
  /** The viewer's friends who have it in My Games (blocks excluded), by name. */
  friendsWithGame: orElse(rows(pokesPersonSchema).default([]), []),
});
export type GameDetailResponse = z.infer<typeof gameDetailResponseSchema>;

/** The game an inbox row is about. */
export interface InboxGame {
  id: string;
  title: string;
  iconUrl: string | null;
}

interface InboxItemBase {
  /** Stable across reads, for list keys. */
  id: string;
  /** When it happened (ISO). Rows newer than `openedAt` are unread. */
  at: string;
  /** Who sent it, accepted, or joined. */
  user: PokesPerson;
}

/** A poke or challenge the viewer received. Opens the game for `periodKey`. */
export interface InboxNudgeItem extends InboxItemBase {
  kind: GameNudgeKind;
  game: InboxGame;
  periodKey: string;
}

/** A later reply on a score the viewer has commented on. */
export interface InboxScoreReplyItem extends InboxItemBase {
  kind: "score_reply";
  game: InboxGame;
  periodKey: string;
  ownerId: string;
}

/** "{name} accepted your friend request". Opens their profile. */
export interface InboxFriendAcceptedItem extends InboxItemBase {
  kind: "friend_accepted";
}

/** "{name} joined through your {game} challenge". Opens their profile. */
export interface InboxLinkJoinedItem extends InboxItemBase {
  kind: "link_joined";
  game: InboxGame;
  periodKey: string;
}

/**
 * A message from the HighScore team: an answer to the viewer's feedback, or a
 * direct message. `user` is the team (`displayName` "HighScore", no picture),
 * never the admin's own account. Opens the thread on `/feedback`.
 */
export interface InboxTeamMessageItem extends InboxItemBase {
  kind: "team_message";
  /** The feedback the message answers; null for a direct message. */
  feedbackId: string | null;
  /** The message, cut to `INBOX_MESSAGE_PREVIEW_CHARS`. */
  text: string;
  /**
   * The display name of the admin who wrote it, as it is now. Null when
   * unknown; absent from older servers. Clients say "{name} (HighScore dev)",
   * else the team's name.
   */
  adminName?: string | null;
}

export type InboxItem =
  | InboxNudgeItem
  | InboxScoreReplyItem
  | InboxFriendAcceptedItem
  | InboxLinkJoinedItem
  | InboxTeamMessageItem;

/** `GET /v1/inbox`: received items from the last `INBOX_DAYS`, newest first. */
export interface InboxResponse {
  items: InboxItem[];
  /** Items newer than `openedAt` (all of them when it is null). */
  unreadCount: number;
  /** When the viewer last opened the inbox; null = never. */
  openedAt: string | null;
}

/** `POST /v1/inbox/opened` */
export interface InboxOpenedResponse {
  /** The new stamp; while impersonating nothing is written and this is the stored one. */
  openedAt: string | null;
}

/**
 * `details.reason` on a refused nudge: 409, except 429 for `daily_limit`.
 * `sender_unreachable` (the sender had no device) was retired in Dec 2026: a
 * send never depends on the sender's notifications.
 */
export type GameNudgeRefusal = "not_played" | "already_nudged" | "daily_limit";

/** `POST /v1/games` / `PUT /v1/games/:id/scores` responses. */
export const addGameResponseSchema = z.object({
  game: gameSchema,
  userGame: userGameSchema,
});
export type AddGameResponse = z.infer<typeof addGameResponseSchema>;

/** What the client should do after a pick was stored. */
const scoreTeachHintSchema = z.object({
  /** The pick can teach the game's parser: call `POST /v1/games/:id/parser/teach`. */
  eligible: z.boolean(),
  /** The game has no parser yet, so this teach also sets which way scores rank. */
  needsDirection: z.boolean(),
  suggestedDirection: orElse(z.enum(GAME_SCORE_DIRECTIONS).nullable(), null),
});
export type ScoreTeachHint = z.infer<typeof scoreTeachHintSchema>;

/** Post-hoc advice about a score that was posted before its preview arrived. */
const postedScoreCheckSchema = z.object({
  /** The text positively matches a different game. */
  wrongGame: orElse(z.object({ game: gameSchema, inMyGames: z.boolean() }).nullable(), null),
  /** Another day the caller already posted this exact text to this game. */
  sameTextPeriodKey: nullableText,
});
export type PostedScoreCheck = z.infer<typeof postedScoreCheckSchema>;

/**
 * The score is already stored when a client reads this, and a failed parse
 * would tell the player it wasn't. So only an unreadable `score` fails: the
 * other fields are shortcuts, and the next read of the board makes up for one
 * that is missing.
 */
export const upsertGameScoreResponseSchema = z.object({
  /** Membership when posting itself added the game to the player's library. */
  added: optional(addGameResponseSchema),
  score: gameScoreSchema,
  /** Present when the request carried a pick (teach v2). */
  teach: optional(scoreTeachHintSchema),
  /**
   * The game's standings for the posted day as `GET /v1/games` would return
   * them, ranked, with the new row in place (teach v2 write path). Lets the
   * client write the server's ranking into its cached list at once instead
   * of refetching every game.
   */
  standings: optional(gameStandingsSchema),
  /**
   * What a preview would have said, for a post made without seeing one
   * (`previewSeen` not true) — the client shows it on the row after the
   * fact. Absent when the client already saw the preview for this text.
   */
  check: optional(postedScoreCheckSchema),
});
export type UpsertGameScoreResponse = z.infer<typeof upsertGameScoreResponseSchema>;

/** `DELETE /v1/games/:id/scores/:periodKey`. */
export const clearGameScoreResponseSchema = z.object({
  ok: z.literal(true),
  /**
   * The game's standings for that day without the cleared row, ranked as
   * `GET /v1/games/:id/leaderboard` returns them. Absent on older servers and
   * when the game does not exist.
   */
  standings: optional(gameStandingsSchema),
});
export type ClearGameScoreResponse = z.infer<typeof clearGameScoreResponseSchema>;

// ---------------------------------------------------------------------------
// Teach v2 — previews, the candidate picker, picks and parser teaching. Every
// endpoint 404s unless `capabilities.teach` is true for the caller.
// ---------------------------------------------------------------------------

/** Why the server refused a score text before running any code. */
export type ScoreInputRejection = "empty" | "url_only" | "title_only" | "too_long" | "future_day";

/** `details` of the 400 a rejected score text gets (`code: "VALIDATION"`). */
export interface ScoreInputRejectedDetails {
  code: "SCORE_INPUT_REJECTED";
  reason: ScoreInputRejection;
}

/** Where a preview was asked from — logged, never changes the answer. */
export type ScoreEntryPoint = "paste" | "share" | "fix";

/** What teach v2 adds to a score preview (`GameScorePreview.teach`). */
export interface ScorePreviewTeach {
  /** How a computed value was derived ("counted 🏆"); null for a literal number. */
  derivation: string | null;
  /** Everything in the text that could be the score, computed by the server. */
  candidates: ScoreFeature[];
  /** Set when the text positively matches a different game. */
  wrongGame: { game: Game; inMyGames: boolean } | null;
  /** Another day the caller already posted this exact text to this game. */
  sameTextPeriodKey: string | null;
  /** False when the game has no parser yet — a pick here is its first teach. */
  hasParser: boolean;
}

/** `POST /v1/games/score-preview` — the share flow: text with no game chosen yet. */
export interface SharePreviewRequest {
  scoreRaw: string;
  periodKey: string;
}

export interface SharePreviewResponse {
  match: RecognizedGame | null;
  /** The preview for the recognised game; null when no game was recognised. */
  preview: GameScorePreview | null;
}

/** `POST /v1/games/:id/scores/candidates` — the picker's role labels (LLM step 1). */
export interface ScoreCandidatesResponse {
  candidates: ScoreFeature[];
  /** Role per candidate id; empty when the labels did not arrive in time. */
  roles: Record<string, ScoreFeatureRole>;
  /** The candidate to pre-select, when the labels named one. */
  scoreId: string | null;
  labelled: boolean;
}

/** `PUT /v1/games/:id/scores` body. `pick` and the rest are teach v2 only. */
export const MAX_SCORE_INVITEES = 20;
export interface UpsertGameScoreRequest {
  /** Initial invitations on insert. Use the separate invitations endpoint for a saved score. */
  invitations?: { recipientIds: string[]; offsetMinutes: number; shareNote?: boolean };
  periodKey: string;
  scoreRaw: string;
  pick?: ScorePick;
  /** The role label the player overrode ("That looks like the puzzle number. Use it anyway?"). */
  overrodeRole?: ScoreFeatureRole;
  /** Whether the player saw a preview before posting. */
  previewSeen?: boolean;
  /** The wrong-game warning the player answered, if one was shown. */
  wrongGame?: { gameId: string; choice: "here" | "there" };
  /** The surface the post came from (share-panel adoption observability). */
  entrySource?: GameScoreEntrySource;
  /** The player's note (`SCORE_NOTE_MAX_LENGTH`). Absent keeps the stored one; null clears it. */
  note?: string | null;
  noteSpoiler?: boolean;
  /**
   * Optimistic concurrency: the `updatedAt` of the caller's row the player
   * saw, or null when they saw none. The post lands only while the row is
   * still that revision, or already holds this post (a retry whose response
   * was lost); otherwise it is refused with a 409 whose `details` are
   * `ScoreConflictDetails`. Absent = unconditional, as older clients post.
   */
  expectedUpdatedAt?: string | null;
}

/** `details.code` of the 409 a post with a stale `expectedUpdatedAt` gets. */
export const SCORE_CONFLICT_CODE = "SCORE_CONFLICT";

/** `details` of that 409: what is stored now (null = no score), for the client to show. */
export interface ScoreConflictDetails {
  code: typeof SCORE_CONFLICT_CODE;
  current: GameScore | null;
}

/** `POST /v1/games/:id/scores/:periodKey/pick` — "Fix score" on the caller's own row. */
export interface ApplyScorePickRequest {
  pick: ScorePick;
  overrodeRole?: ScoreFeatureRole;
}

export const applyScorePickResponseSchema = z.object({
  score: gameScoreSchema,
  /** The pick is stored either way; a hint that can't be read offers no teach. */
  teach: orElse(scoreTeachHintSchema, {
    eligible: false,
    needsDirection: false,
    suggestedDirection: null,
  }),
});
export type ApplyScorePickResponse = z.infer<typeof applyScorePickResponseSchema>;

/** `POST /v1/games/:id/parser/teach` — teach from the caller's own picked score. */
export interface TeachParserRequest {
  periodKey: string;
  /** Confirmed by the player on a first teach. */
  scoreDirection?: GameScoreDirection;
}

export type TeachOutcome =
  /** New parser code passed every gate and is live. */
  | "accepted"
  /** A second user agreed: the parser switched over an earlier conflicting pick. */
  | "switched"
  /** Contradicts another player's confirmed pick; the game is flagged, nothing changed. */
  | "conflict"
  /** No code passed the gates; the game is unchanged. */
  | "rejected"
  /** The model was unreachable or slow; the game is unchanged. */
  | "unavailable"
  /** The parser already reads this pick; nothing to do. */
  | "not_needed"
  /** This pick cannot train the parser (the text does not name the game). */
  | "not_eligible";

export interface TeachParserResponse {
  outcome: TeachOutcome;
  game: Game;
  /** The caller's score after the teach (unchanged unless the parser now agrees with it). */
  score: GameScore;
}

/** `PUT /v1/games/:id/score-direction` — from the game's "…" menu. */
export interface SetScoreDirectionRequest {
  scoreDirection: GameScoreDirection;
}

export interface SetScoreDirectionResponse {
  game: Game;
  /** False when the change is held until a second user asks for the same one. */
  applied: boolean;
}

/** `POST /v1/games/:id/scores/preview` — what posting this text would store. */
export interface PreviewGameScoreRequest {
  scoreRaw: string;
  /** Teach v2: the day being posted to (same-text and future-day checks). Defaults to today. */
  periodKey?: string;
  /** Teach v2: where the preview was asked from — logged, never changes the answer. */
  entry?: ScoreEntryPoint;
  /**
   * Set when the client recognized this game from the text on its own (its
   * cached recognizers) rather than being told by the server or the user.
   * Logged, never changes the answer.
   */
  recognizedBy?: Exclude<GameRecognitionMethod, "jev">;
}

export interface GameScorePreview {
  parseStatus: ScoreParseStatus;
  scoreValue: number | null;
  /** The game's `scoreUnit`, so the caption can show a time as a time. */
  scoreUnit?: GameScoreUnit | null;
  scoreSummary: string | null;
  /** Present only when teach v2 is on for the caller. */
  teach?: ScorePreviewTeach;
}

export interface PreviewGameScoreResponse {
  preview: GameScorePreview;
}

/** Which evidence recognized a pasted score's game, cheapest first. */
export type GameRecognitionMethod = "url" | "label" | "fingerprint" | "jev";

/** `POST /v1/games/recognize` — which game is this pasted text a score for? */
export interface RecognizeGameRequest {
  text: string;
}

export interface RecognizedGame {
  game: Game;
  /** False when the game is in the catalog but not yet in the caller's My Games. */
  inMyGames: boolean;
  /** 0–1. The server only returns matches it is confident enough to surface. */
  confidence: number;
  method: GameRecognitionMethod;
}

export interface RecognizeGameResponse {
  match: RecognizedGame | null;
}

/**
 * `GET /v1/games/recognizers` — what the client needs to recognize a share,
 * and read its score, on its own before any request returns: one `GameRecognizer` per game in
 * the caller's My Games, and nothing about any other game. Clients keep the
 * response on the device and refresh it in the background. The device's
 * reading is provisional: the server's is the one shown last and stored.
 */
export interface GameRecognizersResponse {
  recognizers: GameRecognizer[];
  generatedAt: string;
}

/** `GET /v1/users/me/flags` — all of the caller's `user_flags` rows as a map.
 * Keys are the constants in `@workshop/shared/constants` (USER_FLAG_KEYS);
 * values are small client- or server-authored JSON blobs. */
export interface UserFlagsResponse {
  flags: Record<string, unknown>;
}

/** `PUT /v1/games/:id/score-spec` — teach a non-registry game its parser. */
export const setGameScoreSpecResponseSchema = z.object({ game: gameSchema });
export type SetGameScoreSpecResponse = z.infer<typeof setGameScoreSpecResponseSchema>;

/**
 * `PUT` / `DELETE /v1/games/:id/reactions/:periodKey/:scoreUserId` — set,
 * replace, or clear the viewer's emoji reaction on a friend's score. Returns
 * the affected score's full reaction summary (viewer-relative) so the client
 * can reconcile without a refetch.
 */
export interface SetScoreReactionResponse {
  reactions: ScoreReactionSummary[];
}

/**
 * `GET /v1/games/discovery` (G2a) — games my friends play that I haven't
 * added, each tagged with which friends play it. Powers the + sheet
 * suggestions, the friends-but-no-games empty state, and the post-accept
 * picker (UI in G3).
 */
export interface DiscoveryFriend {
  userId: string;
  displayName: string | null;
}

export interface DiscoveryGame {
  game: Game;
  friends: DiscoveryFriend[];
  /**
   * Whether the viewer already has this game in My Games. Always `false` in the
   * default feed (which omits games you already added); only ever `true` in the
   * `?includeOwned=1` feed that powers the + add-game sheet, where owned games
   * stay in the list — rendered non-addable, sorted after every addable game —
   * so the viewer sees the full "what my friends play" picture, not just the
   * addable remainder.
   */
  inMyGames: boolean;
}

export interface GameDiscoveryResponse {
  games: DiscoveryGame[];
  /**
   * Total number of games the scoped friend has added — set only for the
   * `?friend=<userId>` form, omitted for the all-friends feed. Lets the UI
   * tell "friend has no games" apart from "friend has games but you already
   * have them all" (both yield an empty `games` list, since the default feed
   * filters out games you've already added — the `?includeOwned=1` feed keeps
   * them).
   */
  friendGameCount?: number;
}

/**
 * `GET /v1/games/catalog` — the official catalog: every game an operator has
 * listed (`isOfficiallyListed` in `@workshop/shared/gameRegistry`), with a
 * platform-wide `playerCount`. Deliberately names nobody: the Catalog tab is
 * platform-wide, and the privacy page promises no global leaderboard. The
 * client groups rows by `gameCategoryFor(game)`.
 */
export interface CatalogGame {
  game: Game;
  /** How many users have this game in My Games, platform-wide. */
  playerCount: number;
  inMyGames: boolean;
}

export interface GameCatalogResponse {
  games: CatalogGame[];
  /**
   * The caller's own past games: every game they have a score for that is not
   * in My Games, listed in the catalog or not (an unlisted one is in no other
   * read). Absent from older servers.
   */
  playedBefore?: PlayedBeforeGame[];
}

/** A game the caller has scores for and does not have in My Games. */
export interface PlayedBeforeGame {
  game: Game;
  /** How many days they posted a score on. The scores are kept, and come back with the game. */
  scoreCount: number;
}

/**
 * `POST /v1/game-share` — my per-(user, day) "play with me" link. Surfaced by
 * the Games-tab copy-scores recap; `url` is the short `/g/:token` form.
 */
export interface GameShareLinkResponse {
  token: string;
  url: string;
}

/**
 * `GET /v1/game-share/:token` — resolve a play link. `user` is the sharer
 * (public — drives the OG card and the not-friends profile redirect). `viewer`
 * is attached **only** for an authenticated request, and drives the `/g/:token`
 * landing's routing: already connected (`isSelf || isFriend`) → Games home;
 * otherwise → the sharer's profile to add them.
 */
export interface GameShareLinkPreview {
  user: { userId: string; displayName: string | null };
  viewer?: { isSelf: boolean; isFriend: boolean };
}

// Meta's outbound-link shims (`l.facebook.com/l.php?u=<target>`): a link
// tapped inside Facebook / Instagram / Messenger is rewritten to one of these,
// with the real destination in the `u` query param.
const LINK_SHIM_HOSTS = new Set([
  "l.facebook.com",
  "lm.facebook.com",
  "l.instagram.com",
  "l.messenger.com",
]);

/**
 * Unwrap a Meta link-shim URL to the destination it redirects to. Returns the
 * input unchanged when it isn't a shim, and null for a shim with no usable
 * target (a bare `l.facebook.com/l.php` is never a game). Without this the
 * normalizer drops the query string and every Facebook-opened game collapses
 * onto one junk `l.facebook.com/l.php` catalog row.
 */
export function unwrapLinkShim(input: string): string | null {
  const trimmed = input.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return input;
  }
  if (!LINK_SHIM_HOSTS.has(url.host.toLowerCase())) return input;
  const target = url.searchParams.get("u")?.trim();
  if (!target || !/^https?:\/\//i.test(target)) return null;
  try {
    if (LINK_SHIM_HOSTS.has(new URL(target).host.toLowerCase())) return null;
  } catch {
    return null;
  }
  return target;
}

/**
 * Addresses that are the same game as another address, mapped to the one key
 * the game is stored under. A URL path otherwise makes a new game, so
 * `playplain.app/play` and `playplain.app` were two games with two boards.
 * **Every entry is a human decision** (docs/catalog-ops-runbook.md → "Duplicate
 * games"): the daily audit lists likely duplicates, it never adds one here.
 * Adding an entry only stops new splits. Rows already stored under the old
 * address are combined with `admin:merge-games`.
 */
export const GAME_URL_ALIASES: ReadonlyArray<{ variant: RegExp; key: string }> = [
  // wordle.com no longer hosts Wordle; people who add it mean the NYT game.
  { variant: /^wordle\.com$/i, key: "nytimes.com/games/wordle" },
  { variant: /^playplain\.app\/play$/i, key: "playplain.app" },
  // Plain was renamed Jetish (Dec 2026): playplain.app now 301s to jetish.com.
  { variant: /^jetish\.com(?:\/play)?$/i, key: "playplain.app" },
  { variant: /^bandle\.app\/menu$/i, key: "bandle.app" },
  // One path per weekly quiz ("/w43").
  { variant: /^t30\.teuteuf\.fr\/w\d+$/i, key: "t30.teuteuf.fr" },
  // Alldle's Dartle page loads dartle.net inside it: same daily puzzle.
  { variant: /^alldle\.net\/game\/dartle$/i, key: "dartle.net" },
  // perceptle.io wraps perceptle.com's daily game (same puzzle numbers and share
  // text). Only the home page: its other modes (unlimited, duels) stay their own.
  { variant: /^perceptle\.io$/i, key: "perceptle.com" },
  // Waffle's home page is its daily puzzle. Only the home page: Number Waffle and
  // the site's other games are their own.
  { variant: /^wafflegame\.net$/i, key: "wafflegame.net/daily" },
  // Pokedle's home page sends you to its Classic mode, and each language has its
  // own path to the same puzzle. Silhouette and the other modes stay their own.
  {
    variant: /^pokedle\.com(?:\/(?:de|es|fr|he|it|ja|ko|pt)(?:\/classic)?)?$/i,
    key: "pokedle.com/classic",
  },
  // Both redirect to the main address.
  { variant: /^gerrymandle\.cc$/i, key: "gerrymandle.com" },
  { variant: /^semantle\.novalis\.org$/i, key: "semantle.com" },
];

/**
 * Normalize a game URL into the global catalog's dedup key: lowercase host,
 * strip `www.`, drop query + fragment (the `dailytens.com/?ref=<id>` junk),
 * trim trailing slash(es), keep the path (and any non-default port). The
 * scheme is dropped so http/https variants collapse. Accepts scheme-less
 * input ("wordle.com"). Meta link shims are unwrapped to their destination
 * first (see `unwrapLinkShim`). A reviewed alias (`GAME_URL_ALIASES`) maps to
 * its game's key. Returns null when the input isn't a usable http(s) URL with
 * a dotted host.
 */
export function normalizeGameUrl(input: string): string | null {
  const unwrapped = unwrapLinkShim(input);
  if (unwrapped === null) return null;
  const trimmed = unwrapped.trim();
  if (trimmed.length === 0) return null;
  // Anything that already carries a scheme (mailto:, ftp:, https:) is parsed
  // as-is so non-http schemes get rejected below; the `(?![0-9])` keeps a
  // scheme-less "host:8080/path" from being mistaken for one.
  const hasScheme = /^[a-z][a-z0-9+.-]*:(?![0-9])/i.test(trimmed);
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  let host = url.host.toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);
  // Require a dotted hostname — every real game site has a TLD, and this
  // rejects pasted non-URLs ("wordle") that the URL parser happily accepts.
  if (!host.includes(".")) return null;
  const path = url.pathname.replace(/\/+$/, "");
  const key = `${host}${path}`;
  return GAME_URL_ALIASES.find((alias) => alias.variant.test(key))?.key ?? key;
}

// A reaction must be a short emoji string. We allow ZWJ sequences (👨‍👩‍👧),
// skin-tone modifiers (👍🏽), regional-indicator flags (🇺🇸), keycaps (5️⃣)
// and variation selectors, but require at least one pictographic / flag / keycap
// codepoint so the field can't be smuggled plain text or bare digits
// (Emoji_Component alone matches "5"; the enclosing-keycap mark U+20E3 is what
// separates the emoji "5️⃣" from the digit "5").
const REACTION_EMOJI_ALLOWED =
  /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\p{Regional_Indicator}|\u200d|\ufe0f)+$/u;
const REACTION_EMOJI_REQUIRED = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3)/u;

/** True when `value` is a single, short emoji usable as a score reaction. */
export function isReactionEmoji(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 32) return false;
  return REACTION_EMOJI_ALLOWED.test(trimmed) && REACTION_EMOJI_REQUIRED.test(trimmed);
}

/**
 * Minimum consecutive days before the Games UI surfaces a streak flame next to
 * a game's title. Colloquially "a streak" is ≥2 days in a row — a single play
 * is just "played today", not yet a streak worth nudging to protect.
 */
export const STREAK_MIN_DAYS = 2;

/**
 * Step a `YYYY-MM-DD` period key by `delta` days, in UTC so it's DST-proof
 * (period keys are calendar dates, never wall-clock instants). Returns the key
 * unchanged when it isn't a parseable date.
 */
export function shiftPeriodKey(periodKey: string, delta: number): string {
  const [y, m, d] = periodKey.split("-").map(Number);
  if (!y || !m || !d) return periodKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

/**
 * The viewer's current consecutive-day play streak for one game, as of `today`.
 *
 * A streak only counts as "live" when the most recent play is `today` or the
 * day before it — so a run that reached yesterday but hasn't been continued
 * today still counts (that's exactly the "play today to keep your streak"
 * nudge), but a gap of a full day or more resets it to 0. When live, the value
 * is the number of consecutive calendar days ending at that most-recent play.
 *
 * `playedPeriodKeys` is the set of days the viewer has a score on; order and
 * duplicates don't matter, and keys after `today` are simply never reached.
 */
export function computeGameStreak(playedPeriodKeys: Iterable<string>, today: string): number {
  const played = new Set(playedPeriodKeys);
  if (played.size === 0) return 0;
  // Anchor on the most recent of today / yesterday the viewer actually played;
  // anything older means the run already lapsed.
  let cursor: string;
  if (played.has(today)) cursor = today;
  else if (played.has(shiftPeriodKey(today, -1))) cursor = shiftPeriodKey(today, -1);
  else return 0;
  let streak = 0;
  while (played.has(cursor)) {
    streak += 1;
    cursor = shiftPeriodKey(cursor, -1);
  }
  return streak;
}
