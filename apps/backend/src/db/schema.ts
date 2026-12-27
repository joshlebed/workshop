import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const memberRoleEnum = pgEnum("member_role", ["owner", "member"]);

export const authProviderEnum = pgEnum("auth_provider", ["apple", "google"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email"),
    /** See `users_display_name_check` below and `lib/displayName.ts`. */
    displayName: text("display_name"),
    /**
     * Key of the profile picture in image storage
     * (`avatars/<userId>/<content hash>.<ext>`). NULL = initials.
     */
    avatarKey: text("avatar_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
    /**
     * Server-side session revocation cutoff. When set, any session token whose
     * `iat` is earlier than this timestamp is rejected by the auth middleware,
     * effectively signing the user out of every device. Bumped by the
     * `DELETE /v1/users/me/sessions` endpoint. NULL = never revoked.
     */
    sessionsInvalidatedAt: timestamp("sessions_invalidated_at", { withTimezone: true }),
    /**
     * Account-level Letterboxd username (lowercase, as it appears in
     * `letterboxd.com/<username>/`). Set via `PUT /v1/users/me/letterboxd`,
     * reused by every Letterboxd-match list the user belongs to.
     * NULL = not connected.
     */
    letterboxdUsername: text("letterboxd_username"),
    /** Last time the user connected or changed Letterboxd. Counted by the daily digest. */
    letterboxdConnectedAt: timestamp("letterboxd_connected_at", { withTimezone: true }),
    /** When the user's cached watchlist (`letterboxd_watchlist_films`) was last refreshed. */
    letterboxdSyncedAt: timestamp("letterboxd_synced_at", { withTimezone: true }),
    /**
     * How this account found the app, recorded once at signup from what the
     * signing-in client knew (`lib/signupAttribution.ts`). One of
     * `SIGNUP_SOURCES` (`friend_invite` | `play_link` | `list_invite` |
     * `web_referral` | `none`). NULL = the account predates attribution, or
     * signed up on a client that sent nothing (pre-1.2.x OTA / dev auth).
     */
    signupSource: text("signup_source"),
    /**
     * Whose link brought them in (friend-invite inviter, play-link sharer,
     * list-invite sender). NULL when unknown. SET NULL so deleting the referrer
     * never blocks or cascades into the referred account.
     */
    referredByUserId: uuid("referred_by_user_id").references((): AnyPgColumn => users.id, {
      onDelete: "set null",
    }),
    /**
     * Raw acquisition details for the operator: `{ referrer, landingPath, utm,
     * linkResolved }` (`SignupContext` in lib/signupAttribution.ts). NULL with
     * `signup_source` NULL; may be `{}` when the client knew nothing.
     */
    signupContext: jsonb("signup_context"),
  },
  (t) => ({
    emailLowerIdx: uniqueIndex("users_email_lower_idx")
      .on(sql`lower(${t.email})`)
      .where(sql`email IS NOT NULL`),
    /**
     * NULL (no name chosen yet → onboarding) or a real name: at least one
     * non-whitespace character and at most 40 characters. The full rule
     * (trimmed, single line, content filter) is `lib/displayName.ts`; this is
     * the backstop for any write path that skips it.
     */
    displayNameCheck: check(
      "users_display_name_check",
      sql`${t.displayName} IS NULL OR (${t.displayName} ~ '[^[:space:]]' AND char_length(${t.displayName}) <= 40)`,
    ),
  }),
);

export const userIdentities = pgTable(
  "user_identities",
  {
    provider: authProviderEnum("provider").notNull(),
    providerSub: text("provider_sub").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    /**
     * The OAuth `client_id` this identity was minted for — the identity
     * token's `aud` claim (Apple: the iOS bundle id or the web Services ID).
     * Apple's token endpoints are per-client, so revoking on account deletion
     * needs the exact client the refresh token was issued to. NULL on rows
     * created before provider-revocation support landed.
     */
    providerClientId: text("provider_client_id"),
    /**
     * Provider refresh token, AES-256-GCM sealed by `lib/secretBox.ts` (key
     * derived from `SESSION_SECRET`). Apple only returns this once, in
     * exchange for the sign-in `authorizationCode`; we keep it solely to call
     * `POST https://appleid.apple.com/auth/revoke` when the user deletes their
     * account, as App Store Review Guideline 5.1.1(v) requires. NULL means we
     * have nothing to revoke (old row, code not forwarded, or exchange failed).
     */
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    /** When `refresh_token_encrypted` was last written. */
    refreshTokenUpdatedAt: timestamp("refresh_token_updated_at", { withTimezone: true }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.provider, t.providerSub] }),
    userIdx: index("user_identities_user_idx").on(t.userId),
  }),
);

/**
 * Long-lived, independently revocable device sessions. Access tokens remain
 * short-lived HMACs; this row owns refresh rotation, idle/absolute expiry, and
 * the current impersonation target for one browser or native installation.
 * Raw refresh tokens are never stored: the token is derived from `(id,
 * refresh_version)` with `SESSION_SECRET`.
 */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    refreshVersion: integer("refresh_version").notNull().default(1),
    impersonatedUserId: uuid("impersonated_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    platform: text("platform"),
    appVersion: text("app_version"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().default(sql`now()`),
    idleExpiresAt: timestamp("idle_expires_at", { withTimezone: true }).notNull(),
    absoluteExpiresAt: timestamp("absolute_expires_at", { withTimezone: true }).notNull(),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // Highest refresh_version whose access token has been seen on an
    // authenticated request. Lets a refresh tell "the client never received
    // the rotated credential" (newest version unused → re-issue it) apart from
    // "someone else is using it" (newest version used → replay → revoke).
    lastUsedRefreshVersion: integer("last_used_refresh_version"),
  },
  (t) => ({
    userIdx: index("auth_sessions_user_idx").on(t.userId),
    activeExpiryIdx: index("auth_sessions_active_expiry_idx")
      .on(t.absoluteExpiresAt)
      .where(sql`revoked_at IS NULL`),
  }),
);

/**
 * Expo push destinations registered by native installations. A token is
 * globally unique and moves to the currently authenticated user when it is
 * re-registered (Expo can reuse the same installation token after sign-out).
 * The most-recently-seen token supplies the user's canonical timezone for
 * account-level reminder preferences and scheduled delivery.
 */
export const pushTokens = pgTable(
  "push_tokens",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expoPushToken: text("expo_push_token").primaryKey(),
    platform: text("platform").notNull(),
    timezone: text("timezone").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    userLastSeenIdx: index("push_tokens_user_last_seen_idx").on(t.userId, t.lastSeenAt),
  }),
);

/** Account-level notification settings. Missing rows use the same disabled defaults. */
export const notificationPrefs = pgTable(
  "notification_prefs",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    playReminderEnabled: boolean("play_reminder_enabled").notNull().default(false),
    playReminderHour: smallint("play_reminder_hour"),
    lastRemindedAt: timestamp("last_reminded_at", { withTimezone: true }),
    /**
     * Pushes for pokes and challenges (pokes v2). Off stops the push only: the
     * poke or challenge is still recorded and shows in the inbox.
     */
    pokesEnabled: boolean("pokes_enabled").notNull().default(true),
  },
  (t) => ({
    playReminderHourCheck: check(
      "notification_prefs_play_reminder_hour_check",
      sql`${t.playReminderHour} BETWEEN 0 AND 23`,
    ),
    enabledHourIdx: index("notification_prefs_enabled_hour_idx")
      .on(t.playReminderHour)
      .where(sql`play_reminder_enabled = true`),
  }),
);

