/**
 * Synthetic dev data — a "lived-in" set of lists, items, members, friends and
 * game scores so `pnpm dev` and cloud sandboxes open on a non-empty UI.
 * `scripts/seed.ts` runs it (`pnpm --filter @workshop/backend run db:seed`).
 *
 * Seeds the configured dev identity (`DEV_AUTH_EMAIL`, the account
 * `{ identity: "configured" }` dev sign-ins use) plus synthetic
 * `@workshop.local` friends.
 *
 * Resumable: each list is written in its own transaction and skipped when the
 * identity already owns a list of that name; the friend graph is idempotent.
 * A run interrupted after any list finishes the rest on the next run.
 *
 * Never touches a real account: when the identity owns any list that is not a
 * seed fixture (a prod snapshot's owner, or someone's own data), nothing is
 * written.
 */

import type { ItemKind } from "@workshop/shared/itemKinds";
import type { ModuleName } from "@workshop/shared/modules";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { getDb } from "../db/client.js";
import {
  activityEvents,
  friendRequests,
  friendships,
  gameScoreReactions,
  gameScores,
  itemAcceptances,
  items,
  itemTags,
  letterboxdWatchlistFilms,
  listMembers,
  listSavedViews,
  listSources,
  lists,
  userIdentities,
  users,
} from "../db/schema.js";
import { findOrCreateGame } from "./gameCatalog.js";
import { generateShareSlug } from "./shareSlug.js";
import { addToMyGames } from "./userGames.js";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type SeedIdentity = { email: string; displayName: string };

type SeedOptions = {
  /**
   * Test hook: stop with an error after this many lists were newly written,
   * to prove a later run resumes. Unset in normal runs.
   */
  failAfterLists?: number | undefined;
};

type SeedResult =
  | { status: "skipped"; reason: "account-has-own-lists" }
  | { status: "seeded"; insertedLists: string[] };

export class SeedInterrupted extends Error {}

const FRIEND_EMAIL = "friend@workshop.local";
const FRIEND_DISPLAY_NAME = "Alex";
const LETTERBOXD_MATCH_LIST = "Movie Match";

type SeedItem = {
  title: string;
  url?: string;
  note?: string;
  content?: Record<string, unknown>;
  position?: number;
  completed?: boolean;
  /** Manual labels (spec §2.1) — lowercase; powers the filter-chip bar. */
  tags?: string[];
};

type SeedFixture = {
  name: string;
  emoji: string;
  color: "sunset" | "ocean" | "forest" | "grape" | "rose" | "sand" | "slate";
  description?: string;
  sharedWithFriend?: boolean;
  itemKind: ItemKind;
  modules: ModuleName[];
  items: SeedItem[];
  /** Saved views (spec §2.3) — named, shared tag-filter presets on the list. */
  savedViews?: Array<{ name: string; tags: string[] }>;
};

