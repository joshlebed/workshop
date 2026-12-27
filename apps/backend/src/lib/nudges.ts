// Nudges (shown to players as a "poke", after the old Facebook one, or a
// "challenge"): a player calls a friend to a game.
// `sendGameNudge` owns every rule; `loadNudgeState` / `loadNudgeAllowance` /
// `loadHomeNudges` are the same rules read-only, for the board and the home.
// Delivery goes through the shared `sendExpoPushMessages`.
//
// The server picks the kind (the friend posted that game that day → `poke`,
// otherwise → `challenge`, even when they do not have the game).
// `POKES_V2_DAILY_LIMIT` a day, pokes and challenges combined; admins are
// unlimited. Friends only, blocks apply, once per friend per game per day, a
// current day only. A poke needs the sender's score (`not_played`), a
// challenge does not (the push then has no score to beat).
//
// Notifications are the recipient's choice alone. The sender needs no device,
// permission or token (the `sender_unreachable` refusal was retired in Dec
// 2026: web players and anyone who had not turned notifications on could not
// send), and nothing about the sender's devices is read. The recipient needs
// nothing either: the row is always written (it is their inbox entry), the
// push goes only to a device whose owner has not turned poke pushes off, and
// `pushed` records whether Expo took it (the operator's digest reads it; no
// response a client sees does). The allowance is spent either way.

import { POKES_V2_DAILY_LIMIT } from "@workshop/shared/constants";
import type {
  GameNudgeKind,
  GameNudgeRefusal,
  GameNudgeState,
  GamesNudgeAllowance,
} from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  type DbGame,
  gameNudges,
  gameScoreCredits,
  notificationPrefs,
  pushTokens,
  users,
} from "../db/schema.js";
import { isAdminUser } from "./admin.js";
import { blockedEitherWay } from "./blocks.js";
import { type ExpoPushMessage, sendExpoPushMessages } from "./expoPush.js";
import { friendsOf } from "./friends.js";
import { gameScoreUnit, todayPeriodKey } from "./gameShapes.js";
import { logger } from "./logger.js";
import { notifyNudgeSent } from "./opsNotifications.js";
import { requestOriginColumns } from "./requestContext.js";

/** Upper bound on the Expo request so a slow push can't hold the response. */
const NUDGE_PUSH_TIMEOUT_MS = 3000;
const DAY_MS = 86_400_000;

/** The game columns a nudge needs (title for the push, unit for the score). */
export type NudgeGame = Pick<DbGame, "id" | "title" | "scoreUnit" | "gameKey">;

/**
 * A nudge is for the current day. Period keys are the client's local date, so
 * "current" is the server's UTC day give or take one.
 */
export function isNudgeablePeriod(periodKey: string, now: Date = new Date()): boolean {
  return [-1, 0, 1].some(
    (offset) => todayPeriodKey(new Date(now.getTime() + offset * DAY_MS)) === periodKey,
  );
}

/** Push title and body for one nudge. */
function nudgePushCopy(
  kind: GameNudgeKind,
  senderName: string | null,
  game: Pick<NudgeGame, "title" | "scoreUnit" | "gameKey">,
  senderScoreValue: number | null,
): { title: string; body: string } {
  const name = senderName?.trim() || "A friend";
  if (kind === "poke") {
    return { title: `${name} poked you in ${game.title}`, body: "See today's board" };
  }
  return {
    title: `${name} challenged you to ${game.title}`,
    // No score (not posted yet, or a score nothing could read): an invitation.
    body:
      senderScoreValue === null
        ? "Play it today and compare scores"
        : `${name} got ${formatScoreValue(senderScoreValue, gameScoreUnit(game))}. Can you beat it?`,
  };
}

/** One message per registered device of the nudged friend. */
function buildNudgePushMessages(
  kind: GameNudgeKind,
  sender: { id: string; displayName: string | null },
  game: NudgeGame,
  periodKey: string,
  senderScoreValue: number | null,
  tokens: string[],
): ExpoPushMessage[] {
  const copy = nudgePushCopy(kind, sender.displayName, game, senderScoreValue);
  return tokens.map((to) => ({
    to,
    ...copy,
    data: {
      kind: kind === "poke" ? "nudge" : "challenge",
      userId: sender.id,
      gameId: game.id,
      periodKey,
      url: `highscore:///games/${game.id}?date=${periodKey}`,
    },
    sound: "default",
  }));
}

interface SenderRules {
  displayName: string | null;
  /** Daily allowance; null = unlimited (admin). */
  limit: number | null;
}

async function senderRules(senderId: string): Promise<SenderRules> {
  const [actor] = await getDb()
    .select({ email: users.email, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, senderId))
    .limit(1);
  return {
    displayName: actor?.displayName ?? null,
    limit: actor && isAdminUser(actor) ? null : POKES_V2_DAILY_LIMIT,
  };
}