export const lists = pgTable(
  "lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    emoji: text("emoji").notNull(),
    color: text("color").notNull(),
    description: text("description"),
    /** Key of the cover photo in image storage (`list-covers/<listId>/<hash>.<ext>`). */
    coverPhotoKey: text("cover_photo_key"),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /**
     * Behaviors enabled on this list. Plain text array; the app interprets
     * the names (see `@workshop/shared/modules`). NULL on legacy rows during
     * the migration window; backfilled from `lists.type` in 0014.
     */
    modules: text("modules").array().notNull().default(sql`'{}'::text[]`),
    /**
     * Constrains the kind of items the list accepts. NULL = unconstrained
     * (Blank List). Backfilled from `lists.type` in 0014.
     */
    itemKind: text("item_kind"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * Short, public, rotatable identifier used in share URLs (`/l/:slug`).
     * 8 chars of base62; unique across all lists. Backfilled from a
     * Postgres random generator in migration 0019 for legacy rows;
     * generated by `generateShareSlug` for new rows.
     */
    shareSlug: text("share_slug").notNull().unique(),
    /**
     * Link visibility — `off` (slug 404s for non-members), `view` (anyone
     * with the link can read the list), `join` (anyone with the link can
     * join as a member). Defaults to `join` so existing share semantics
     * carry over.
     */
    shareVisibility: text("share_visibility").notNull().default("join"),
  },
  (t) => ({
    ownerIdx: index("lists_owner_idx").on(t.ownerId),
    ownerUpdatedIdx: index("lists_owner_updated_idx").on(t.ownerId, t.updatedAt),
    shareSlugIdx: index("lists_share_slug_idx").on(t.shareSlug),
  }),
);

export const listMembers = pgTable(
  "list_members",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRoleEnum("role").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().default(sql`now()`),
    pinnedAt: timestamp("pinned_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    mutedAt: timestamp("muted_at", { withTimezone: true }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.listId, t.userId] }),
    userIdx: index("list_members_user_idx").on(t.userId),
    ownerUniq: uniqueIndex("list_members_one_owner_idx").on(t.listId).where(sql`role = 'owner'`),
  }),
);

export const listInvites = pgTable(
  "list_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    email: text("email"),
    token: text("token").notNull().unique(),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    listIdx: index("list_invites_list_idx").on(t.listId),
    emailIdx: index("list_invites_email_idx").on(t.email),
  }),
);

export const items = pgTable(
  "items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    url: text("url"),
    note: text("note"),
    /**
     * Content shape for this item. Validated per-kind by zod schemas in
     * `@workshop/shared/itemKinds`. NULL on legacy rows during the migration
     * window; backfilled from `items.metadata` in 0014.
     */
    kind: text("kind"),
    content: jsonb("content").notNull().default(sql`'{}'::jsonb`),
    /**
     * The list's one order (lib/positions.ts): sparse integers, ascending =
     * top. `NULL` = not placed yet: on a list with a source, the sync inbox.
     * Done and deleted rows keep theirs so they return to the same place.
     */
    position: integer("position"),
    /**
     * Retired (the old second order for unranked rows, UX pass 2.7). No
     * longer read or written; migration 0058 mirrored `position` into it so a
     * code rollback reads the same order. Droppable once that is moot.
     */
    orderKey: integer("order_key"),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    completed: boolean("completed").notNull().default(false),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
    /**
     * Where this write came from: the validated `X-Workshop-Client`, the
     * raw `X-Workshop-Platform` (`ios` | `web` | …) and `X-Workshop-App-Version`
     * of the request that wrote the row (latest write wins). NULL = written
     * before origin stamping, or by a server-side job. Read by the admin
     * analytics dashboard; never shown to users.
     */
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * Leaderboard score parsing — for items in lists with the `leaderboard`
     * module. `scoreRegex` is a JS regex pattern with a single capture group
     * around the numeric score; the backend applies it (case-insensitive) to
     * the raw score to compute `score_value`. `scoreDirection` controls
     * leaderboard sort: 'desc' = higher is better (default), 'asc' = lower is
     * better (Wordle / Satle / etc.). `gameId` links migrated daily-game list
     * items to the canonical Games surface row; daily-game scores live solely in
     * `game_scores` now (the legacy per-item `item_scores` table was dropped).
     */
    scoreRegex: text("score_regex"),
    scoreDirection: text("score_direction"),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "set null" }),
    /**
     * Suggestion lifecycle on Letterboxd-match lists (`letterboxd` module).
     * `'pending'` = suggested but not yet accepted by another member — the
     * item renders in the suggestions section, outside the ranked list.
     * NULL = a regular item (either never suggested, or promoted on accept).
     */
    suggestionState: text("suggestion_state"),
  },
  (t) => ({
    listIdx: index("items_list_idx").on(t.listId),
    gameIdx: index("items_game_idx").on(t.gameId),
    listCompletedCreatedIdx: index("items_list_completed_created_idx").on(
      t.listId,
      t.completed,
      t.createdAt,
    ),
    listPositionIdx: index("items_list_position_idx").on(t.listId, t.position),
    listOrderKeyIdx: index("items_list_order_key_idx").on(t.listId, t.orderKey),
    // Per-kind dedup partial unique indexes. Each item kind that wants
    // sync-time uniqueness declares its dedup field in
    // `@workshop/shared/itemKinds`'s `ITEM_KIND_DEDUP_FIELD`; the matching
    // index lives here. Adding a new dedupping kind is one entry there +
    // one index addition + a follow-up Drizzle migration.
    listKindDedupSpotifyIdx: uniqueIndex("items_list_spotify_album_content_idx")
      .on(t.listId, sql`(${t.content}->>'spotifyAlbumId')`)
      .where(sql`kind = 'spotify_album' AND content ? 'spotifyAlbumId'`),
    listKindDedupMovieIdx: uniqueIndex("items_list_movie_tmdb_id_idx")
      .on(t.listId, sql`(${t.content}->>'tmdbId')`)
      .where(sql`kind = 'movie' AND content ? 'tmdbId'`),
  }),
);

/**
 * Manual, kind-agnostic labels on items (spec §2.1) — many-to-many,
 * normalized lowercase, ≤40 chars. Replaced as a set via
 * `PUT /v1/items/:id/tags`; rows cascade away with the item. The tag index
 * powers the per-list `GET /v1/lists/:id/tags` aggregation.
 */
export const itemTags = pgTable(
  "item_tags",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.itemId, t.tag] }),
    tagIdx: index("item_tags_tag_idx").on(t.tag),
  }),
);

/**
 * Named, stored tag filters on a list (spec §2.3) — a saved view is a
 * one-tap preset ("Burgers" inside "Date Ideas"). `config` is
 * `{ tags: string[], sort?: string }`. Views are **shared by every list
 * member** (not per-viewer): any member creates one, the creator or the list
 * owner edits/removes it. `created_by` goes NULL (not cascade-delete) if the
 * author leaves so the shared view survives. Rows cascade with the list.
 */
export const listSavedViews = pgTable(
  "list_saved_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    config: jsonb("config").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    position: integer("position"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    listIdx: index("list_saved_views_list_idx").on(t.listId),
  }),
);

export const activityEvents = pgTable(
  "activity_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /**
     * Plain text after the 0014 migration — adding a new event type is code
     * only. The `@workshop/shared` `ActivityEventType` union is the source of
     * truth for what's valid.
     */
    eventType: text("event_type").notNull(),
    itemId: uuid("item_id").references(() => items.id, { onDelete: "cascade" }),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    listCreatedIdx: index("activity_events_list_created_idx").on(t.listId, t.createdAt),
    actorCreatedIdx: index("activity_events_actor_created_idx").on(t.actorId, t.createdAt),
  }),
);