const FIXTURES: SeedFixture[] = [
  {
    name: "Movie Night",
    emoji: "🎬",
    color: "sunset",
    description: "Saturday picks before they leave the theatre.",
    sharedWithFriend: true,
    itemKind: "movie",
    modules: ["todo", "ranking"],
    items: [
      {
        title: "Dune: Part Two",
        position: 1024,
        content: {
          source: "tmdb",
          sourceId: "693134",
          posterUrl: "https://image.tmdb.org/t/p/w500/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
          year: 2024,
          runtimeMinutes: 166,
          overview:
            "Paul Atreides unites with the Fremen to seek revenge against the conspirators.",
        },
      },
      {
        title: "Past Lives",
        position: 2048,
        content: {
          source: "tmdb",
          sourceId: "666277",
          posterUrl: "https://image.tmdb.org/t/p/w500/k3waqVXSnvCZWfJYNtdamTgTtTA.jpg",
          year: 2023,
          runtimeMinutes: 106,
          overview: "Two deeply connected childhood friends reunite for one fateful week.",
        },
      },
      {
        title: "The Iron Claw",
        completed: true,
        content: {
          source: "tmdb",
          sourceId: "768362",
          posterUrl: "https://image.tmdb.org/t/p/w500/6OnoMgGFuZ921eV8v8yEyXoag19.jpg",
          year: 2023,
          runtimeMinutes: 132,
        },
      },
    ],
  },
  {
    name: "TV Queue",
    emoji: "📺",
    color: "ocean",
    itemKind: "tv",
    modules: ["todo", "ranking"],
    items: [
      {
        title: "Severance",
        position: 1024,
        content: {
          source: "tmdb",
          sourceId: "95396",
          posterUrl: "https://image.tmdb.org/t/p/w500/lFf6LLrQjYldcZItzOkGmMMigP7.jpg",
          year: 2022,
        },
      },
      {
        title: "The Bear",
        completed: true,
        content: {
          source: "tmdb",
          sourceId: "136315",
          posterUrl: "https://image.tmdb.org/t/p/w500/zPyHHRxKxiE4n2dz1lAjbqdkVNz.jpg",
          year: 2022,
        },
      },
    ],
  },
  {
    name: "Reading List",
    emoji: "📚",
    color: "forest",
    description: "On the nightstand.",
    itemKind: "book",
    modules: ["todo", "ranking"],
    items: [
      {
        title: "The Three-Body Problem",
        position: 1024,
        content: {
          source: "google_books",
          sourceId: "p9-yzwEACAAJ",
          coverUrl:
            "https://books.google.com/books/content?id=p9-yzwEACAAJ&printsec=frontcover&img=1&zoom=1",
          authors: ["Liu Cixin"],
          year: 2014,
          pageCount: 416,
        },
      },
      {
        title: "Project Hail Mary",
        position: 2048,
        content: {
          source: "google_books",
          sourceId: "lwTAEACAAJ",
          coverUrl:
            "https://books.google.com/books/content?id=lwTAEACAAJ&printsec=frontcover&img=1&zoom=1",
          authors: ["Andy Weir"],
          year: 2021,
          pageCount: 496,
        },
      },
      {
        title: "Tomorrow, and Tomorrow, and Tomorrow",
        content: {
          authors: ["Gabrielle Zevin"],
          year: 2022,
        },
      },
    ],
  },
  {
    name: "Date Ideas",
    emoji: "💜",
    color: "rose",
    sharedWithFriend: true,
    itemKind: "link",
    modules: ["todo", "ranking"],
    items: [
      {
        title: "Sunset hike at Twin Peaks",
        url: "https://sftravel.com/explore/twin-peaks",
        note: "Pack a jacket — wind picks up after 7pm.",
        position: 1024,
        content: { siteName: "sftravel.com" },
        tags: ["outdoors", "free"],
      },
      {
        title: "Tea at Smith",
        url: "https://www.smithtea.com/",
        position: 2048,
        content: { siteName: "Smith Teamaker" },
        tags: ["cozy"],
      },
    ],
    savedViews: [
      { name: "Outdoors", tags: ["outdoors"] },
      { name: "Cozy nights", tags: ["cozy"] },
    ],
  },
  {
    name: "Trip Bucket List",
    emoji: "✈️",
    color: "sand",
    itemKind: "link",
    modules: ["todo", "ranking"],
    items: [
      { title: "Tokyo cherry blossoms", note: "Late March / early April", position: 1024 },
      { title: "Lisbon weekend", note: "Stay in Alfama.", position: 2048 },
    ],
  },
  {
    name: "Ski gang games",
    emoji: "🎮",
    color: "slate",
    sharedWithFriend: true,
    itemKind: "link",
    modules: ["leaderboard", "ranking"],
    items: [
      {
        title: "maptap",
        url: "https://maptap.gg/",
        position: 512,
        content: { siteName: "maptap.gg" },
      },
      {
        title: "Globle",
        url: "https://globle-game.com/",
        position: 2048,
        content: {
          siteName: "Globle",
          thumbnailUrl: "https://globle-game.com/globle-preview.png",
        },
      },
      {
        title: "Satle",
        url: "https://satle.ca/",
        position: 3072,
        content: { siteName: "satle.ca" },
      },
      {
        title: "travle",
        url: "https://travle.earth",
        position: 4096,
        content: {
          siteName: "travle.earth",
          thumbnailUrl: "https://travle.earth/images/previews/countries_preview.png",
        },
      },
      {
        title: "Daily Tens",
        url: "https://dailytens.com/",
        position: 5120,
        content: { siteName: "dailytens.com" },
      },
      {
        title: "Tradle",
        url: "https://tradle.net/",
        position: 6144,
        content: { siteName: "tradle.net" },
      },
    ],
  },
];
/** Every list name the seed owns. */
const SEED_LIST_NAMES: readonly string[] = [...FIXTURES.map((f) => f.name), LETTERBOXD_MATCH_LIST];