async function nudgesSentOn(senderId: string, periodKey: string): Promise<number> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(gameNudges)
    .where(and(eq(gameNudges.senderId, senderId), eq(gameNudges.periodKey, periodKey)));
  return row?.count ?? 0;
}

/**
 * `canSend` on every allowance: always true. Until Dec 2026 it said whether
 * the sender had a device, and apps still on that JS stop the send and ask for
 * notifications when it is false. Keep the field (and keep it true) while any
 * supported binary can still be running that JS.
 */
const SENDER_CAN_SEND = true;

/**
 * The sender's allowance plus, among `candidateIds` (the friends on one
 * board), who was already nudged. `reachableUserIds` is every one of them
 * (the recipient needs nothing); it stays on the response for JS that still
 * reads it to light a hand.
 */
export async function loadNudgeState(
  senderId: string,
  gameId: string,
  periodKey: string,
  candidateIds: string[],
): Promise<GameNudgeState> {
  const db = getDb();
  const [rules, sent, nudged] = await Promise.all([
    senderRules(senderId),
    nudgesSentOn(senderId, periodKey),
    candidateIds.length === 0
      ? []
      : db
          .select({ userId: gameNudges.recipientId, kind: gameNudges.kind })
          .from(gameNudges)
          .where(
            and(
              eq(gameNudges.senderId, senderId),
              eq(gameNudges.periodKey, periodKey),
              eq(gameNudges.gameId, gameId),
              inArray(gameNudges.recipientId, candidateIds),
            ),
          ),
  ]);
  return {
    limit: rules.limit,
    remaining: rules.limit === null ? null : Math.max(0, rules.limit - sent),
    nudgedUserIds: nudged.map((row) => row.userId),
    challengedUserIds: nudged.filter((row) => row.kind === "challenge").map((row) => row.userId),
    reachableUserIds: candidateIds,
    canSend: SENDER_CAN_SEND,
  };
}

/**
 * The Games home's poke state on `periodKey`: the allowance once, and per game
 * the friends already nudged. One read of the viewer's rows for the day (the
 * primary key's prefix) and the sender's rules.
 */
export async function loadHomeNudges(
  viewerId: string,
  periodKey: string,
): Promise<{
  allowance: GamesNudgeAllowance;
  nudgedByGame: Map<string, string[]>;
  challengedByGame: Map<string, string[]>;
}> {
  const [rows, rules] = await Promise.all([
    getDb()
      .select({
        gameId: gameNudges.gameId,
        recipientId: gameNudges.recipientId,
        kind: gameNudges.kind,
      })
      .from(gameNudges)
      .where(and(eq(gameNudges.senderId, viewerId), eq(gameNudges.periodKey, periodKey))),
    senderRules(viewerId),
  ]);
  const nudgedByGame = new Map<string, string[]>();
  const challengedByGame = new Map<string, string[]>();
  for (const row of rows) {
    const list = nudgedByGame.get(row.gameId) ?? [];
    list.push(row.recipientId);
    nudgedByGame.set(row.gameId, list);
    if (row.kind === "challenge") {
      const challenged = challengedByGame.get(row.gameId) ?? [];
      challenged.push(row.recipientId);
      challengedByGame.set(row.gameId, challenged);
    }
  }
  const { limit } = rules;
  return {
    allowance: {
      limit,
      remaining: limit === null ? null : Math.max(0, limit - rows.length),
      canSend: SENDER_CAN_SEND,
    },
    nudgedByGame,
    challengedByGame,
  };
}

/** The sender's allowance for a day. */
export async function loadNudgeAllowance(
  senderId: string,
  periodKey: string,
): Promise<GamesNudgeAllowance> {
  const [rules, sent] = await Promise.all([
    senderRules(senderId),
    nudgesSentOn(senderId, periodKey),
  ]);
  return {
    limit: rules.limit,
    remaining: rules.limit === null ? null : Math.max(0, rules.limit - sent),
    canSend: SENDER_CAN_SEND,
  };
}

export type SendGameNudgeResult =
  | { ok: true; kind: GameNudgeKind; pushed: boolean }
  /** Not a friend (or blocked): indistinguishable from "no such user". */
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: GameNudgeRefusal };

function deleteNudgeRow(
  senderId: string,
  recipientId: string,
  gameId: string,
  periodKey: string,
): Promise<unknown> {
  return getDb()
    .delete(gameNudges)
    .where(
      and(
        eq(gameNudges.senderId, senderId),
        eq(gameNudges.periodKey, periodKey),
        eq(gameNudges.gameId, gameId),
        eq(gameNudges.recipientId, recipientId),
      ),
    );
}