export const userActivityReads = pgTable(
  "user_activity_reads",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.listId] }),
  }),
);

export const metadataCache = pgTable(
  "metadata_cache",
  {
    source: text("source").notNull(),
    sourceId: text("source_id").notNull(),
    data: jsonb("data").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().default(sql`now()`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.source, t.sourceId] }),
  }),
);

/**
 * External feeds attached to a list. Generalizes the legacy
 * `lists.metadata.spotifyPlaylistUrl` field — sources are first-class rows
 * keyed by (list_id, kind, config). Adding a new source kind is one entry
 * in `@workshop/shared/sourceKinds` plus a server-side sync implementation.
 */
export const listSources = pgTable(
  "list_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listId: uuid("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    config: jsonb("config").notNull(),
    /**
     * Per-source secrets (OAuth refresh tokens, per-user API keys) — sealed
     * at the application layer before insert. NULL for sources using
     * app-level credentials (today's spotify_playlist + the
     * letterboxd_list public RSS feed). See `lib/sources/secrets.ts` for
     * the seal/open envelope. §3.5 of the redesign.
     */
    secrets: jsonb("secrets"),
    /** Inbound webhook path slug — set for push-driven sources, NULL for pull. */
    webhookSlug: text("webhook_slug"),
    /** Cron interval expressed in seconds. NULL = manual sync only. */
    syncSchedule: text("sync_schedule"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastSyncedBy: uuid("last_synced_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    listIdx: index("list_sources_list_idx").on(t.listId),
    webhookSlugIdx: uniqueIndex("list_sources_webhook_slug_idx")
      .on(t.webhookSlug)
      .where(sql`webhook_slug IS NOT NULL`),
  }),
);

/**
 * Games surface (spec §3) — the global game catalog, deduped by
 * `normalized_url` (see `normalizeGameUrl` in `@workshop/shared/games`).
 * Seeded from the shared game registry (migrations 0023/0031/0032); unknown URLs
 * get a hostname title at find-or-create time. Migrated Lists leaderboard
 * items point at this table through `items.game_id` so both surfaces share the
 * same canonical game and score rows.
 */
export const games = pgTable("games", {
  id: uuid("id").primaryKey().defaultRandom(),
  normalizedUrl: text("normalized_url").notNull().unique(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  iconUrl: text("icon_url"),
  /** Key into the shared game registry; NULL for unknown games. */
  gameKey: text("game_key"),
  /** 'desc' = bigger is better, 'asc' = lower is better. */
  scoreDirection: text("score_direction").notNull().default("desc"),
  /**
   * 'seconds' when the score is a time (set by an accepted teach whose pick
   * was a duration; registry games carry theirs in code). NULL = a number.
   */
  scoreUnit: text("score_unit"),
  /**
   * User-taught parser spec (ScoreSpec jsonb) for non-registry games — see
   * `@workshop/shared/scoreParsing`. NULL when unset; registry games keep
   * their specs in code and ignore this column.
   */
  scoreSpec: jsonb("score_spec"),
  /**
   * User-taught recap formatter (SummarySpec jsonb) — the display-side twin
   * of `score_spec`; see `@workshop/shared/summarySpec`. Written alongside it
   * by the teach flow. NULL when unset; registry games keep their formatters
   * in code and ignore this column.
   */
  summarySpec: jsonb("summary_spec"),
  /**
   * JavaScript defining `parse(raw)` — how a share text becomes a score. Run
   * in the QuickJS sandbox (`lib/gameCode`); the contract is in
   * `lib/gameCode/README.md`. NULL = nobody has taught this game yet, and its
   * scores are stored as `failed` rather than guessed.
   */
  parseCode: text("parse_code"),
  /**
   * JavaScript defining `format(raw)` — the compact summary a standings row
   * shows. NULL = rows show the cleaned raw text.
   */
  formatCode: text("format_code"),
  /**
   * Which `game_code_revisions.version` the two code columns hold. 0 = no
   * code has ever been written. Bumped by every write, so a score row whose
   * `code_version` is lower was parsed by older code.
   */
  codeVersion: integer("code_version").notNull().default(0),
  /**
   * Set when two users' confirmed picks contradict each other and no parser
   * satisfies both (teach v2). Cleared when a later teach or a second agreeing
   * user settles it. NULL = no open conflict.
   */
  parseConflictAt: timestamp("parse_conflict_at", { withTimezone: true }),
  /**
   * Who chose `score_direction`. That user may change it outright; anyone
   * else's change waits for a second user asking for the same one
   * (`game_direction_requests`). NULL = seeded, or set before teach v2.
   */
  directionSetBy: uuid("direction_set_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
});

/**
 * Direction changes waiting for a second user (teach v2): one row per user
 * who asked to flip a game's `score_direction` and was not the one who set
 * it. Two users asking for the same direction apply it; the rows are then
 * deleted. Cascades on user delete — a request dies with its requester.
 */
export const gameDirectionRequests = pgTable(
  "game_direction_requests",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.gameId, t.userId] }),
  }),
);

/**
 * Append-only history of a game's parse / format code: one row per write,
 * in the same transaction as the `games` update. Answers who changed what,
 * when, and against which examples — and makes a bad change a one-step
 * revert (write the previous version's code back as a new version).
 * `authored_by` is SET NULL on user delete so the history outlives the author.
 */
export const gameCodeRevisions = pgTable(
  "game_code_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** 1, 2, 3… per game; matches `games.code_version` while it is current. */
    version: integer("version").notNull(),
    parseCode: text("parse_code"),
    formatCode: text("format_code"),
    /**
     * Where the code came from: `seed` (ported registry code, installed by
     * migration), `spec` (compiled from a taught score/summary spec),
     * `operator` (the admin script), `teach` (generated by the teach flow).
     */
    source: text("source").notNull(),
    authoredBy: uuid("authored_by").references(() => users.id, { onDelete: "set null" }),
    /** Why the change was made — free text from the author. */
    note: text("note"),
    /**
     * The labelled shares the code was checked against before it was stored:
     * `[{ raw, expected, expectedSummary? }]` (see `validateCode`).
     */
    examples: jsonb("examples").notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    gameVersionUnique: uniqueIndex("game_code_revisions_game_version_idx").on(t.gameId, t.version),
  }),
);

/**
 * Append-only audit log of the teach flow: one row per successful
 * `PUT /v1/games/:id/score-spec`, written in the same transaction as the
 * `games` update. The catalog row holds only the *current* config; this
 * table answers "who taught what, when" and makes a bad teach a
 * one-UPDATE-revert (copy the previous revision's values back onto `games`,
 * then `scripts/rescore-game.ts`). `taught_by` is SET NULL on user delete so
 * the history outlives the teacher.
 */
export const gameSpecRevisions = pgTable(
  "game_spec_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    taughtBy: uuid("taught_by").references(() => users.id, { onDelete: "set null" }),
    /** The ScoreSpec stored on the catalog row by this teach. */
    scoreSpec: jsonb("score_spec").notNull(),
    scoreDirection: text("score_direction").notNull(),
    /** The SummarySpec stored by this teach; NULL when none was taught. */
    summarySpec: jsonb("summary_spec"),
    /** The share the teacher taught from — forensic context for the spec. */
    exampleRaw: text("example_raw").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    gameCreatedIdx: index("game_spec_revisions_game_created_idx").on(t.gameId, t.createdAt),
  }),
);