async function ensureSeedUser(db: Db | Tx, email: string, displayName: string) {
  const [existing] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = lower(${email})`)
    .limit(1);
  if (existing) return existing;
  const [created] = await db.insert(users).values({ email, displayName }).returning();
  if (!created) throw new Error(`[seed] failed to create user ${email}`);
  await db
    .insert(userIdentities)
    .values({ provider: "apple", providerSub: `dev:${email}`, userId: created.id })
    .onConflictDoNothing();
  return created;
}

async function ownedListNames(db: Db, ownerId: string): Promise<Set<string>> {
  const rows = await db
    .select({ name: lists.name })
    .from(lists)
    .where(and(eq(lists.ownerId, ownerId), isNull(lists.archivedAt)));
  return new Set(rows.map((r) => r.name));
}

/** Letterboxd handle for the identity: its email's local part, letters and digits. */
function letterboxdHandle(email: string): string {
  return (
    email
      .split("@")[0]
      ?.replace(/[^a-z0-9]/gi, "")
      .toLowerCase() || "preview"
  );
}

export async function seedDevData(
  db: Db,
  identity: SeedIdentity,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = lower(${identity.email})`)
    .limit(1);
  if (existing) {
    const owned = await ownedListNames(db, existing.id);
    if ([...owned].some((name) => !SEED_LIST_NAMES.includes(name))) {
      return { status: "skipped", reason: "account-has-own-lists" };
    }
  }

  const preview = await ensureSeedUser(db, identity.email, identity.displayName);
  const friend = await ensureSeedUser(db, FRIEND_EMAIL, FRIEND_DISPLAY_NAME);
  const owned = await ownedListNames(db, preview.id);
  const insertedLists: string[] = [];
  const inserted = (name: string) => {
    insertedLists.push(name);
    if (options.failAfterLists !== undefined && insertedLists.length >= options.failAfterLists) {
      throw new SeedInterrupted(`[seed] interrupted after ${insertedLists.join(", ")}`);
    }
  };

  for (const fixture of FIXTURES) {
    if (owned.has(fixture.name)) continue;
    await db.transaction((tx) => insertFixture(tx, fixture, preview.id, friend.id));
    inserted(fixture.name);
  }
  if (!owned.has(LETTERBOXD_MATCH_LIST)) {
    await db.transaction((tx) =>
      seedLetterboxdMatch(tx, preview.id, friend.id, letterboxdHandle(identity.email)),
    );
    inserted(LETTERBOXD_MATCH_LIST);
  }
  await seedFriendGraph(db, preview.id, friend.id);
  return { status: "seeded", insertedLists };
}

