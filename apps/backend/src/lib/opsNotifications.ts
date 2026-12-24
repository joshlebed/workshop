// Instant operator notifications. Which Discord channel each lands in is one
// table, `lib/discordChannels.ts`: #highscore-alerts for things a human may
// need to act on (safety and abuse signals, refused input, account security),
// #highscore-usage for the social and growth events the operator chose to
// watch one by one (signups, sign-ins, friend requests, pokes, challenge
// links, the push prompt, each user's first friend / game / score),
// #workshop-admin for anything from Workshop. High-volume activity (scores,
// game adds, friendships, list activity) is NOT pinged one by one past those
// firsts: `jobs/dailyDigest.ts` counts it from its tables once a day. Before adding a ping here, ask whether it belongs in the digest instead,
// and add its kind to the channel table.
//
// Shape mirrors `buildSignInNotification`: a pure
// `build*Notification(...) => { content, kind }` (exported, unit-tested in
// opsNotifications.test.ts with no DB or Discord), plus a thin async `notify*`
// wrapper that resolves human labels and hands off to `notifyDiscord`.
//
// Every wrapper routes through `safeNotify`, which swallows + logs any failure
// (a label lookup that throws, Discord down, …). An operator notification must
// never break the user action that triggered it: the action has already
// committed by the time we ping.

import { eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { games, lists, users } from "../db/schema.js";
import { userLabel } from "./admin.js";
import { getConfig } from "./config.js";
import { notifyDiscord } from "./discord.js";
import { anyDiscordWebhookConfigured } from "./discordChannels.js";
import { logger } from "./logger.js";
import type { DbClient } from "./sql.js";
import { withoutHidden } from "./untrustedText.js";

type Notification = { content: string; kind: string };

// --- Pure builders (exported for tests) -------------------------------------

/**
 * Tier 3: someone (re-)taught a game's scoring config — the one write surface
 * where any signed-in user changes a *global* catalog row. Every teach pings
 * so a poisoned spec is visible in #workshop-admin the moment it lands, not
 * when a user complains; `game_spec_revisions` holds the matching audit row.
 */
export function buildScoreSpecTaughtNotification(
  user: string,
  gameTitle: string,
  opts: { replacedExisting: boolean; scoreDirection: "asc" | "desc"; hasSummarySpec: boolean },
): Notification {
  const verb = opts.replacedExisting ? "re-taught" : "taught";
  const direction = opts.scoreDirection === "asc" ? "lower is better" : "higher is better";
  const summary = opts.hasSummarySpec ? ", with recap trim" : "";
  return {
    content: `🧑‍🏫 score spec ${verb} — ${user} ${verb} "${gameTitle}" (${direction}${summary})`,
    kind: "score_spec_taught",
  };
}

/**
 * Teach v2: new parser code was accepted for a game — a first teach, a
 * correction, or a switch after a second user agreed. The only teach event
 * that pings; conflicts and rejected attempts are log lines.
 */
export function buildParserTaughtNotification(
  user: string,
  opts: {
    gameTitle: string;
    version: number;
    kind: "first" | "reteach" | "switch";
    /** One line: the share it was taught from and the value picked. */
    example: string;
    rowsNewlyRead: number;
    rowsChanged: number;
    direction: "asc" | "desc" | null;
  },
): Notification {
  const verb = opts.kind === "first" ? "taught" : opts.kind === "switch" ? "switched" : "re-taught";
  const extras = [
    opts.direction ? (opts.direction === "asc" ? "lower is better" : "higher is better") : null,
    opts.rowsNewlyRead > 0 ? `${opts.rowsNewlyRead} unread now read` : null,
    opts.rowsChanged > 0 ? `${opts.rowsChanged} re-read` : null,
  ].filter(Boolean);
  const tail = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return {
    content: `🧑‍🏫 parser ${verb} — ${user} ${verb} "${opts.gameTitle}" → v${opts.version}${tail}\n> ${opts.example}`,
    kind: "parser_taught",
  };
}

/** Teach v2: a game's score direction changed (its setter, or two users agreeing). */
export function buildDirectionChangedNotification(
  user: string,
  opts: { gameTitle: string; from: "asc" | "desc"; to: "asc" | "desc" },
): Notification {
  const words = (d: "asc" | "desc") => (d === "asc" ? "lower is better" : "higher is better");
  return {
    content: `↕️ score direction changed — ${user} set "${opts.gameTitle}" to ${words(opts.to)} (was ${words(opts.from)})`,
    kind: "direction_changed",
  };
}

/** Tier 3: a user signed out of every device (session revocation). */
export function buildSessionsRevokedNotification(user: string): Notification {
  return {
    content: `🔒 all sessions signed out — ${user} signed out of every device`,
    kind: "sessions_revoked",
  };
}

/** Tier 3: list ownership was transferred from one member to another. */
export function buildOwnershipTransferredNotification(
  listName: string,
  fromUser: string,
  toUser: string,
): Notification {
  return {
    content: `👑 ownership transferred — "${listName}" ${fromUser} → ${toUser}`,
    kind: "ownership_transferred",
  };
}

/** Tier 3: a verified inbound source webhook fired (unauthenticated surface). */
export function buildSourceWebhookNotification(
  slug: string,
  kind: string,
  addedCount: number,
): Notification {
  return {
    content: `📡 source webhook — "${kind}" fired (slug ${slug}, +${addedCount} items)`,
    kind: "source_webhook",
  };
}

/**
 * Tier 3 (safety): a user reported someone's content. Apple's 1.2 guideline
 * requires the developer to act within 24h, so this ping is the SLA clock —
 * it always fires, and carries the ids the runbook's eject script needs.
 */
export function buildContentReportNotification(
  reporter: string,
  target: string,
  targetId: string,
  contentKind: string,
  reason: string,
  snapshot: string | null,
): Notification {
  const what =
    contentKind === "comment"
      ? "a score comment"
      : contentKind === "score"
        ? "a score post"
        : "their profile";
  const quoted = snapshot ? ` — "${snapshot.replace(/\s+/g, " ").slice(0, 120)}"` : "";
  return {
    content: `🚨 content report — ${reporter} reported ${target} (${what}, ${reason})${quoted} · target id ${targetId} · act within 24h: docs/moderation-runbook.md`,
    kind: "content_report",
  };
}

/** Tier 3 (safety): a user blocked another. Apple requires the developer be told. */
export function buildUserBlockedNotification(
  blocker: string,
  blocked: string,
  blockedId: string,
): Notification {
  return {
    content: `⛔ user blocked — ${blocker} blocked ${blocked} · blocked id ${blockedId}`,
    kind: "user_blocked",
  };
}

/**
 * Quote app-user text inside a ping: what a person would see of it (hidden
 * characters removed: agents read this channel too), on one line, capped, and
 * with `@` broken so "@everyone" or a role mention cannot ping the channel.
 */
export function quoteUserText(text: string, maxChars: number): string {
  const oneLine = withoutHidden(text).replace(/\s+/g, " ").trim().replaceAll("@", "@\u200b");
  return oneLine.length > maxChars ? `${oneLine.slice(0, maxChars - 1)}…` : oneLine;
}

/**
 * Someone sent in-app feedback (HighScore's Feedback button). A person wrote
 * to the operator, so it pings as it lands; the text is quoted, never trusted.
 * The daily digest counts all open feedback threads.
 */
export function buildFeedbackNotification(
  user: string,
  opts: {
    body: string;
    screen: string | null;
    gameTitle: string | null;
    periodKey: string | null;
    /** Images attached; they are seen in the dashboard, never posted here. */
    imageCount?: number;
    adminUrl: string;
  },
): Notification {
  const images = opts.imageCount
    ? `${opts.imageCount} ${opts.imageCount === 1 ? "image" : "images"}`
    : null;
  const where = [
    ...[opts.gameTitle, opts.periodKey, opts.screen]
      .filter((part): part is string => !!part)
      .map((part) => quoteUserText(part, 80)),
    ...(images ? [images] : []),
  ].join(" · ");
  return {
    content: `💬 feedback — ${quoteUserText(user, 80)}${where ? ` (${where})` : ""}${opts.body ? `\n> ${quoteUserText(opts.body, 600)}` : ""}\n<${opts.adminUrl}>`,
    kind: "feedback",
  };
}

/**
 * A player answered the team in the app: in a feedback thread, or in their
 * direct conversation. A person is waiting on the operator, so it pings like
 * feedback; the text is quoted, never trusted.
 */
export function buildPlayerReplyNotification(
  user: string,
  opts: { body: string; onFeedback: boolean; adminUrl: string },
): Notification {
  const where = opts.onFeedback ? "on their feedback" : "your message";
  return {
    content: `↩️ reply — ${quoteUserText(user, 80)} answered ${where}\n> ${quoteUserText(opts.body, 600)}\n<${opts.adminUrl}>`,
    kind: "feedback_reply",
  };
}

/**
 * The admin sent feedback to a Niteshift task ("send to build"). It starts a
 * privileged agent on user-written text, so it always pings, like impersonation.
 */
export function buildFeedbackBuildNotification(
  admin: string,
  opts: { count: number; taskUrl: string | null },
): Notification {
  const items = `${opts.count} feedback ${opts.count === 1 ? "item" : "items"}`;
  const link = opts.taskUrl ? `: <${opts.taskUrl}>` : "";
  return {
    content: `🛠️ feedback build — ${quoteUserText(admin, 80)} sent ${items} to a Niteshift task${link}`,
    kind: "feedback_build",
  };
}

// --- Usage pings (#highscore-usage) -----------------------------------------
// Names and game titles are user-written, so every one is quoted.

export function buildFriendRequestNotification(
  sender: string,
  target: string,
  pushed: boolean,
): Notification {
  const reach = pushed ? "push sent" : "no push";
  return {
    content: `🤝 friend request — ${quoteUserText(sender, 80)} asked ${quoteUserText(target, 80)} (${reach})`,
    kind: "friend_request",
  };
}

export function buildNudgeNotification(
  sender: string,
  recipient: string,
  opts: { kind: "poke" | "challenge"; gameTitle: string; pushed: boolean },
): Notification {
  const who = `${quoteUserText(sender, 80)} → ${quoteUserText(recipient, 80)}`;
  const game = `"${quoteUserText(opts.gameTitle, 80)}"`;
  const reach = opts.pushed ? "push sent" : "inbox only";
  return {
    content:
      opts.kind === "poke"
        ? `👉 poke — ${who} on ${game} (${reach})`
        : `⚔️ challenge — ${who} on ${game} (${reach})`,
    kind: "nudge",
  };
}

export function buildChallengeLinkMintedNotification(
  user: string,
  gameTitle: string,
): Notification {
  return {
    content: `🔗 challenge link made — ${quoteUserText(user, 80)} for "${quoteUserText(gameTitle, 80)}"`,
    kind: "challenge_link_minted",
  };
}

/** `viewer` is null for someone signed out. */
export function buildChallengeLinkOpenedNotification(
  challenger: string,
  gameTitle: string,
  viewer: { label: string; relation: "friend" | "stranger" } | null,
): Notification {
  const by = viewer
    ? `${quoteUserText(viewer.label, 80)} (${viewer.relation === "friend" ? "already a friend" : "not a friend yet"})`
    : "someone signed out";
  return {
    content: `👀 challenge link opened — ${quoteUserText(challenger, 80)}'s "${quoteUserText(gameTitle, 80)}" link, by ${by}`,
    kind: "challenge_link_opened",
  };
}

const PUSH_PROMPT_STAGE_WORDS: Record<string, string> = {
  shown: "saw the notification prompt",
  accepted: "said yes to the notification prompt",
  declined: "said not now to the notification prompt",
  os_granted: "allowed notifications in iOS",
  os_denied: "refused notifications in iOS",
};

export function buildPushPromptNotification(
  user: string,
  stage: string,
  trigger: string,
): Notification {
  const did = PUSH_PROMPT_STAGE_WORDS[stage] ?? stage;
  return {
    content: `🔔 push prompt — ${quoteUserText(user, 80)} ${did} (asked by: ${trigger})`,
    kind: "push_prompt",
  };
}

/** The first-time milestones the operator watches one by one, per new user. */
const ANNOUNCED_MILESTONES = ["first_friend", "first_game", "first_score"] as const;
export type AnnouncedMilestone = (typeof ANNOUNCED_MILESTONES)[number];

/** "under a minute", "12m", "5h 03m", "3d": how long after signing up. */
function sinceSignupWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  return `${Math.floor(hours / 24)}d`;
}