/**
 * Append-only log of operator changes to `games.score_direction`
 * (`admin:game-direction`): who flipped which game from what to what, when,
 * and why. Written in the same transaction as the `games` update. A wrong
 * direction reorders every board of the game, so the change must be
 * explainable and reversible. `authored_by` is SET NULL on user delete so the
 * history outlives the author.
 */
export const gameDirectionRevisions = pgTable(
  "game_direction_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    fromDirection: text("from_direction").notNull(),
    toDirection: text("to_direction").notNull(),
    authoredBy: uuid("authored_by").references(() => users.id, { onDelete: "set null" }),
    /** Why the change was made — free text from the author. */
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    gameCreatedIdx: index("game_direction_revisions_game_created_idx").on(t.gameId, t.createdAt),
  }),
);

/**
 * "My Games" — a per-user ordered selection of catalog games. Same sparse
 * `position` scheme as `items.position` (see `lib/positions.ts` /
 * `lib/gamePositions.ts`); NULL positions sort last until first dragged.
 */
export const userGames = pgTable(
  "user_games",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    position: integer("position"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.gameId] }),
    userPositionIdx: index("user_games_user_position_idx").on(t.userId, t.position),
  }),
);

/**
 * Per-user cached Letterboxd watchlist (Letterboxd-match lists). Replaced
 * wholesale on each watchlist sync; rows are keyed by the canonical
 * Letterboxd film slug, which is stable across users — overlap between
 * members is a slug-equality join, no TMDB enrichment needed until a film
 * actually enters a list.
 */
export const letterboxdWatchlistFilms = pgTable(
  "letterboxd_watchlist_films",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    filmSlug: text("film_slug").notNull(),
    /** Display title as scraped from the watchlist page (may be null on odd markup). */
    title: text("title"),
    year: integer("year"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.filmSlug] }),
    slugIdx: index("letterboxd_watchlist_films_slug_idx").on(t.filmSlug),
  }),
);

/**
 * Per-member acceptance of a suggested item (Letterboxd-match lists). The
 * suggester gets a row at suggest time; the first row from a *different*
 * member promotes the item out of `suggestion_state = 'pending'`. Rows are
 * kept after promotion — they power the "who's in" badge, and the watchlist
 * cache join verifies whether the member actually added the film on
 * Letterboxd.
 */
export const itemAcceptances = pgTable(
  "item_acceptances",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.itemId, t.userId] }),
  }),
);

/**
 * Scores for daily games. One row per (game, user, period_key); `period_key`
 * is the puzzle day ("YYYY-MM-DD"). Games-tab posts write here directly, and
 * migrated Lists leaderboard items translate their legacy `item_id` into
 * `game_id` before reading or writing scores. The primary key identifies
 * the post. gameScorePlayers enforces one play per player per day.
 */
export const gameScores = pgTable(
  "game_scores",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodKey: text("period_key").notNull(),
    scoreValue: numeric("score_value"),
    scoreRaw: text("score_raw").notNull(),
    // Revision key for outstanding invitations. Accepted players survive edits.
    playGroup: uuid("play_group"),
    /**
     * What the game's `parse` code made of `score_raw`: `score` (a number, in
     * `score_value`), `no_result` (a real share with no score — a loss), or
     * `failed` (the code could not read it; `score_value` is NULL and the row
     * is unranked). NULL = written before code-based parsing, or with it off:
     * `score_value` is then the legacy parser's answer, where a NULL can mean
     * either of the last two.
     */
    parseStatus: text("parse_status"),
    /**
     * The row's display text, computed at upload: the game's `format` output,
     * or the cleaned raw text when there is none. NULL with a `parse_status`
     * = nothing worth showing (a URL-only share); NULL without = not computed.
     */
    scoreSummary: text("score_summary"),
    /**
     * Where `score_value` came from, for rows stored code is authoritative
     * for: `parsed` (the game's `parse` code read it) or `picked` (the poster
     * chose it — the correction flow; nothing writes this yet). NULL on rows
     * the legacy parser wrote. A row is "adjusted" when this is `picked` and
     * the current code reads the text differently — derived, never stored.
     */
    scoreSource: text("score_source"),
    /** `games.code_version` at the time this row was parsed. NULL = legacy. */
    codeVersion: integer("code_version"),
    /**
     * The player's pick, when `score_source` is `picked`:
     * `{ kind: "feature", feature }` (a `ScoreFeature` the server computed from
     * `score_raw`) or `{ kind: "no_result" }`. Never a client-supplied value.
     */
    pick: jsonb("pick"),
    /**
     * The pick is a confirmed training example: its text positively matches
     * the game by label or URL. New parser code must reproduce every such
     * pick from the last 30 days. Other picks only fix their own row.
     */
    pickIsExample: boolean("pick_is_example").notNull().default(false),
    /**
     * A stored copy of a derived fact: the row is picked and the game's
     * current parser returns something else for `score_raw` — friends see
     * "adjusted". Kept so standings do not run the sandbox per row; re-derived
     * by `recomputeAdjusted` whenever the pick or the parser version changes.
     * Never true for an "I didn't finish" pick.
     */
    pickAdjusted: boolean("pick_adjusted").notNull().default(false),
    /**
     * How the latest write arrived — the score's *entry surface*, a different
     * fact from `score_source` (how its value was derived): `share_extension`
     * (iOS share sheet → /share/pick-game), `paste` (in-app paste) or NULL before reporting.
     * Latest write wins; the first-ever share-sheet score is durably
     * recorded in `user_flags` instead (see the upsert routes).
     */
    entrySource: text("entry_source"),
    /**
     * Where this write came from: the validated `X-Workshop-Client`, the
     * raw `X-Workshop-Platform` (`ios` | `web` | …) and `X-Workshop-App-Version`
     * of the request that wrote the row (latest write wins). NULL = written
     * before origin stamping, or by a server-side job. Read by the admin
     * analytics dashboard; never shown to users.
     */
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
    /**
     * The player's own note on this score ("no hints", "played together").
     * Shown to friends beside the score; never read by parsing or ranking.
     * Written only by `PUT /v1/games/:id/scores/:periodKey/note`
     * (`lib/scoreNotes.ts`): a score re-post leaves it alone, clearing the
     * score deletes it with the row. NULL = no note; never blank.
     */
    note: text("note"),
    // Preserve the audience of notes posted before shared conversations.
    noteFriendsOnly: boolean("note_friends_only").notNull().default(false),
    noteSpoiler: boolean("note_spoiler").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.gameId, t.userId, t.periodKey] }),
    noteCheck: check(
      "game_scores_note_check",
      sql`${t.note} IS NULL OR (char_length(${t.note}) BETWEEN 1 AND 80 AND ${t.note} = btrim(${t.note}))`,
    ),
    gamePeriodIdx: index("game_scores_game_period_idx").on(t.gameId, t.periodKey),
    userCreatedIdx: index("game_scores_user_created_idx").on(t.userId, t.createdAt),
    scoreSourceCheck: check(
      "game_scores_score_source_check",
      sql`${t.scoreSource} IN ('parsed', 'picked')`,
    ),
    parseStatusCheck: check(
      "game_scores_parse_status_check",
      sql`${t.parseStatus} IN ('score', 'no_result', 'failed')`,
    ),
  }),
);

/**
 * One daily slot per player, including the original poster. Inserting the
 * score reserves the owner's slot in the same statement (migration 0085).
 * Accepting competes for that same key without copying any result fields.
 */