async function insertFixture(tx: Tx, fixture: SeedFixture, previewId: string, friendId: string) {
  const [list] = await tx
    .insert(lists)
    .values({
      name: fixture.name,
      emoji: fixture.emoji,
      color: fixture.color,
      description: fixture.description ?? null,
      ownerId: previewId,
      itemKind: fixture.itemKind,
      modules: fixture.modules,
      shareSlug: generateShareSlug(),
    })
    .returning();
  if (!list) throw new Error(`[seed] failed to insert list ${fixture.name}`);

  await tx.insert(listMembers).values({ listId: list.id, userId: previewId, role: "owner" });

  if (fixture.sharedWithFriend) {
    await tx.insert(listMembers).values({ listId: list.id, userId: friendId, role: "member" });
    await tx.insert(activityEvents).values({
      listId: list.id,
      actorId: friendId,
      eventType: "member_joined",
      payload: {},
    });
  }

  await tx.insert(activityEvents).values({
    listId: list.id,
    actorId: previewId,
    eventType: "list_created",
    payload: { name: list.name, itemKind: fixture.itemKind, modules: fixture.modules },
  });

  for (const seedItem of fixture.items) {
    const [item] = await tx
      .insert(items)
      .values({
        listId: list.id,
        kind: fixture.itemKind,
        title: seedItem.title,
        url: seedItem.url ?? null,
        note: seedItem.note ?? null,
        content: seedItem.content ?? {},
        position: seedItem.position ?? null,
        addedBy: previewId,
        completed: seedItem.completed ?? false,
        completedAt: seedItem.completed ? new Date() : null,
        completedBy: seedItem.completed ? previewId : null,
      })
      .returning();
    if (!item) throw new Error(`[seed] failed to insert item ${seedItem.title}`);

    if (seedItem.tags && seedItem.tags.length > 0) {
      await tx.insert(itemTags).values(seedItem.tags.map((tag) => ({ itemId: item.id, tag })));
    }

    await tx.insert(activityEvents).values({
      listId: list.id,
      actorId: previewId,
      eventType: "item_added",
      itemId: item.id,
      payload: { title: item.title, kind: fixture.itemKind },
    });

    if (seedItem.completed) {
      await tx.insert(activityEvents).values({
        listId: list.id,
        actorId: previewId,
        eventType: "item_completed",
        itemId: item.id,
        payload: { title: item.title },
      });
    }
  }

  if (fixture.savedViews && fixture.savedViews.length > 0) {
    await tx.insert(listSavedViews).values(
      fixture.savedViews.map((v, i) => ({
        listId: list.id,
        name: v.name,
        config: { tags: v.tags },
        createdBy: previewId,
        position: i,
      })),
    );
  }
}

/**
 * A lived-in Letterboxd-match list: both seed users have a connected
 * Letterboxd username + cached watchlist (no live scrape — fixture rows),
 * two films overlap and exist as matched items, and one pending suggestion
 * from the friend awaits the preview user's accept. Runs in one transaction.
 */