/** Posts the push; true when Expo accepted at least one message. Never throws. */
async function deliverNudgePush(
  messages: ExpoPushMessage[],
  log: { senderId: string; recipientId: string; gameId: string; kind: GameNudgeKind },
  fetchFn: typeof fetch | undefined,
): Promise<boolean> {
  try {
    const delivery = await sendExpoPushMessages(
      messages.map((message) => ({ ...message, recipientId: log.recipientId })),
      {
        category: "poke",
        db: getDb(),
        fetchFn,
        timeoutMs: NUDGE_PUSH_TIMEOUT_MS,
        onChunkError: (error, chunkIndex, tokenCount) =>
          logger.error("nudge push chunk failed", {
            error,
            chunk_index: chunkIndex,
            token_count: tokenCount,
          }),
      },
    );
    logger.info("nudge push sent", {
      sender_id: log.senderId,
      recipient_id: log.recipientId,
      game_id: log.gameId,
      kind: log.kind,
      tokens: messages.length,
      sent: delivery.sent,
      failed: delivery.failed,
      pruned: delivery.prunedTokens.length,
    });
    return delivery.sent > 0;
  } catch (error) {
    logger.error("nudge push failed", { error, recipient_id: log.recipientId });
    return false;
  }
}

export async function sendGameNudge(
  senderId: string,
  recipientId: string,
  game: NudgeGame,
  periodKey: string,
  opts: { fetchFn?: typeof fetch } = {},
): Promise<SendGameNudgeResult> {
  const db = getDb();
  const [friendIds, blocked] = await Promise.all([
    friendsOf(senderId),
    blockedEitherWay(senderId, recipientId),
  ]);
  if (blocked || !friendIds.includes(recipientId)) return { ok: false, reason: "not_found" };

  const [played, deviceRows, rules, prefs] = await Promise.all([
    db
      .select({ userId: gameScoreCredits.userId, scoreValue: gameScoreCredits.scoreValue })
      .from(gameScoreCredits)
      .where(
        and(
          eq(gameScoreCredits.gameId, game.id),
          eq(gameScoreCredits.periodKey, periodKey),
          inArray(gameScoreCredits.userId, [senderId, recipientId]),
        ),
      ),
    // The recipient's devices only: the sender's are never read.
    db
      .select({ token: pushTokens.expoPushToken })
      .from(pushTokens)
      .where(eq(pushTokens.userId, recipientId))
      .orderBy(pushTokens.expoPushToken),
    senderRules(senderId),
    db
      .select({ pokesEnabled: notificationPrefs.pokesEnabled })
      .from(notificationPrefs)
      .where(eq(notificationPrefs.userId, recipientId))
      .limit(1),
  ]);
  const tokens = deviceRows.map((row) => row.token);
  const senderScore = played.find((row) => row.userId === senderId);
  const recipientPlayed = played.some((row) => row.userId === recipientId);
  // A poke (the friend posted) needs the sender's score; a challenge does not.
  if (!senderScore && recipientPlayed) return { ok: false, reason: "not_played" };
  if (rules.limit !== null && (await nudgesSentOn(senderId, periodKey)) >= rules.limit) {
    return { ok: false, reason: "daily_limit" };
  }

  const kind: GameNudgeKind = recipientPlayed ? "poke" : "challenge";
  const inserted = await db
    .insert(gameNudges)
    .values({
      senderId,
      recipientId,
      gameId: game.id,
      periodKey,
      kind,
      // Written first (it is the inbox entry); marked pushed once Expo takes it.
      pushed: false,
      ...requestOriginColumns(),
    })
    .onConflictDoNothing()
    .returning({ recipientId: gameNudges.recipientId });
  if (inserted.length === 0) return { ok: false, reason: "already_nudged" };
  // Two requests can both pass the count above; the loser takes its row back.
  if (rules.limit !== null && (await nudgesSentOn(senderId, periodKey)) > rules.limit) {
    await deleteNudgeRow(senderId, recipientId, game.id, periodKey);
    return { ok: false, reason: "daily_limit" };
  }

  const sender = { id: senderId, displayName: rules.displayName };
  const scoreValue = senderScore?.scoreValue == null ? null : Number(senderScore.scoreValue);
  const log = { senderId, recipientId, gameId: game.id, kind };

  // The row stands whatever happens to the push; it is the inbox entry.
  const pushesOn = prefs[0]?.pokesEnabled !== false;
  let pushed = false;
  if (tokens.length > 0 && pushesOn) {
    pushed = await deliverNudgePush(
      buildNudgePushMessages(kind, sender, game, periodKey, scoreValue, tokens),
      log,
      opts.fetchFn,
    );
    if (pushed) {
      await db
        .update(gameNudges)
        .set({ pushed: true })
        .where(
          and(
            eq(gameNudges.senderId, senderId),
            eq(gameNudges.periodKey, periodKey),
            eq(gameNudges.gameId, game.id),
            eq(gameNudges.recipientId, recipientId),
          ),
        );
    }
  } else {
    logger.info("nudge inbox only", {
      sender_id: senderId,
      recipient_id: recipientId,
      game_id: game.id,
      kind,
      reason: tokens.length === 0 ? "no_device" : "pokes_off",
    });
  }
  await notifyNudgeSent(senderId, recipientId, { kind, gameTitle: game.title, pushed });
  return { ok: true, kind, pushed };
}