export const gameScorePlayers = pgTable(
  "game_score_players",
  {
    gameId: uuid("game_id").notNull(),
    periodKey: text("period_key").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
  },
  (t) => ({
    pk: primaryKey({ name: "game_score_players_pk", columns: [t.gameId, t.userId, t.periodKey] }),
    scoreFk: foreignKey({
      columns: [t.gameId, t.ownerId, t.periodKey],
      foreignColumns: [gameScores.gameId, gameScores.userId, gameScores.periodKey],
      name: "game_score_players_score_fk",
    }).onDelete("cascade"),
    byOwner: index("game_score_players_owner_idx").on(t.gameId, t.ownerId, t.periodKey),
    byPlayer: index("game_score_players_user_created_idx").on(t.userId, t.createdAt),
  }),
);

/** For per-player stats and activity only. Boards and editing use gameScores. */
export const gameScoreCredits = pgView("game_score_credits", {
  gameId: uuid("game_id").notNull(),
  userId: uuid("user_id").notNull(),
  ownerId: uuid("owner_id").notNull(),
  periodKey: text("period_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  scoreValue: numeric("score_value"),
  scoreRaw: text("score_raw").notNull(),
  scoreSummary: text("score_summary"),
  parseStatus: text("parse_status"),
  entrySource: text("entry_source"),
  client: text("client"),
  platform: text("platform"),
  appVersion: text("app_version"),
}).as(sql`
  SELECT p.game_id, p.user_id, p.owner_id, p.period_key, p.created_at,
    s.score_value, s.score_raw, s.score_summary, s.parse_status,
    CASE WHEN p.user_id = p.owner_id THEN s.entry_source ELSE 'crosspost' END AS entry_source,
    CASE WHEN p.user_id = p.owner_id THEN s.client ELSE p.client END AS client,
    CASE WHEN p.user_id = p.owner_id THEN s.platform ELSE p.platform END AS platform,
    CASE WHEN p.user_id = p.owner_id THEN s.app_version ELSE p.app_version END AS app_version
  FROM game_score_players p JOIN game_scores s
    ON (s.game_id, s.user_id, s.period_key) = (p.game_id, p.owner_id, p.period_key)
`);

/** Tied to one posted result. Replacing it retires outstanding invitations. */
export const scoreInvites = pgTable(
  "score_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id").notNull(),
    senderId: uuid("sender_id").notNull(),
    periodKey: text("period_key").notNull(),
    playGroup: uuid("play_group").notNull(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
  },
  (t) => ({
    scoreFk: foreignKey({
      columns: [t.gameId, t.senderId, t.periodKey],
      foreignColumns: [gameScores.gameId, gameScores.userId, gameScores.periodKey],
      name: "score_invites_score_fk",
    }).onDelete("cascade"),
    once: uniqueIndex("score_invites_once").on(t.playGroup, t.senderId, t.recipientId),
    recipientDay: index("score_invites_recipient_day").on(t.recipientId, t.periodKey),
  }),
);

/**
 * One row per (user, client app, platform, app version, UTC day) on which the
 * user made at least one authenticated, non-impersonated request — so a
 * person on both web and iOS shows up under both. Written by the `requestLog`
 * middleware (memoized per Lambda container, so it is one tiny insert per
 * user per app per day) and read only by the admin analytics dashboard
 * (`GET /v1/admin/analytics`) for DAU / MAU. `client` is the validated
 * `X-Workshop-Client` value; requests without the header are attributed to
 * `workshop` (pre-header installs are all Workshop). Rows before 2026-10-29
 * were backfilled in migration 0050 from `game_scores` (→ highscore) and
 * `activity_events` (→ workshop), so early history is a lower bound.
 */
export const userActivityDays = pgTable(
  "user_activity_days",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    client: text("client").notNull(),
    /** Raw `X-Workshop-Platform` (`ios` | `web` | …); `unknown` when absent. */
    platform: text("platform").notNull().default("unknown"),
    /** Raw `X-Workshop-App-Version`; `unknown` when absent. */
    appVersion: text("app_version").notNull().default("unknown"),
    day: date("day").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.client, t.platform, t.appVersion, t.day] }),
    clientDayIdx: index("user_activity_days_client_day_idx").on(t.client, t.day),
  }),
);

/**
 * Hourly request-traffic rollups, materialized from the CloudWatch request
 * log by the `request-rollups` Lambda job (`jobs/requestRollups.ts`, hourly
 * via EventBridge Scheduler). One row per (hour, client, platform, app
 * version, method, route); the job rewrites the last few complete hours each
 * run, so re-runs are idempotent. `client` is the validated
 * `X-Workshop-Client` (`unknown` when the request carried none — bots, curl,
 * pre-header installs). Read only by the admin analytics dashboard.
 */
/**
 * One row per operator alert already sent, so a daily check can say "70% of
 * this month's quota" once. The key names the alert and its period.
 */
export const opsAlertMarks = pgTable("ops_alert_marks", {
  key: text("key").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const requestRollups = pgTable(
  "request_rollups",
  {
    hour: timestamp("hour", { withTimezone: true }).notNull(),
    client: text("client").notNull(),
    platform: text("platform").notNull(),
    appVersion: text("app_version").notNull(),
    method: text("method").notNull(),
    route: text("route").notNull(),
    requests: integer("requests").notNull(),
    /** Distinct signed-in users in the hour for this combination. */
    users: integer("users").notNull(),
    /** Responses with status >= 500. */
    errors: integer("errors").notNull(),
    avgMs: integer("avg_ms").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.hour, t.client, t.platform, t.appVersion, t.method, t.route] }),
    hourIdx: index("request_rollups_hour_idx").on(t.hour),
  }),
);

/**
 * Which hardware each signed-in HighScore account used on each UTC day, from
 * the CloudWatch request log (`jobs/deviceRollups.ts`). `modelId` is Apple's
 * shared code (`iPhone17,3`), never a device identifier; both model columns are
 * empty for the web and for iOS builds that don't report a model. Rows older
 * than a year are pruned, like the log they came from. Read only by the admin
 * hardware chart, which returns counts.
 */
export const highscoreDeviceDays = pgTable(
  "highscore_device_days",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    platform: text("platform").notNull(),
    modelId: text("model_id").notNull().default(""),
    model: text("model").notNull().default(""),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.day, t.platform, t.modelId] }),
    dayIdx: index("highscore_device_days_day_idx").on(t.day),
  }),
);

/**
 * Per-user server-side flags — small durable key/value state that must survive
 * reinstalls and follow the account across devices (announcement dismissals,
 * feature-adoption markers). Keyed like `user_activity_reads`: composite PK,
 * cascade on user deletion (no `ON DELETE restrict`, so `lib/accountDeletion.ts`
 * needs no edit). Keys are dot-namespaced (`games.share-extension-score`);
 * canonical key constants live in `@workshop/shared/constants` so client and
 * backend can't drift. Values are small jsonb blobs (≤2KB, enforced in
 * `lib/userFlags.ts`).
 */
export const userFlags = pgTable(
  "user_flags",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").notNull().default(sql`'{}'::jsonb`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.key] }),
  }),
);

/**
 * First-time milestones (activation funnel): one row per (user, key), the
 * moment the user first reached it. Insert-only — every writer is
 * `ON CONFLICT DO NOTHING` through `lib/milestones.ts`, so `reached_at` is the
 * first time, never the latest. Keys are `MILESTONE_KEYS` in
 * `@workshop/shared/constants`. `context` is the entry context at that moment:
 * `{ signup_source, client, platform, app_version, by_self }` (live writes) or
 * `{ signup_source, client, platform, backfilled: true }` (migration 0066).
 * Cascades with the user like `user_flags`.
 */