async function seedLetterboxdMatch(
  db: Tx,
  previewId: string,
  friendId: string,
  previewHandle: string,
) {
  await db
    .update(users)
    .set({ letterboxdUsername: previewHandle, letterboxdSyncedAt: new Date() })
    .where(eq(users.id, previewId));
  await db
    .update(users)
    .set({ letterboxdUsername: "alexfilm", letterboxdSyncedAt: new Date() })
    .where(eq(users.id, friendId));

  const watchlists: Array<{ userId: string; films: Array<[string, string, number]> }> = [
    {
      userId: previewId,
      films: [
        ["aftersun", "Aftersun", 2022],
        ["the-zone-of-interest", "The Zone of Interest", 2023],
        ["perfect-days", "Perfect Days", 2023],
        ["la-chimera", "La Chimera", 2023],
      ],
    },
    {
      userId: friendId,
      films: [
        ["aftersun", "Aftersun", 2022],
        ["the-zone-of-interest", "The Zone of Interest", 2023],
        ["anatomy-of-a-fall", "Anatomy of a Fall", 2023],
      ],
    },
  ];
  for (const wl of watchlists) {
    await db
      .insert(letterboxdWatchlistFilms)
      .values(
        wl.films.map(([slug, title, year]) => ({ userId: wl.userId, filmSlug: slug, title, year })),
      )
      .onConflictDoNothing();
  }

  const [list] = await db
    .insert(lists)
    .values({
      name: LETTERBOXD_MATCH_LIST,
      emoji: "🍿",
      color: "grape",
      description: "Films we both want to watch, straight from Letterboxd.",
      ownerId: previewId,
      itemKind: "movie",
      modules: ["ranking", "sources", "letterboxd"],
      shareSlug: generateShareSlug(),
    })
    .returning();
  if (!list) throw new Error("[seed] failed to insert letterboxd match list");

  await db.insert(listMembers).values([
    { listId: list.id, userId: previewId, role: "owner" as const },
    { listId: list.id, userId: friendId, role: "member" as const },
  ]);
  await db.insert(listSources).values({
    listId: list.id,
    kind: "letterboxd_match",
    config: {},
    lastSyncedAt: new Date(),
    lastSyncedBy: previewId,
  });

  const matched: Array<{ slug: string; title: string; year: number; position: number | null }> = [
    { slug: "aftersun", title: "Aftersun", year: 2022, position: 1024 },
    { slug: "the-zone-of-interest", title: "The Zone of Interest", year: 2023, position: null },
  ];
  for (const film of matched) {
    await db.insert(items).values({
      listId: list.id,
      kind: "movie",
      title: film.title,
      url: `https://letterboxd.com/film/${film.slug}/`,
      content: {
        source: "letterboxd",
        letterboxdUrl: `https://letterboxd.com/film/${film.slug}/`,
        letterboxdSlug: film.slug,
        year: film.year,
      },
      position: film.position,
      addedBy: previewId,
    });
  }

  // Pending suggestion from the friend — the preview user sees the accept flow.
  const [suggestion] = await db
    .insert(items)
    .values({
      listId: list.id,
      kind: "movie",
      title: "Anatomy of a Fall",
      url: "https://letterboxd.com/film/anatomy-of-a-fall/",
      content: {
        source: "letterboxd",
        letterboxdUrl: "https://letterboxd.com/film/anatomy-of-a-fall/",
        letterboxdSlug: "anatomy-of-a-fall",
        year: 2023,
      },
      addedBy: friendId,
      suggestionState: "pending",
    })
    .returning();
  if (suggestion) {
    await db.insert(itemAcceptances).values({ itemId: suggestion.id, userId: friendId });
    await db.insert(activityEvents).values({
      listId: list.id,
      actorId: friendId,
      eventType: "item_suggested",
      itemId: suggestion.id,
      payload: { title: suggestion.title, letterboxdSlug: "anatomy-of-a-fall" },
    });
  }
}

/**
 * Friend graph for the social surfaces (requests / mutuals / profiles):
 * Preview ↔ Alex and Preview ↔ Casey are friends; Sam knows both (2 mutual
 * friends), Riley knows Alex (1), and Quinn (also 1) has a pending inbound
 * request to the preview user so the Requests section + profile-menu badge render. Alex
 * gets two Games-tab games (Globle scored today, one the preview user shares) so the
 * friend profile page has content.
 */
