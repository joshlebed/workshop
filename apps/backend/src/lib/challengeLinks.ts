// Challenge links (`/c/:token`, pokes v2): one per (challenger, game, day),
// minted with or without a score. Spec: docs/highscore-pokes-v2.md →
// "Challenge links". Routes: `routes/v1/challengeLinks.ts`.
//
// - The score is never stored: a resolve reads the challenger's score for the
//   link's day live, and shows it only while that day is current.
// - The link never expires. For `CHALLENGE_LINK_INSTANT_DAYS` after minting,
//   and for its first `CHALLENGE_LINK_INSTANT_USES` people, Add makes the
//   friendship at once (a `challenge_link_joins` row with
//   `friendship_created`). After either limit Add is an ordinary friend request.
// - Holding a challenge token vouches the holder in to view the challenger's
//   profile (`?via=`), like a play token, in or out of the limits.

import { createHash } from "node:crypto";
import {
  CHALLENGE_LINK_INSTANT_DAYS,
  CHALLENGE_LINK_INSTANT_USES,
  POKES_V2_PUBLIC,
} from "@workshop/shared/constants";
import { and, count, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  challengeLinkJoins,
  challengeLinks,
  friendRequests,
  gameShareLinks,
} from "../db/schema.js";
import { getConfig } from "./config.js";
import { requestOriginColumns } from "./requestContext.js";
import { generateShareSlug, isValidShareSlug } from "./shareSlug.js";
import type { DbClient } from "./sql.js";

const DAY_MS = 86_400_000;

/**
 * The public switch makes play links request-only and applies the bounded
 * instant-join rule to friend invites. Kept for flag-off client compatibility.
 */
export function oldLinksSendRequests(): boolean {
  return POKES_V2_PUBLIC;
}

/** Where a challenge link lands: HighScore web (`:8083` locally). */
function challengeLinkBase(isLocal: boolean): string {
  return isLocal ? "http://localhost:8083" : "https://highscore.live";
}

export function challengeLinkUrl(token: string, isLocal = getConfig().isLocal): string {
  return `${challengeLinkBase(isLocal)}/c/${token}`;
}

/**
 * The link's preview image as its `/c` page names it: `?v=` is the
 * `cardVersion`, so a card cached for a day is never served for a newer state
 * (the Pages image function ignores the parameter; it only splits the cache).
 */
export function challengeCardImageUrl(
  token: string,
  cardVersion: string,
  isLocal = getConfig().isLocal,
): string {
  return `${challengeLinkBase(isLocal)}/og/c/${token}.png?v=${encodeURIComponent(cardVersion)}`;
}

/**
 * A short version of everything the preview card draws: who, which game, the
 * day, whether it is current by the server's rule (the crawler has no date of
 * its own) and the score. Any change gives a new value. `CARD_LAYOUT` is
 * the card's own wording and layout: raise it when `lib/challengeCard.ts` (the
 * picture) or the link title in apps/highscore/functions/_lib/og.ts changes
 * what it draws from the same data, so links already shared get the new card
 * instead of a cached one. 7: the card moved to the API (Dec 2026); the bump
 * also retires image URLs the edge had cached as empty bodies.
 */
const CARD_LAYOUT = 7;

export function challengeCardVersion(parts: {
  periodKey: string;
  current: boolean;
  played: boolean;
  scoreDisplay: string | null;
  challengerName: string | null;
  avatarVersion: string | null;
  gameTitle: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        CARD_LAYOUT,
        parts.periodKey,
        parts.current,
        parts.played,
        parts.scoreDisplay,
        parts.challengerName,
        parts.avatarVersion,
        parts.gameTitle,
      ]),
    )
    .digest("hex")
    .slice(0, 12);
}

export interface ChallengeLinkRow {
  id: string;
  token: string;
  challengerId: string;
  gameId: string;
  periodKey: string;
  createdAt: Date;
}

const linkColumns = {
  id: challengeLinks.id,
  token: challengeLinks.token,
  challengerId: challengeLinks.challengerId,
  gameId: challengeLinks.gameId,
  periodKey: challengeLinks.periodKey,
  createdAt: challengeLinks.createdAt,
};