/**
 * A user reached a first-time milestone. Each fires once per user (the
 * `user_milestones` row is insert-only), so a new player's first day reads as
 * signup → first game → first score → first friend in #highscore-usage, and a
 * missing line is the player who stalled (`ops:user-trail` says what they did).
 * `detail` is the friend's name or the game's title.
 */
function buildMilestoneNotification(
  user: string,
  key: AnnouncedMilestone,
  opts: { detail: string | null; sinceSignupMs: number },
): Notification {
  const who = quoteUserText(user, 80);
  const detail = opts.detail ? quoteUserText(opts.detail, 80) : null;
  const what =
    key === "first_friend"
      ? `🌱 first friend — ${who}${detail ? ` and ${detail}` : ""}`
      : key === "first_game"
        ? `🌱 first game — ${who}${detail ? ` added "${detail}"` : ""}`
        : `🌱 first score — ${who}${detail ? ` posted "${detail}"` : ""}`;
  return {
    content: `${what} · ${sinceSignupWords(opts.sinceSignupMs)} after signing up`,
    kind: "milestone",
  };
}

// --- DB label helpers -------------------------------------------------------

/** Resolve a friendly display label for a user id (display name → email → id). */
async function loadUserLabel(userId: string, db: DbClient = getDb()): Promise<string> {
  const [row] = await db
    .select({ id: users.id, email: users.email, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ? userLabel(row) : userId;
}

/** Resolve a list's display name; falls back to the id if the row is gone. */
async function loadListName(listId: string, db: DbClient = getDb()): Promise<string> {
  const [row] = await db
    .select({ name: lists.name })
    .from(lists)
    .where(eq(lists.id, listId))
    .limit(1);
  return row?.name ?? listId;
}

// --- Async wrappers (best-effort; never throw to the caller) ----------------

async function safeNotify(build: () => Promise<Notification>): Promise<void> {
  // Short-circuit before resolving any labels: with no webhook there's nothing
  // to deliver, so we skip the per-ping DB lookups entirely (notifyDiscord
  // would no-op anyway, but only after we'd paid for the labels).
  if (!anyDiscordWebhookConfigured(getConfig())) return;
  try {
    const { content, kind } = await build();
    await notifyDiscord(content, { kind });
  } catch (error) {
    // A failed operator ping must never surface to the user — the triggering
    // action already committed. Log so it's still traceable from CloudWatch.
    logger.warn("ops notification failed", { error });
  }
}

export async function notifyScoreSpecTaught(
  userId: string,
  gameTitle: string,
  opts: { replacedExisting: boolean; scoreDirection: "asc" | "desc"; hasSummarySpec: boolean },
): Promise<void> {
  await safeNotify(async () =>
    buildScoreSpecTaughtNotification(await loadUserLabel(userId), gameTitle, opts),
  );
}

export async function notifyParserTaught(
  userId: string,
  opts: Parameters<typeof buildParserTaughtNotification>[1],
): Promise<void> {
  await safeNotify(async () => buildParserTaughtNotification(await loadUserLabel(userId), opts));
}

export async function notifyDirectionChanged(
  userId: string,
  opts: Parameters<typeof buildDirectionChangedNotification>[1],
): Promise<void> {
  await safeNotify(async () =>
    buildDirectionChangedNotification(await loadUserLabel(userId), opts),
  );
}

export async function notifySessionsRevoked(userId: string): Promise<void> {
  await safeNotify(async () => buildSessionsRevokedNotification(await loadUserLabel(userId)));
}

export async function notifyOwnershipTransferred(
  listId: string,
  fromUserId: string,
  toUserId: string,
): Promise<void> {
  await safeNotify(async () =>
    buildOwnershipTransferredNotification(
      await loadListName(listId),
      await loadUserLabel(fromUserId),
      await loadUserLabel(toUserId),
    ),
  );
}

export async function notifySourceWebhook(
  slug: string,
  kind: string,
  addedCount: number,
): Promise<void> {
  await safeNotify(async () => buildSourceWebhookNotification(slug, kind, addedCount));
}

export async function notifyContentReport(
  reporterId: string,
  targetId: string,
  contentKind: string,
  reason: string,
  snapshot: string | null,
): Promise<void> {
  await safeNotify(async () =>
    buildContentReportNotification(
      await loadUserLabel(reporterId),
      await loadUserLabel(targetId),
      targetId,
      contentKind,
      reason,
      snapshot,
    ),
  );
}

export async function notifyUserBlocked(blockerId: string, blockedId: string): Promise<void> {
  await safeNotify(async () =>
    buildUserBlockedNotification(
      await loadUserLabel(blockerId),
      await loadUserLabel(blockedId),
      blockedId,
    ),
  );
}

export async function notifyFeedback(
  userId: string,
  feedback: {
    id: string;
    body: string;
    screen: string | null;
    gameTitle: string | null;
    periodKey: string | null;
    imageCount?: number;
  },
): Promise<void> {
  await safeNotify(async () =>
    buildFeedbackNotification(await loadUserLabel(userId), {
      ...feedback,
      adminUrl: `${getConfig().isLocal ? "http://localhost:8082" : "https://highscore.live"}/admin?tab=feedback&feedbackId=${feedback.id}`,
    }),
  );
}

export async function notifyPlayerReply(
  userId: string,
  reply: { body: string; feedbackId: string | null },
): Promise<void> {
  const origin = getConfig().isLocal ? "http://localhost:8082" : "https://highscore.live";
  const adminUrl = reply.feedbackId
    ? `${origin}/admin?tab=feedback&feedbackId=${reply.feedbackId}`
    : `${origin}/admin?tab=messages&user=${userId}`;
  await safeNotify(async () =>
    buildPlayerReplyNotification(await loadUserLabel(userId), {
      body: reply.body,
      onFeedback: reply.feedbackId !== null,
      adminUrl,
    }),
  );
}

export async function notifyFeedbackBuild(
  adminUserId: string,
  opts: { count: number; taskUrl: string | null },
): Promise<void> {
  await safeNotify(async () =>
    buildFeedbackBuildNotification(await loadUserLabel(adminUserId), opts),
  );
}

export async function notifyFriendRequestSent(
  senderId: string,
  targetId: string,
  pushed: boolean,
): Promise<void> {
  await safeNotify(async () =>
    buildFriendRequestNotification(
      await loadUserLabel(senderId),
      await loadUserLabel(targetId),
      pushed,
    ),
  );
}

export async function notifyNudgeSent(
  senderId: string,
  recipientId: string,
  opts: Parameters<typeof buildNudgeNotification>[2],
): Promise<void> {
  await safeNotify(async () =>
    buildNudgeNotification(await loadUserLabel(senderId), await loadUserLabel(recipientId), opts),
  );
}

export async function notifyChallengeLinkMinted(userId: string, gameTitle: string): Promise<void> {
  await safeNotify(async () =>
    buildChallengeLinkMintedNotification(await loadUserLabel(userId), gameTitle),
  );
}

export async function notifyChallengeLinkOpened(
  challengerId: string,
  gameTitle: string,
  viewer: { userId: string; relation: "friend" | "stranger" } | null,
): Promise<void> {
  await safeNotify(async () =>
    buildChallengeLinkOpenedNotification(
      await loadUserLabel(challengerId),
      gameTitle,
      viewer ? { label: await loadUserLabel(viewer.userId), relation: viewer.relation } : null,
    ),
  );
}

/** `detail` is the friend's user id (first friend) or the game id (first game / score). */
export async function notifyMilestone(
  userId: string,
  key: AnnouncedMilestone,
  detail: { friendId: string } | { gameId: string },
): Promise<void> {
  await safeNotify(async () => {
    const db = getDb();
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    let detailLabel: string | null;
    if ("friendId" in detail) {
      detailLabel = await loadUserLabel(detail.friendId, db);
    } else {
      const [game] = await db
        .select({ title: games.title })
        .from(games)
        .where(eq(games.id, detail.gameId))
        .limit(1);
      detailLabel = game?.title ?? null;
    }
    return buildMilestoneNotification(user ? userLabel(user) : userId, key, {
      detail: detailLabel,
      sinceSignupMs: user ? Date.now() - user.createdAt.getTime() : 0,
    });
  });
}

export async function notifyPushPrompt(
  userId: string,
  stage: string,
  trigger: string,
): Promise<void> {
  await safeNotify(async () =>
    buildPushPromptNotification(await loadUserLabel(userId), stage, trigger),
  );
}