async function seedFriendGraph(db: Db, previewId: string, friendId: string) {
  const casey = await ensureSeedUser(db, "casey@workshop.local", "Casey");
  const sam = await ensureSeedUser(db, "sam@workshop.local", "Sam");
  const riley = await ensureSeedUser(db, "riley@workshop.local", "Riley");
  const quinn = await ensureSeedUser(db, "quinn@workshop.local", "Quinn");

  const edge = (a: string, b: string) =>
    a < b ? { userLow: a, userHigh: b } : { userLow: b, userHigh: a };
  await db
    .insert(friendships)
    .values([
      edge(previewId, friendId),
      edge(previewId, casey.id),
      edge(friendId, sam.id),
      edge(casey.id, sam.id),
      edge(friendId, riley.id),
      edge(friendId, quinn.id),
    ])
    .onConflictDoNothing();

  // Signup attribution (users.signup_source / referred_by_user_id) so the admin
  // users tab shows each recorded kind: Alex came in on the preview user's friend invite,
  // Sam on Alex's play link, Riley found the web app via a referral, Casey
  // signed up from the App Store, Quinn predates attribution (left NULL).
  const attributions: [string, Partial<typeof users.$inferInsert>][] = [
    [
      friendId,
      {
        signupSource: "friend_invite",
        referredByUserId: previewId,
        signupContext: { linkResolved: true },
      },
    ],
    [
      sam.id,
      {
        signupSource: "play_link",
        referredByUserId: friendId,
        signupContext: { linkResolved: true },
      },
    ],
    [
      riley.id,
      {
        signupSource: "web_referral",
        signupContext: {
          referrer: "https://news.ycombinator.com/item",
          landingPath: "/",
          utm: { source: "hn" },
        },
      },
    ],
    [casey.id, { signupSource: "none", signupContext: {} }],
  ];
  for (const [id, values] of attributions) {
    await db
      .update(users)
      .set(values)
      .where(and(eq(users.id, id), isNull(users.signupSource)));
  }

  // Pending directed request: Quinn → preview user (token stays NULL — directed rows
  // never carry a share-link token).
  await db
    .insert(friendRequests)
    .values({ inviterId: quinn.id, inviteeId: previewId })
    .onConflictDoNothing();

  // Games for the profile page: the preview user and Alex share Globle (Alex scored
  // today); Wordle is Alex-only so the preview user sees the quick-add affordance.
  const globle = await findOrCreateGame("https://globle-game.com/", undefined, db);
  const wordle = await findOrCreateGame(
    "https://www.nytimes.com/games/wordle/index.html",
    undefined,
    db,
  );
  await addToMyGames(previewId, globle.id, db);
  await addToMyGames(friendId, globle.id, db);
  await addToMyGames(friendId, wordle.id, db);
  const todayKey = new Date().toISOString().slice(0, 10);
  const dayKey = (daysAgo: number) =>
    new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  // The preview user has played Globle the last five days running, so the Games-home card
  // shows the "🔥 5" streak flame next to the title (a "play today" CTA).
  const previewStreakDays = [todayKey, dayKey(1), dayKey(2), dayKey(3), dayKey(4)];
  await db
    .insert(gameScores)
    .values([
      {
        gameId: globle.id,
        userId: friendId,
        periodKey: todayKey,
        scoreRaw: "🌎 Jun 11, 2026 🔥 2 | Avg. Guesses: 5\n🟨🟧🟥🟩 = 4\nhttps://globle-game.com",
        scoreValue: "4",
      },
      ...previewStreakDays.map((periodKey, i) => ({
        gameId: globle.id,
        userId: previewId,
        periodKey,
        scoreRaw: `🌎 Globle 🔥 ${previewStreakDays.length - i} | Avg. Guesses: 3\n🟨🟩 = ${2 + i}\nhttps://globle-game.com`,
        scoreValue: String(2 + i),
      })),
    ])
    .onConflictDoNothing();

  // Reactions both ways so the Games card shows a chip the viewer gave (on
  // Alex's row) and one they received (on their own row). Both are mutual-friend
  // reactions, so they pass the friend-graph visibility gate from either side.
  await db
    .insert(gameScoreReactions)
    .values([
      {
        gameId: globle.id,
        periodKey: todayKey,
        scoreUserId: friendId,
        reactorUserId: previewId,
        emoji: "🔥",
      },
      {
        gameId: globle.id,
        periodKey: todayKey,
        scoreUserId: previewId,
        reactorUserId: friendId,
        emoji: "🎉",
      },
    ])
    .onConflictDoNothing();
}