async function readLink(
  challengerId: string,
  gameId: string,
  periodKey: string,
): Promise<ChallengeLinkRow | null> {
  const [row] = await getDb()
    .select(linkColumns)
    .from(challengeLinks)
    .where(
      and(
        eq(challengeLinks.challengerId, challengerId),
        eq(challengeLinks.gameId, gameId),
        eq(challengeLinks.periodKey, periodKey),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Mint-or-reuse the challenger's link for (game, day). The common path is one
 * SELECT. A fresh row is inserted with a bare `ON CONFLICT DO NOTHING` (covers
 * the (challenger, game, day) unique and the token unique) and re-read, so a
 * double tap converges on one row and a slug collision retries.
 */
export async function findOrCreateChallengeLink(
  challengerId: string,
  gameId: string,
  periodKey: string,
): Promise<{ link: ChallengeLinkRow; created: boolean }> {
  const existing = await readLink(challengerId, gameId, periodKey);
  if (existing) return { link: existing, created: false };
  for (let attempt = 0; attempt < 5; attempt++) {
    const [inserted] = await getDb()
      .insert(challengeLinks)
      .values({
        challengerId,
        gameId,
        periodKey,
        token: generateShareSlug(),
        ...requestOriginColumns(),
      })
      .onConflictDoNothing()
      .returning(linkColumns);
    if (inserted) return { link: inserted, created: true };
    const raced = await readLink(challengerId, gameId, periodKey);
    if (raced) return { link: raced, created: false };
  }
  throw new Error("could not allocate a challenge link token");
}

/** The link for a token, or null (an invalid slug is null without a query). */
export async function resolveChallengeLink(token: string): Promise<ChallengeLinkRow | null> {
  if (!isValidShareSlug(token)) return null;
  const [row] = await getDb()
    .select(linkColumns)
    .from(challengeLinks)
    .where(eq(challengeLinks.token, token))
    .limit(1);
  return row ?? null;
}

/** Inside the day window (decided: `CHALLENGE_LINK_INSTANT_DAYS` after minting). */
function withinInstantDays(createdAt: Date, now: Date = new Date()): boolean {
  return now.getTime() < createdAt.getTime() + CHALLENGE_LINK_INSTANT_DAYS * DAY_MS;
}

/** How many people became friends through this link (its uses). */
export async function instantUses(linkId: string, db: DbClient = getDb()): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(challengeLinkJoins)
    .where(
      and(eq(challengeLinkJoins.linkId, linkId), eq(challengeLinkJoins.friendshipCreated, true)),
    );
  return Number(row?.n ?? 0);
}

/** Whether Add would make the friendship at once right now. */
export function isInstant(createdAt: Date, uses: number, now: Date = new Date()): boolean {
  return withinInstantDays(createdAt, now) && uses < CHALLENGE_LINK_INSTANT_USES;
}

/**
 * Who a `via` token vouches for when viewing a profile: the owner of a play
 * link (`/g/:token`), the challenger of a challenge link (`/c/:token`), or the
 * inviter of a general friend invite (`/friends/accept/:token`).
 * Either was handed over by that person, so showing them who it is (so the
 * holder can add them) is the intended flow. Never expires.
 */
export async function resolveVouchOwner(via: string | undefined): Promise<string | null> {
  if (via === undefined || !isValidShareSlug(via)) return null;
  const db = getDb();
  const [play] = await db
    .select({ userId: gameShareLinks.userId })
    .from(gameShareLinks)
    .where(eq(gameShareLinks.token, via))
    .limit(1);
  if (play) return play.userId;
  const link = await resolveChallengeLink(via);
  if (link) return link.challengerId;
  // A general friend invite (`/friends/accept/:token`): after the pokes v2
  // switch that link opens the inviter's profile, so it vouches like the rest.
  const [invite] = await db
    .select({ userId: friendRequests.inviterId })
    .from(friendRequests)
    .where(and(eq(friendRequests.token, via), isNull(friendRequests.inviteeId)))
    .limit(1);
  return invite?.userId ?? null;
}