export const userMilestones = pgTable(
  "user_milestones",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    reachedAt: timestamp("reached_at", { withTimezone: true }).notNull().default(sql`now()`),
    context: jsonb("context").notNull().default(sql`'{}'::jsonb`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.key] }),
    keyReachedIdx: index("user_milestones_key_reached_idx").on(t.key, t.reachedAt),
  }),
);

/**
 * HighScore push-permission funnel events (`POST /v1/telemetry/push-prompt`):
 * one row per reported stage. Also logged (`client_push_prompt`) for
 * CloudWatch; the row is what the admin dashboard's funnel reads.
 */
export const pushPromptEvents = pgTable(
  "push_prompt_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    trigger: text("trigger").notNull(),
    platform: text("platform"),
    appVersion: text("app_version"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    createdIdx: index("push_prompt_events_created_idx").on(t.createdAt),
  }),
);

/**
 * Emoji reactions on a daily-game score (G2c). A reaction targets one score —
 * identified by `(game_id, score_user_id, period_key)`, the `game_scores` PK —
 * and carries the `reactor_user_id` plus their chosen `emoji`. The composite PK
 * enforces the tapback model: at most one reaction per reactor per score
 * (re-reacting replaces the emoji via upsert). The composite FK to
 * `game_scores` keeps reactions from outliving the score they decorate (and
 * cascades when the score's game or owner is deleted); a separate FK cascades
 * on reactor deletion. Reads are gated to the viewer's friend graph in the
 * route layer, not here.
 */
export const gameScoreReactions = pgTable(
  "game_score_reactions",
  {
    gameId: uuid("game_id").notNull(),
    periodKey: text("period_key").notNull(),
    scoreUserId: uuid("score_user_id").notNull(),
    reactorUserId: uuid("reactor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({
      columns: [t.gameId, t.periodKey, t.scoreUserId, t.reactorUserId],
    }),
    scoreFk: foreignKey({
      columns: [t.gameId, t.scoreUserId, t.periodKey],
      foreignColumns: [gameScores.gameId, gameScores.userId, gameScores.periodKey],
      name: "game_score_reactions_score_fk",
    }).onDelete("cascade"),
    scoreIdx: index("game_score_reactions_score_idx").on(t.gameId, t.periodKey, t.scoreUserId),
  }),
);

/** One chronological thread per score. A repost updates its parent in place. */
export const gameScoreComments = pgTable(
  "game_score_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id").notNull(),
    scoreUserId: uuid("score_user_id").notNull(),
    periodKey: text("period_key").notNull(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Only clients showing the shared audience can opt in to wider replies.
    shared: boolean("shared").notNull().default(false),
    // Former thread owner for migrated replies on a teammate's copy.
    originalOwnerId: uuid("original_owner_id").references(() => users.id, { onDelete: "cascade" }),
    requestId: text("request_id").notNull(),
    body: text("body").notNull(),
    spoiler: boolean("spoiler").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
  },
  (t) => ({
    scoreFk: foreignKey({
      columns: [t.gameId, t.scoreUserId, t.periodKey],
      foreignColumns: [gameScores.gameId, gameScores.userId, gameScores.periodKey],
      name: "game_score_comments_score_fk",
    }).onDelete("cascade"),
    thread: index("game_score_comments_thread_idx").on(
      t.gameId,
      t.periodKey,
      t.scoreUserId,
      t.createdAt,
      t.id,
    ),
    replay: uniqueIndex("game_score_comments_author_request_idx").on(t.authorId, t.requestId),
    bodyCheck: check(
      "game_score_comments_body_check",
      sql`char_length(${t.body}) between 1 and 280 and ${t.body} = btrim(${t.body})`,
    ),
  }),
);

/**
 * A poke or challenge always reaches the inbox, even without a push.
 * One row per sender, recipient, game and day prevents duplicates.
 * The sender's rows for a period share POKES_V2_DAILY_LIMIT across games.
 * Admins are unlimited. All foreign keys cascade on deletion.
 */
export const gameNudges = pgTable(
  "game_nudges",
  {
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    periodKey: text("period_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    /**
     * `poke`: the recipient had already posted that game that day ("come and
     * see the board"). `challenge`: they had not, or do not have the game ("go
     * and play it"). Decided by the server at send time (pokes v2).
     */
    kind: text("kind").notNull().default("poke"),
    /**
     * Whether a push was accepted for it. False = the recipient has no device,
     * turned poke pushes off, or Expo refused: the row is their inbox entry
     * either way. Rows from before pokes v2 were only kept when pushed.
     */
    pushed: boolean("pushed").notNull().default(true),
    // Request origin (see `requestOriginColumns`); NULL = no client headers.
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.senderId, t.periodKey, t.gameId, t.recipientId] }),
    recipientIdx: index("game_nudges_recipient_idx").on(t.recipientId, t.createdAt),
    kindCheck: check("game_nudges_kind_check", sql`${t.kind} IN ('poke', 'challenge')`),
  }),
);

/**
 * Per-user, per-day "play with me" share links — the Games-tab copy-scores
 * CTA (`/g/:token`). One row per (user, UTC day): minting is idempotent within
 * a day and rotates to a fresh token the next day. The token resolves to the
 * sharer; the `/g/:token` landing routes a viewer who's already friends (or the
 * sharer themselves) straight to the Games home, and everyone else to the
 * sharer's profile (where they can add them). Unlike a `friend_requests` share
 * link this is **not** an accept surface — opening one never forms an edge on
 * its own. Old days' tokens keep resolving so already-shared links never break.
 */
export const gameShareLinks = pgTable(
  "game_share_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dateKey: text("date_key").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    userDateUniq: uniqueIndex("game_share_links_user_date_idx").on(t.userId, t.dateKey),
  }),
);

/**
 * Challenge links (`/c/:token`, pokes v2): one per (challenger, game, day),
 * minted with or without a score for that day. The score is read live from
 * `game_scores` when the link is opened, never stored here.
 *
 * For `CHALLENGE_LINK_INSTANT_DAYS` after `created_at`, and for its first
 * `CHALLENGE_LINK_INSTANT_USES` people (rows in `challenge_link_joins` with
 * `friendship_created`), opening the link and tapping Add makes the friendship
 * at once. After either limit the link still opens, and Add sends an ordinary
 * friend request. It never stops resolving.
 */
export const challengeLinks = pgTable(
  "challenge_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    challengerId: uuid("challenger_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    periodKey: text("period_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    // Request origin (see `requestOriginColumns`); NULL = no client headers.
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
  },
  (t) => ({
    challengerGameDayUniq: uniqueIndex("challenge_links_challenger_game_day_idx").on(
      t.challengerId,
      t.gameId,
      t.periodKey,
    ),
    challengerIdx: index("challenge_links_challenger_idx").on(t.challengerId, t.createdAt),
  }),
);

/**
 * Who tapped Add on a challenge link, once per (link, user).
 * `friendship_created` says whether that tap made the friendship at once (the
 * link was inside its limits and they were not friends yet); those rows are
 * the link's uses, and the challenger's "joined through your link" inbox rows.
 */
export const challengeLinkJoins = pgTable(
  "challenge_link_joins",
  {
    linkId: uuid("link_id")
      .notNull()
      .references(() => challengeLinks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendshipCreated: boolean("friendship_created").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    // Request origin (see `requestOriginColumns`); NULL = no client headers.
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.linkId, t.userId] }),
    userIdx: index("challenge_link_joins_user_idx").on(t.userId),
  }),
);

/**
 * Symmetric friend graph (spec §3.6, G2a). One row per unordered pair,
 * stored canonically as `user_low < user_high` (enforced in
 * `lib/friends.ts`, the only writer). Lookups for either side stay indexed:
 * the PK covers `user_low`, `friendships_high_idx` covers `user_high`.
 */
export const friendships = pgTable(
  "friendships",
  {
    userLow: uuid("user_low")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userHigh: uuid("user_high")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    /**
     * Who asked for the friendship, when it came from a friend request or a
     * link (pokes v2). NULL on older rows. Lets the inbox tell the requester
     * "X accepted your friend request".
     */
    requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
    /**
     * How the friendship formed: `request` (a friend request was accepted),
     * `challenge_link`, `invite_link`, `play_link`. NULL on older rows.
     */
    source: text("source"),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userLow, t.userHigh] }),
    highIdx: index("friendships_high_idx").on(t.userHigh),
    requestedByIdx: index("friendships_requested_by_idx").on(t.requestedBy, t.createdAt),
  }),
);

/**
 * Friend invites — two row shapes share this table, discriminated by
 * `invitee_id`:
 *
 * - **Share-link invite** (`invitee_id IS NULL`, `token` set): reusable
 *   personal link (spec §3.4) — anyone who opens it can accept and form a
 *   `friendships` edge with the inviter, any number of times. One stable
 *   row per inviter; `POST /v1/friends/invite` reuses it.
 * - **Directed request** (`invitee_id` set, `token` NULL): a user-to-user
 *   friend request (mutuals / profile-page flow). Rows exist only while
 *   pending — accept forms the edge and deletes the row; deny/cancel
 *   deletes it silently (re-requesting is allowed). The partial unique
 *   index keeps one pending request per (inviter, invitee).
 *
 * Either way `friendships` is the source of truth for edges. `status` /
 * `responded_at` are legacy from the original single-use link model: kept
 * for old rows, and directed rows only ever exist as `pending`.
 */
export const friendRequests = pgTable(
  "friend_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").unique(),
    inviteeId: uuid("invitee_id").references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    inviteIssuedAt: timestamp("invite_issued_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
  },
  (t) => ({
    inviteeIdx: index("friend_requests_invitee_idx").on(t.inviteeId),
    directedPendingUniq: uniqueIndex("friend_requests_directed_pending_idx")
      .on(t.inviterId, t.inviteeId)
      .where(sql`invitee_id IS NOT NULL AND status = 'pending'`),
  }),
);

/** Invite token generations outlive resets so removing a friend cannot be bypassed with a new link. */
export const friendInviteJoins = pgTable(
  "friend_invite_joins",
  {
    token: text("token").notNull(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendshipCreated: boolean("friendship_created").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.token, t.userId] }),
    inviterUserIdx: index("friend_invite_joins_inviter_user_idx").on(t.inviterId, t.userId),
  }),
);

/**
 * One-directional user blocks (App Store Review Guideline 1.2). `blocker_id`
 * blocked `blocked_id`. Blocking removes any `friendships` edge and pending
 * `friend_requests` between the pair (routes/v1/moderation.ts), and every
 * friend-forming path (send / accept request, accept invite link) refuses
 * while a block exists in *either* direction, so the pair can never see each
 * other's scores again until the blocker unblocks.
 */
export const userBlocks = pgTable(
  "user_blocks",
  {
    blockerId: uuid("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.blockerId, t.blockedId] }),
    blockedIdx: index("user_blocks_blocked_idx").on(t.blockedId),
  }),
);

/**
 * User reports of objectionable content (Guideline 1.2). One row per report;
 * the operator is pinged in #workshop-admin as each lands and acts within 24h
 * (see docs/moderation-runbook.md). `content_kind` says what was reported:
 * `profile` (name / photo), `comment` (identified by comment_id) or `score` (a pasted result, located by
 * `game_id` + `period_key`). Rows outlive the reported content on purpose —
 * they are the audit trail for the eject decision.
 */
export const contentReports = pgTable(
  "content_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reporterId: uuid("reporter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetUserId: uuid("target_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contentKind: text("content_kind").notNull(),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "set null" }),
    periodKey: text("period_key"),
    reason: text("reason").notNull(),
    details: text("details"),
    /** Retain the reported identifier after the comment itself disappears. */
    commentId: uuid("comment_id"),
    /** Snapshot of the offending text at report time. */
    contentSnapshot: text("content_snapshot"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => ({
    targetIdx: index("content_reports_target_idx").on(t.targetUserId, t.createdAt),
  }),
);

/**
 * In-app feedback (`POST /v1/feedback`, HighScore's Feedback button). One row
 * per message; the admin dashboard's Feedback tab reads and triages it
 * (`status`, `admin_note`). `user_id` is who wrote it — the real admin when
 * sent while impersonating. `screen` / `game_id` / `period_key` say where the
 * person was; `client` / `platform` / `app_version` come from the request
 * headers (`requestOriginColumns`). Rows are deleted with the account.
 */
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    status: text("status").notNull().default("new"),
    adminNote: text("admin_note"),
    inboxState: text("inbox_state").notNull().default("open"),
    waitingSince: timestamp("waiting_since", { withTimezone: true }),
    inboxRevision: integer("inbox_revision").notNull().default(0),
    screen: text("screen"),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "set null" }),
    periodKey: text("period_key"),
    /** Storage keys of attached images (`lib/feedbackImages.ts`), in the order added. */
    imageKeys: text("image_keys").array().notNull().default(sql`'{}'::text[]`),
    client: text("client"),
    platform: text("platform"),
    appVersion: text("app_version"),
    /** The JS that was running: its commit, and its EAS update on native. Null when not reported. */
    commitSha: text("commit_sha"),
    updateId: text("update_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    inboxCheck: check("feedback_inbox_state", sql`${t.inboxState} in ('open','closed')`),
    inboxQueue: index("feedback_inbox_queue").on(t.inboxState, t.waitingSince, t.id),
    statusCreatedIdx: index("feedback_status_created_idx").on(t.status, t.createdAt),
    userCreatedIdx: index("feedback_user_created_idx").on(t.userId, t.createdAt),
    statusCheck: check(
      "feedback_status_check",
      sql`${t.status} IN ('new', 'planned', 'done', 'wont_do')`,
    ),
    bodyCheck: check(
      "feedback_content_check",
      sql`(btrim(${t.body}) <> '' OR (cardinality(${t.imageKeys}) > 0)) AND char_length(${t.body}) <= 2000`,
    ),
  }),
);

// Private, normalized topic names. A topic disappears with its last membership.
export const feedbackTopics = pgTable(
  "feedback_topics",
  {
    feedbackId: uuid("feedback_id")
      .notNull()
      .references(() => feedback.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.feedbackId, t.topic] }),
    byTopic: index("feedback_topics_by_topic").on(t.topic),
  }),
);

// Both manual links and successful builds group reports by Niteshift task.
export const feedbackTasks = pgTable(
  "feedback_tasks",
  {
    feedbackId: uuid("feedback_id")
      .notNull()
      .references(() => feedback.id, { onDelete: "cascade" }),
    taskId: text("task_id").notNull(),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.feedbackId, t.taskId] }),
    byTask: index("feedback_tasks_by_task").on(t.taskId),
  }),
);

/**
 * A "send to build": the admin picked feedback rows, wrote an instruction, and
 * the backend sent them to Niteshift (`lib/feedbackBuild.ts`). The row is
 * stored `pending` before the webhook call and kept whatever the answer, so a
 * build that may have started a task is never forgotten. The audit trail for
 * what was sent to a privileged agent, by whom, and when.
 */
export const feedbackBuilds = pgTable("feedback_builds", {
  intent: text("intent").notNull().default("fix"),
  id: uuid("id").primaryKey().defaultRandom(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** The operator's instruction, as sent. */
  comment: text("comment").notNull(),
  /** Niteshift's first task id, when its answer carried one. Kept for old rows and readers. */
  taskId: text("task_id"),
  /** The client's idempotency key for this reviewed submission. NULL from older clients. */
  requestKey: text("request_key").unique(),
  payloadDigest: text("payload_digest"),
  reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
  reconciledBy: uuid("reconciled_by").references(() => users.id, { onDelete: "set null" }),
  /** Every task id Niteshift's answer named. Empty for old rows (see `taskId`). */
  taskIds: text("task_ids").array().notNull().default(sql`'{}'::text[]`),
  /** `pending` | `accepted` | `unknown` | `rejected` (`FEEDBACK_BUILD_DISPATCH_STATUSES`). */
  dispatchStatus: text("dispatch_status").notNull().default("accepted"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
});

/** Which feedback rows a build carried. */
export const feedbackBuildItems = pgTable(
  "feedback_build_items",
  {
    buildId: uuid("build_id")
      .notNull()
      .references(() => feedbackBuilds.id, { onDelete: "cascade" }),
    feedbackId: uuid("feedback_id")
      .notNull()
      .references(() => feedback.id, { onDelete: "cascade" }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.buildId, t.feedbackId] }),
    feedbackIdx: index("feedback_build_items_feedback_idx").on(t.feedbackId),
  }),
);

/**
 * Messages between a player and the HighScore team (`lib/playerMessages.ts`).
 * A row with `feedback_id` is part of that feedback's thread (the admin's
 * reply, or the sender's answer back); `feedback_id` NULL is the player's one
 * direct conversation with the team, which only the admin can start.
 * `from_admin` says which side wrote it: the admin's rows show in the
 * player's inbox and are pushed (`pushed` = Expo took at least one message).
 * `user_id` is always the player, whoever wrote the row; `author_id` is who
 * wrote it (the real admin for a team row). Rows go with the player's account
 * or the feedback.
 */
export const playerMessages = pgTable(
  "player_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    feedbackId: uuid("feedback_id").references(() => feedback.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    fromAdmin: boolean("from_admin").notNull(),
    imageKeys: text("image_keys").array().notNull().default(sql`'{}'::text[]`),
    body: text("body").notNull(),
    pushed: boolean("pushed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  },
  (t) => ({
    userCreatedIdx: index("player_messages_user_created_idx").on(t.userId, t.createdAt),
    feedbackCreatedIdx: index("player_messages_feedback_created_idx").on(t.feedbackId, t.createdAt),
    bodyCheck: check(
      "player_messages_content_check",
      sql`(btrim(${t.body}) <> '' OR (${t.feedbackId} IS NOT NULL AND cardinality(${t.imageKeys}) > 0)) AND char_length(${t.body}) <= 2000`,
    ),
  }),
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.bucketKey, t.windowStart] }),
  }),
);

export type DbUser = typeof users.$inferSelect;
export type DbUserIdentity = typeof userIdentities.$inferSelect;
export type DbAuthSession = typeof authSessions.$inferSelect;
export type DbPushToken = typeof pushTokens.$inferSelect;
export type DbNotificationPrefs = typeof notificationPrefs.$inferSelect;
export type DbList = typeof lists.$inferSelect;
export type DbListMember = typeof listMembers.$inferSelect;
export type DbListInvite = typeof listInvites.$inferSelect;
export type DbItem = typeof items.$inferSelect;
export type DbItemTag = typeof itemTags.$inferSelect;
export type DbListSavedView = typeof listSavedViews.$inferSelect;
export type DbActivityEvent = typeof activityEvents.$inferSelect;
export type DbUserActivityRead = typeof userActivityReads.$inferSelect;
export type DbMetadataCache = typeof metadataCache.$inferSelect;
export type DbRateLimit = typeof rateLimits.$inferSelect;
export type DbListSource = typeof listSources.$inferSelect;
export type DbGame = typeof games.$inferSelect;
export type DbFriendship = typeof friendships.$inferSelect;
export type DbFriendRequest = typeof friendRequests.$inferSelect;
export type DbUserBlock = typeof userBlocks.$inferSelect;
export type DbContentReport = typeof contentReports.$inferSelect;
export type DbUserGame = typeof userGames.$inferSelect;
export type DbGameScore = typeof gameScores.$inferSelect;
export type DbGameShareLink = typeof gameShareLinks.$inferSelect;
export type DbLetterboxdWatchlistFilm = typeof letterboxdWatchlistFilms.$inferSelect;
export type DbItemAcceptance = typeof itemAcceptances.$inferSelect;

/**
 * Operator-set "update from the App Store" nudge, one row per (client,
 * platform). Read by the public `GET /v1/client/release`; written ONLY by the
 * operator through `PUT /v1/admin/client-release` (real-admin gate) from the
 * HighScore admin dashboard. **No seed, migration, script, job, or agent may
 * insert or update rows here** — no row (or nulls) means "no nudge". See
 * docs/release-nudge-runbook.md.
 */
export const clientReleases = pgTable(
  "client_releases",
  {
    client: text("client").notNull(),
    platform: text("platform").notNull(),
    latestVersion: text("latest_version"),
    minimumVersion: text("minimum_version"),
    storeUrl: text("store_url"),
    message: text("message"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.client, t.platform] }),
    clientCheck: check(
      "client_releases_client_check",
      sql`${t.client} in ('workshop', 'highscore')`,
    ),
    platformCheck: check(
      "client_releases_platform_check",
      sql`${t.platform} in ('ios', 'android', 'web')`,
    ),
  }),
);

/**
 * Album lab (admin-only experiment): Spotify albums with the genre / vibe
 * tags the lab clusters by. One row per Spotify album id, shared by every
 * user whose library holds it. `genre` … `tags_known` are NULL / empty until
 * the album has been tagged; `tags_known = false` marks tags guessed from the
 * artist rather than the release.
 */
export const spotifyAlbums = pgTable("spotify_albums", {
  spotifyAlbumId: text("spotify_album_id").primaryKey(),
  name: text("name").notNull(),
  artists: jsonb("artists").$type<string[]>().notNull(),
  releaseYear: integer("release_year").notNull(),
  albumType: text("album_type").notNull(),
  trackCount: integer("track_count").notNull(),
  label: text("label"),
  popularity: integer("popularity"),
  imageUrl: text("image_url"),
  imageSmallUrl: text("image_small_url"),
  spotifyUrl: text("spotify_url").notNull(),
  genre: text("genre"),
  subgenre: text("subgenre"),
  vibes: jsonb("vibes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  energy: integer("energy"),
  mood: integer("mood"),
  tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  tagsKnown: boolean("tags_known").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
});

/** Album lab: which albums a user has saved in Spotify, and when. */
export const spotifyLibraryAlbums = pgTable(
  "spotify_library_albums",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    spotifyAlbumId: text("spotify_album_id")
      .notNull()
      .references(() => spotifyAlbums.spotifyAlbumId, { onDelete: "cascade" }),
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.spotifyAlbumId] }),
  }),
);
