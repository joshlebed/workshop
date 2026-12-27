// v2 skeleton. Endpoint-specific request/response shapes are added in the
// phase that introduces the endpoint.
//
// `SHARED_TYPES_VERSION` lives in `./constants.ts` so the mobile bundle can
// import it at runtime via `@workshop/shared/constants` without dragging the
// type barrel through Metro. Bump it on any breaking edit to a request/
// response type below.

import type { User } from "./auth.js";
import type {
  AdminAnalyticsBucket,
  AdminAnalyticsPlatform,
  AdminAnalyticsRange,
  ClientCrashKind,
  ClientReleasePlatform,
  PushPromptStage,
  WorkshopClient,
} from "./constants.js";
import type { ItemContent, ItemKind } from "./itemKinds.js";
import type { ConfigWarning, ModuleName } from "./modules.js";
import type { SourceKind } from "./sourceKinds.js";
import type { ListColor } from "./templates.js";

export type { ItemContent, ItemKind } from "./itemKinds.js";
export type { ConfigWarning, ModuleName } from "./modules.js";
export type { SourceKind } from "./sourceKinds.js";
export type { ListColor } from "./templates.js";

export type AuthProvider = "apple" | "google";

export type MemberRole = "owner" | "member";

/**
 * Per-list share-link visibility. Controls who can do what at `/l/:slug`:
 *  - `off`  → slug 404s for non-members; existing members still access via
 *             home / direct UUID URL.
 *  - `view` → anyone with the link can read the list (no write access).
 *  - `join` → anyone with the link can join as a member.
 *
 * Defaults to `join` (backwards-compatible with the legacy invite flow).
 */
export type ShareVisibility = "off" | "view" | "join";

// Activity event types are a plain string at the API boundary so adding a new
// type is code-only — no Postgres `ALTER TYPE` ceremony. The legacy event
// types (`album_shelf_refreshed`, `album_shelf_source_changed`,
// `album_promoted`, `album_demoted`, `item_deleted`) were migrated in place
// to their post-redesign equivalents in 0014; verify with
// `SELECT DISTINCT event_type FROM activity_events;` on prod before relying
// on the trimmed union.
export type ActivityEventType =
  | "list_created"
  | "list_archived"
  | "list_duplicated"
  | "member_joined"
  | "member_left"
  | "member_removed"
  | "owner_transferred"
  | "item_added"
  | "item_updated"
  | "item_archived"
  | "item_restored"
  | "item_tagged"
  | "item_completed"
  | "item_uncompleted"
  | "item_promoted"
  | "item_demoted"
  | "invite_created"
  | "invite_revoked"
  | "module_enabled"
  | "module_disabled"
  | "source_added"
  | "source_removed"
  | "source_updated"
  | "source_synced"
  | "item_suggested"
  | "suggestion_accepted";

// `User`, `AuthImpersonation`, `Me` and `AuthResponse` are inferred from the
// runtime schemas in `./auth.ts` (`@workshop/shared/auth`), which clients use
// to check what the auth endpoints return.
export type {
  AuthImpersonation,
  AuthResponse,
  DevSignInRequest,
  Me,
  User,
} from "./auth.js";

export type ErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "RATE_LIMITED"
  | "CONFLICT"
  | "INTERNAL";

export interface ApiErrorResponse {
  error: string;
  code: ErrorCode;
  details?: unknown;
}

// --- Auth ---

export interface AppleAuthRequest {
  identityToken: string;
  nonce?: string;
  email?: string;
  fullName?: string;
  /**
   * One-time Apple authorization code. Optional — sent so the backend can
   * exchange it for a refresh token and revoke it if the user later deletes
   * their account (App Store Review Guideline 5.1.1(v)).
   */
  authorizationCode?: string;
  /** How the signing-in visitor found the app — see `SignupAcquisition`. */
  acquisition?: SignupAcquisition;
}

export interface GoogleAuthRequest {
  idToken: string;
  /** How the signing-in visitor found the app — see `SignupAcquisition`. */
  acquisition?: SignupAcquisition;
}

/**
 * What a client knows, at sign-in, about how this visitor found the app. Sent
 * on every Apple/Google sign-in (always an object, possibly empty — an absent
 * field means a client that predates attribution); the backend only records it
 * when the sign-in created a brand-new account. Every field is optional and
 * best-effort: a malformed value is dropped server-side, never a failed sign-in.
 */
export interface SignupAcquisition {
  /** Pending `/friends/accept/:token` invite the visitor opened before signing in. */
  friendInviteToken?: string;
  /** Pending `/g/:token` play link the visitor opened before signing in. */
  gameShareToken?: string;
  /** Pending `/c/:token` challenge link the visitor opened before signing in (pokes v2). */
  challengeLinkToken?: string;
  /** Pending legacy list invite (`/invite/:token`, Workshop only). */
  listInviteToken?: string;
  /** Web only: `document.referrer` of the first page load, when cross-site. */
  referrer?: string;
  /** Web only: pathname of the first page load (no query string). */
  landingPath?: string;
  /** Web only: `utm_*` params of the first page load. */
  utm?: { source?: string; medium?: string; campaign?: string };
}

export interface ImpersonateRequest {
  /** Target user's email address or UUID. */
  target: string;
}

export interface ImpersonationTargetUser {
  id: string;
  email: string;
  displayName: string | null;
}

export interface ImpersonationTargetsResponse {
  users: ImpersonationTargetUser[];
}

/** Admin analytics (`GET /v1/admin/analytics`). Admin-only; one dashboard per client app. */

/**
 * One bar on a chart. `day` is a UTC `YYYY-MM-DD`: the day itself for daily
 * series, or the first day of the bucket for weekly ones.
 */
export interface AdminAnalyticsPoint {
  day: string;
  value: number;
}

/** One segment of a stacked bar, aligned 1:1 with the parent series' points. */
export interface AdminAnalyticsSegment {
  key: AdminAnalyticsPlatform;
  label: string;
  points: AdminAnalyticsPoint[];
}

export interface AdminAnalyticsSeries {
  key: string;
  label: string;
  /** One sentence on how the number is derived — shown under the chart. */
  description: string;
  /** The total per bucket (for a stacked series, the whole bar). */
  points: AdminAnalyticsPoint[];
  /**
   * Per-platform split of each bar, when the series has one. For counts the
   * segments sum to `points`; for distinct-user series a multi-platform user
   * counts in every segment they used, so segments can exceed the total.
   */
  stack?: AdminAnalyticsSegment[];
  /**
   * How to draw the stack: `sum` (segments add up to the bar) or `overlap`
   * (each segment is its own bar from the baseline, drawn tallest-first, for
   * distinct-user series where segments can exceed the total).
   */
  stackMode?: "sum" | "overlap";
}

/** One band of the version-adoption stacked area chart, aligned 1:1 with the buckets. */
export interface AdminAnalyticsVersionSegment {
  /** Stable per (platform, version), e.g. `ios:1.3.0`. */
  key: string;
  label: string;
  platform: AdminAnalyticsPlatform;
  points: AdminAnalyticsPoint[];
}

/** Users per platform and app version over time, in stack order (bottom first). */
export interface AdminAnalyticsVersionAdoption {
  label: string;
  description: string;
  segments: AdminAnalyticsVersionSegment[];
}

/** Distinct accounts seen on one hardware model during the range. */
export interface AdminAnalyticsHardwareModel {
  label: string;
  /** Accounts that used this model at all; one account can count on several. */
  accounts: number;
  /** Accounts whose most recent model is this one; sums to `reported`. */
  latestAccounts: number;
}

/** Hardware behind signed-in HighScore requests, from the request log. Counts only. */
export interface AdminAnalyticsHardware {
  label: string;
  description: string;
  /** First UTC day counted: the range's start, or when collection began if later. */
  since: string;
  /** ISO time of the newest request counted. */
  through: string;
  /** Distinct accounts in the range: `reported` plus every `unreported` row. */
  accounts: number;
  /** Accounts that reported at least one model. */
  reported: number;
  /** Accounts counted on more than one model. */
  multiModel: number;
  /** Every model reported, most accounts first. */
  models: AdminAnalyticsHardwareModel[];
  /** Accounts with no model in the range, each in exactly one group. */
  unreported: { platform: AdminAnalyticsPlatform; accounts: number }[];
}

/** A ranked list (top routes, …) rendered as horizontal bars. */
export interface AdminAnalyticsBreakdownRow {
  label: string;
  value: number;
  /** Platform the row belongs to, for its bar color; absent = neutral. */
  platform?: AdminAnalyticsPlatform;
}

export interface AdminAnalyticsBreakdown {
  key: string;
  label: string;
  description: string;
  rows: AdminAnalyticsBreakdownRow[];
}

export interface AdminAnalyticsStat {
  key: string;
  label: string;
  value: number;
}

/**
 * `GET /v1/client/release?client=…&platform=…` — the operator-set App Store
 * update nudge for one (client, platform). Every field null = no nudge (also
 * what an unset row returns). `installed < minimumVersion` blocks the app;
 * `installed < latestVersion` shows a dismissible banner.
 */
export interface ClientReleaseResponse {
  latestVersion: string | null;
  minimumVersion: string | null;
  storeUrl: string | null;
  message: string | null;
}

/**
 * One HighScore crash report (`POST /v1/client/crash-report`, body
 * `{ reports: ClientCrashReport[] }`). Public and log-only: written by the app
 * on the launch that crashed (and again on the next launch if that send never
 * left). No user id, no token: the crash may come before sign-in.
 */
export interface ClientCrashReport {
  kind: ClientCrashKind;
  /** ISO time on the device when it happened. */
  occurredAt: string;
  name?: string | null;
  message?: string | null;
  stack?: string | null;
  componentStack?: string | null;
  /** `Platform.Version` (iOS: "17.5.1"). */
  osVersion?: string | null;
  runtimeVersion?: string | null;
  updateId?: string | null;
  /** True when the JS that crashed was the binary's own bundle, not an OTA. */
  isEmbeddedLaunch?: boolean | null;
  /** `incomplete_launch` only: how many launches in a row never drew a screen. */
  consecutive?: number | null;
}

/** `PUT /v1/admin/client-release` body — operator-only (admin dashboard). */
export interface UpdateClientReleaseRequest {
  client: WorkshopClient;
  platform: ClientReleasePlatform;
  latestVersion: string | null;
  minimumVersion: string | null;
  storeUrl: string | null;
  message: string | null;
}

/** Admin read/write shape: the public values plus who last changed them. */
export interface AdminClientReleaseResponse extends ClientReleaseResponse {
  client: WorkshopClient;
  platform: ClientReleasePlatform;
  updatedAt: string | null;
  updatedBy: { id: string; displayName: string | null } | null;
}

/** Users in a cohort who reached a milestone, out of those old enough to have had the chance. */
export interface AdminActivationCell {
  reached: number;
  /** Members whose window has fully elapsed (24h for day-1 cells, 7 days for `backAfterDay7`). */
  eligible: number;
}

/** One row of the "2-3-1" activation table: a signup week, or a signup source. */
export interface AdminActivationRow {
  /** `YYYY-MM-DD` (Monday of the UTC week) for week rows; the source key for source rows. */
  key: string;
  label: string;
  signups: number;
  firstScore: AdminActivationCell;
  twoFriends: AdminActivationCell;
  threeGames: AdminActivationCell;
  /** First score + 2 friends + 3 games, all within 24h of signup ("2-3-1"). */
  all: AdminActivationCell;
  /** Took a HighScore action on a UTC day at least 7 days after the signup day. */
  backAfterDay7: AdminActivationCell;
}

export interface AdminActivationCohorts {
  label: string;
  description: string;
  /** Newest week first. */
  weeks: AdminActivationRow[];
  /** The same weeks pooled, split by `users.signup_source`. */
  bySource: AdminActivationRow[];
}

/** Push-permission funnel counts for one trigger over the selected range. */
export interface AdminPushFunnelRow {
  trigger: string;
  label: string;
  /** Distinct users per stage (`PUSH_PROMPT_STAGES`); missing stage = 0. */
  stages: Partial<Record<PushPromptStage, number>>;
}

export interface AdminPushFunnel {
  label: string;
  description: string;
  rows: AdminPushFunnelRow[];
}

export interface AdminAnalyticsResponse {
  client: WorkshopClient;
  rangeDays: AdminAnalyticsRange;
  /** Granularity of every series' points: daily, or weekly for long windows. */
  bucket: AdminAnalyticsBucket;
  /** ISO timestamp the numbers were computed at. */
  generatedAt: string;
  stats: AdminAnalyticsStat[];
  series: AdminAnalyticsSeries[];
  breakdowns: AdminAnalyticsBreakdown[];
  /** Optional: web persists the query cache, so an older cached response lacks it. */
  versionAdoption?: AdminAnalyticsVersionAdoption;
  /** ISO hour the request rollups are complete through; null = no rollups yet. */
  requestsThrough: string | null;
  /** HighScore only. Optional for the same persisted-cache reason as `versionAdoption`. */
  activation?: AdminActivationCohorts;
  /** HighScore only; optional like `activation`. */
  pushFunnel?: AdminPushFunnel;
  /** HighScore only; optional like `activation`. Null = nothing collected in the range yet. */
  hardware?: AdminAnalyticsHardware | null;
}

/**
 * One user in the admin friend-graph (`GET /v1/admin/graph`). Counts are
 * HighScore-wide (not viewer-relative): this is an operator surface, so the
 * email is included and scores are never hidden.
 */
export interface AdminGraphNode {
  id: string;
  displayName: string | null;
  email: string | null;
  /** `left(md5(avatar_url), 8)`, null without a picture. */
  avatarVersion: string | null;
  isAdmin: boolean;
  createdAt: string;
  friendCount: number;
  /** Directed friend requests still pending, sent by / to this user. */
  pendingOut: number;
  pendingIn: number;
  /** `game_scores` rows, distinct games scored, and the first/last post. */
  scoreCount: number;
  gamesScored: number;
  firstScoreAt: string | null;
  lastScoreAt: string | null;
  /** Games on the user's home screen (`user_games`). */
  gamesOnHome: number;
  /** HighScore `user_activity_days`: last active UTC day, days active in the last 30. */
  lastActiveDay: string | null;
  activeDays30: number;
  activeDaysTotal: number;
  /** Distinct `X-Workshop-Platform` values seen for this user in HighScore. */
  platforms: string[];
  /** Has posted at least one score through the iOS share sheet. */
  usedShareExtension: boolean;
  /**
   * `users.signup_source` — how the account found the app (`SignupSource`),
   * recorded at signup. Null = signed up before attribution existed, or on a
   * client that sent nothing. Optional: absent from servers predating it.
   */
  signupSource?: string | null;
  /** Whose link brought them in (`users.referred_by_user_id`), when recorded. */
  referredByUserId?: string | null;
}

/** One `friendships` row — `source < target` canonically, with when it formed. */
export interface AdminGraphEdge {
  source: string;
  target: string;
  createdAt: string;
}

export interface AdminGraphResponse {
  /** ISO timestamp the graph was computed at. */
  generatedAt: string;
  nodes: AdminGraphNode[];
  edges: AdminGraphEdge[];
}

/**
 * One user the operator push panel can reach (`GET /v1/admin/push/recipients`):
 * anyone with at least one `push_tokens` row. Operator surface, so the email is
 * included (same as `AdminGraphNode`).
 */
export interface AdminPushRecipient {
  id: string;
  displayName: string | null;
  email: string | null;
  /** Distinct `push_tokens.platform` values, sorted. */
  platforms: string[];
  tokenCount: number;
  /** Latest `push_tokens.last_seen_at` across the user's devices (ISO). */
  lastSeenAt: string;
  /** `notification_prefs.play_reminder_enabled` (false with no row). */
  playReminderEnabled: boolean;
}

export interface AdminPushRecipientsResponse {
  /** At most 500, newest `lastSeenAt` first. */
  recipients: AdminPushRecipient[];
  /** Users with a push token matching the filter, before the 500 cap. */
  total: number;
}

/**
 * `POST /v1/admin/push/send` — operator only, by hand, from the admin
 * dashboard's Push tab. Agents and automation must never call it
 * (docs/push-runbook.md).
 */
export interface AdminPushSendRequest {
  userIds: string[];
  title: string;
  body: string;
  /** Deep link opened on tap; must start with `highscore://`. Default `highscore:///`. */
  url?: string;
  /** Explicit-intent guard: the literal string `SEND`. */
  confirm: "SEND";
}

/**
 * Per selected user: `sent` = every device accepted, `partial` = some,
 * `failed` = none, `no_tokens` = the user has no push token any more.
 */
export type AdminPushUserStatus = "sent" | "partial" | "failed" | "no_tokens";

export interface AdminPushUserResult {
  userId: string;
  displayName: string | null;
  status: AdminPushUserStatus;
  tokens: number;
  sent: number;
  failed: number;
  pruned: number;
  /** Distinct Expo ticket errors / `request_failed` for this user's devices. */
  errors: string[];
}

export interface AdminPushSendResponse {
  /** Selected users that had at least one push token. */
  recipients: number;
  /** Messages attempted (one per token). */
  tokens: number;
  sent: number;
  failed: number;
  pruned: number;
  perUser: AdminPushUserResult[];
}

/**
 * Partial profile update. Both fields are optional and updated independently —
 * send only what changed. `avatarUrl: null` clears the profile picture; omitting
 * a field leaves it untouched.
 */
export interface UpdateMeRequest {
  displayName?: string;
  avatarUrl?: string | null;
}

/**
 * Outcome of the provider-side token revocation attempted after an account is
 * deleted. `nothing_to_revoke` means we hold no revocable credential for that
 * identity (always the case for Google — we never request offline access);
 * `unavailable` means the server's provider credentials aren't configured;
 * `failed` means the call was made and errored. The account is deleted either
 * way — see apps/backend/src/lib/providerRevocation.ts.
 */
export type ProviderRevocationStatus = "revoked" | "nothing_to_revoke" | "unavailable" | "failed";

export interface ProviderRevocationResult {
  provider: AuthProvider;
  status: ProviderRevocationStatus;
}

/** Response to `DELETE /v1/users/me`. */
export interface DeleteAccountResponse {
  ok: true;
  deletedUserId: string;
  providerRevocations: ProviderRevocationResult[];
}

// --- Push notifications ---

export type PushPlatform = "ios" | "android";

/** `POST /v1/me/push-token` — register or refresh one native installation. */
export interface RegisterPushTokenRequest {
  expoPushToken: string;
  platform: PushPlatform;
  timezone: string;
}

/** `DELETE /v1/me/push-token` — unregister only the current user's token. */
export interface DeletePushTokenRequest {
  expoPushToken: string;
}

export interface PushTokenMutationResponse {
  ok: true;
}

export interface NotificationPrefs {
  playReminderEnabled: boolean;
  playReminderHour: number | null;
  /**
   * Pushes for pokes and challenges (pokes v2). Off stops the push only; they
   * still arrive in the inbox. Absent from older servers (on).
   */
  pokesEnabled?: boolean;
}

/** `GET /v1/me/notification-prefs` — stored values plus the history-derived default. */
export interface NotificationPrefsResponse extends NotificationPrefs {
  suggestedHour: number;
}

/**
 * `PUT /v1/me/notification-prefs`. The two reminder fields travel together
 * (both or neither); `pokesEnabled` is optional on its own. Absent = unchanged.
 */
export type UpdateNotificationPrefsRequest =
  | (Pick<NotificationPrefs, "playReminderEnabled" | "playReminderHour"> & {
      pokesEnabled?: boolean;
    })
  | { pokesEnabled: boolean };

export type UpdateNotificationPrefsResponse = NotificationPrefs;

/**
 * `GET /v1/me/pokes-notice`: whether this account is in the audience for the
 * "pokes no longer need notifications" notice and has not dismissed it. The
 * app shows it only when the device's own permission check also agrees.
 */
export interface PokesNoticeResponse {
  show: boolean;
}

// --- Lists ---

export interface List {
  id: string;
  name: string;
  emoji: string;
  color: ListColor;
  description: string | null;
  /** An `https` image URL, like `User.avatarUrl`. Uploads send a `data:` URL. */
  coverPhotoUrl: string | null;
  ownerId: string;
  /**
   * Constrains the kind of items the list accepts. `null` = unconstrained
   * (the Blank List escape hatch); any item kind is allowed.
   */
  itemKind: ItemKind | null;
  modules: ModuleName[];
  /**
   * 8-char base62 slug used in the share URL (`/l/:shareSlug`). Owner can
   * rotate it via `POST /v1/lists/:id/share/reset`; the old slug 404s
   * immediately.
   */
  shareSlug: string;
  /** Who can do what at `/l/:shareSlug`. See `ShareVisibility`. */
  shareVisibility: ShareVisibility;
  createdAt: string;
  updatedAt: string;
}

export interface ListSource {
  id: string;
  listId: string;
  kind: SourceKind;
  config: Record<string, unknown>;
  lastSyncedAt: string | null;
  lastSyncedBy: string | null;
  createdAt: string;
}

export interface ListSummary extends List {
  role: MemberRole;
  itemCount: number;
  memberCount: number;
  unreadCount: number;
  pinnedAt: string | null;
  archivedAt: string | null;
  mutedAt: string | null;
  /**
   * Live items not yet completed. Optional: added in UX pass 3.1, and the web
   * client persists the lists cache, so an older cached response lacks it.
   */
  openItemCount?: number;
  /**
   * Up to three members other than the viewer, earliest joined first: the
   * home row's avatar stack. Optional for the same reason as `openItemCount`.
   */
  memberPreview?: ListMemberPreview[];
}

export interface ListMemberPreview {
  userId: string;
  displayName: string | null;
}

export interface ListMemberSummary {
  userId: string;
  displayName: string | null;
  role: MemberRole;
  joinedAt: string;
}

export interface CreateListRequest {
  name: string;
  emoji: string;
  color: ListColor;
  description?: string;
  coverPhotoUrl?: string;
  itemKind: ItemKind | null;
  modules: ModuleName[];
  /**
   * Optional sources to attach at create time. Each source's config is
   * validated against its kind manifest; on commit, the source is created
   * and an initial sync runs synchronously.
   */
  sources?: Array<{ kind: SourceKind; config: Record<string, unknown> }>;
}

export interface UpdateListRequest {
  name?: string;
  emoji?: string;
  color?: ListColor;
  description?: string | null;
  coverPhotoUrl?: string | null;
  itemKind?: ItemKind | null;
  modules?: ModuleName[];
  /**
   * Required when removing a module that has associated data — echo back the
   * warning codes returned by `POST /v1/lists/:id/config-preview`. Without
   * it the server returns 409 with the warning list.
   */
  acknowledgedWarnings?: string[];
}

export interface ListListResponse {
  lists: ListSummary[];
}

export interface BulkCreateItemsRequest {
  items: Array<{
    title: string;
    url?: string;
    note?: string;
    kind?: ItemKind;
    content?: ItemContent;
  }>;
}

export interface BulkCreateItemsResponse {
  created: number;
  items: Item[];
}

export interface ListResponse {
  list: List;
}

export interface ListDetailResponse {
  list: List;
  members: ListMemberSummary[];
  sources: ListSource[];
}

/**
 * Safe metadata subset exposed at `GET /v1/lists/:id/preview` for users who
 * land on a list share URL without being a member yet. Mirrors the invite
 * preview shape (name/emoji/color/owner/counts) and deliberately omits any
 * member identities or item content — those are member-only. `viewer.isMember`
 * lets the client pick which landing-page CTA to render.
 */
export interface ListPreview {
  id: string;
  name: string;
  emoji: string;
  color: ListColor;
  description: string | null;
  ownerName: string | null;
  itemCount: number;
  memberCount: number;
  /** Per-kind label hint for OG / public landing (e.g. "Movie list"). Mirrors `lists.item_kind`. */
  itemKind: ItemKind | null;
  /** Module-name list — drives the secondary label ("Leaderboard" / "Checklist"). */
  modules: ModuleName[];
  /** Echoes the list's current share visibility. */
  shareVisibility: ShareVisibility;
  /** Stable share slug for the list. Owners see it in settings; clients can use it to canonicalize URLs. */
  shareSlug: string;
}

export interface ListPreviewResponse {
  preview: ListPreview;
  viewer: {
    authenticated: boolean;
    isMember: boolean;
  };
}

// --- Items ---

/** One member's acceptance of a suggested film (Letterboxd-match lists). */
export interface ItemAcceptance {
  userId: string;
  acceptedAt: string;
}

/**
 * Per-item Letterboxd-match state, present only when the parent list has the
 * `letterboxd` module enabled. Computed at read time against members' cached
 * watchlists — never stored on the item row — so overlap badges always
 * reflect the latest sync.
 */
export interface ItemLetterboxd {
  /** Member userIds whose Letterboxd watchlist currently contains this film. */
  watchlistOf: string[];
  /** True while the item is a pending suggestion (not yet accepted). */
  pending: boolean;
  /** Members who accepted the suggestion (includes the suggester). */
  acceptances: ItemAcceptance[];
}

export interface Item {
  id: string;
  listId: string;
  kind: ItemKind;
  title: string;
  url: string | null;
  note: string | null;
  content: ItemContent;
  position: number | null;
  /** Letterboxd-match state — only set when the list's `letterboxd` module is on. */
  letterboxd?: ItemLetterboxd;
  /**
   * Manual, kind-agnostic labels (spec §2.1) — normalized lowercase,
   * ≤40 chars, sorted alphabetically. Replaced as a set via
   * `PUT /v1/items/:id/tags`.
   */
  tags: string[];
  addedBy: string;
  /**
   * `completed*` fields are gated by the `todo` module on the parent list —
   * the backend omits them from list/item reads when `todo` is off. They're
   * preserved in the DB so re-enabling the module restores the prior state.
   */
  completed: boolean;
  completedAt: string | null;
  completedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateItemRequest {
  kind: ItemKind;
  title: string;
  url?: string;
  note?: string;
  content?: ItemContent;
  /**
   * Optional tags applied at create time (same normalization as
   * `PUT /v1/items/:id/tags`: trimmed, lowercased, deduped, max 20).
   */
  tags?: string[];
}

export interface UpdateItemRequest {
  kind?: ItemKind;
  title?: string;
  url?: string | null;
  note?: string | null;
  content?: ItemContent;
}

/**
 * `POST /v1/items/:id/move` — places a row in its list's one order (see
 * docs/list-types.md → "Order"). `beforeItemId` is the open row displayed
 * directly above the drop, `afterItemId` the one directly below; either may
 * be omitted, and neither puts the row at the top. Moving a row out of the
 * sync inbox places it in the list. This client sends `section: "list"`, and
 * `section: "inbox"` only to undo an "Add to list" (a row back to the inbox;
 * nothing happens on a list without a source).
 *
 * Legacy (previous bundles, still accepted): `section: "ranked" | "unranked"`
 * and `ordered: true` mean the same as `"list"`. A body with no `section`, no
 * neighbours and no `ordered` was "remove from ranking": on a list with a
 * source it returns the row to the inbox, elsewhere it changes nothing.
 */
export interface MoveItemRequest {
  beforeItemId?: string | null;
  afterItemId?: string | null;
  /** Legacy: previous bundles' "append to the Ranked block". */
  ordered?: boolean;
  section?: MoveSection;
}

/** Where a row goes: `list` (or the legacy aliases `ranked` / `unranked`), or back to the `inbox`. */
export type MoveSection = "list" | "inbox" | "ranked" | "unranked";

/**
 * `PUT /v1/items/:id/tags` — replaces the item's tag set wholesale. The
 * server normalizes each tag (trim, lowercase, collapse internal
 * whitespace) and dedupes; tags must be 1–40 chars after normalization.
 */
export interface UpdateItemTagsRequest {
  tags: string[];
}

/** One in-use tag on a list + how many non-archived items carry it. */
export interface TagCount {
  tag: string;
  count: number;
}

/** `GET /v1/lists/:id/tags` — powers the filter-chip bar + editor suggestions. */
export interface ListTagsResponse {
  tags: TagCount[];
}

// --- Saved views (spec §2.3) ---

/**
 * A saved view's stored filter. `tags` are normalized lowercase tag names
 * (OR semantics, same as the live chip bar); `sort` is reserved for a future
 * sort control and round-tripped untouched today.
 */
export interface SavedViewConfig {
  tags: string[];
  sort?: string;
}

/**
 * A named, stored tag filter on a list (spec §2.3) — a one-tap preset like
 * "Burgers" inside "Date Ideas". Shared by every list member: any member
 * creates one; the creator or the list owner edits/removes it. `createdBy` is
 * null once the author has left the list (the shared view survives).
 */
export interface SavedView {
  id: string;
  listId: string;
  name: string;
  config: SavedViewConfig;
  createdBy: string | null;
  position: number | null;
  createdAt: string;
}

/** `GET /v1/lists/:id/views` — every saved view on the list, in display order. */
export interface SavedViewsResponse {
  views: SavedView[];
}

/** Single-view envelope returned by create/update. */
export interface SavedViewResponse {
  view: SavedView;
}

/** `POST /v1/lists/:id/views` — any member; the server assigns `position`. */
export interface CreateSavedViewRequest {
  name: string;
  config: SavedViewConfig;
}

/** `PATCH /v1/lists/:id/views/:viewId` — creator or list owner; partial. */
export interface UpdateSavedViewRequest {
  name?: string;
  config?: SavedViewConfig;
}

export interface ListItemsResponse {
  /**
   * The list: every placed open row in its one order, top first. Always sent
   * by the one-order backend; optional in this type only because other
   * readers (HighScore's flatten, fixtures, a web cache from the previous
   * bundle) know just the legacy fields. Workshop reads `ListRowsResponse`.
   */
  open?: Item[];
  /**
   * The sync inbox ("New from Spotify"): rows a source brought in that no
   * person has placed yet, newest first. Empty on lists without a source.
   */
  inbox?: Item[];
  completed: Item[];
  /**
   * Pending suggestions on Letterboxd-match lists (`letterboxd` module).
   * Empty on every other list — an accepted suggestion lands at the top of
   * the list.
   */
  suggested: Item[];
  /** Legacy, for previous bundles: always empty (there is no Ranked block). */
  ordered: Item[];
  /** Legacy, for previous bundles: `open` then `inbox`, one plain list. */
  unordered: Item[];
}

/** `ListItemsResponse` as the one-order backend sends it. */
export type ListRowsResponse = ListItemsResponse & { open: Item[]; inbox: Item[] };

export interface ItemResponse {
  item: Item;
}

// --- List sources ---

export interface ListSourcesResponse {
  sources: ListSource[];
}

export interface CreateListSourceRequest {
  kind: SourceKind;
  config: Record<string, unknown>;
}

export interface ListSourceResponse {
  source: ListSource;
  addedCount?: number;
}

export interface SyncSourceResponse extends ListItemsResponse {
  source: ListSource;
  addedCount: number;
}

export interface SourcePreviewRequest {
  kind: SourceKind;
  config: Record<string, unknown>;
}

export interface SpotifyPlaylistPreview {
  kind: "spotify_playlist";
  playlistId: string;
  name: string;
  ownerName: string | null;
  trackCount: number;
}

export interface LetterboxdListPreview {
  kind: "letterboxd_list";
  username: string;
  slug: string;
  filmCount: number;
}

export interface LetterboxdMatchPreview {
  kind: "letterboxd_match";
}

export type SourcePreview = SpotifyPlaylistPreview | LetterboxdListPreview | LetterboxdMatchPreview;

export interface SourcePreviewResponse {
  preview: SourcePreview;
}

// --- Letterboxd match (letterboxd module) ---

/**
 * `PUT /v1/users/me/letterboxd` — connect (or change) the account-level
 * Letterboxd username. Accepts a bare username or a profile/watchlist URL;
 * the server normalizes, validates the watchlist is publicly reachable, and
 * runs an initial watchlist sync inline.
 */
export interface ConnectLetterboxdRequest {
  username: string;
}

export interface ConnectLetterboxdResponse {
  user: User;
  /** Films found on the public watchlist during the initial sync. */
  filmCount: number;
}

/** One list member's Letterboxd connection state. */
export interface LetterboxdMemberStatus {
  userId: string;
  displayName: string | null;
  /** `null` = this member hasn't connected a Letterboxd account yet. */
  letterboxdUsername: string | null;
  /** Cached watchlist size from the member's last sync (0 if never synced). */
  filmCount: number;
  /** When the member's watchlist cache was last refreshed. */
  syncedAt: string | null;
}

/** `GET /v1/lists/:id/letterboxd` — connection + sync status for the match list. */
export interface LetterboxdStatusResponse {
  members: LetterboxdMemberStatus[];
  /** The `letterboxd_match` source row to pass to the sync endpoint; null if missing. */
  sourceId: string | null;
  lastSyncedAt: string | null;
}

/**
 * `POST /v1/lists/:id/letterboxd/suggest` — bring a film from Letterboxd as
 * a suggestion. Must be a film URL (`letterboxd.com/film/<slug>/`).
 */
export interface SuggestFilmRequest {
  letterboxdUrl: string;
}

// --- Config preview / module changes ---

export interface ConfigPreviewRequest {
  modules?: ModuleName[];
  itemKind?: ItemKind | null;
}

export interface ConfigPreviewResponse {
  warnings: ConfigWarning[];
}

// --- Duplicate ---

export interface DuplicateListRequest {
  name?: string;
  emoji?: string;
  color?: ListColor;
  description?: string;
  modules?: ModuleName[];
  itemKind?: ItemKind | null;
  preserveCompletion?: boolean;
  copySources?: boolean;
}

// --- Members + sharing ---

export interface AcceptInviteResponse {
  list: List;
  member: ListMemberSummary;
}

export interface MemberRemoveResponse {
  ok: true;
}

/**
 * `PATCH /v1/lists/:id/share` — owner sets the link visibility. Slug isn't
 * editable here; rotate it via `POST /v1/lists/:id/share/reset`.
 */
export interface UpdateShareRequest {
  visibility: ShareVisibility;
}

/** Response payload for both share-update and share-reset endpoints. */
export interface ShareSettingsResponse {
  shareSlug: string;
  shareVisibility: ShareVisibility;
}

/** `POST /v1/lists/:id/members/:userId/promote` — atomically transfers ownership. */
export interface TransferOwnershipResponse {
  members: ListMemberSummary[];
}

// --- Search + enrichment ---

export type MediaSearchType = "movie" | "tv";

export interface MediaResult {
  id: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
  runtimeMinutes?: number;
  overview: string | null;
}

export interface BookResult {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  coverUrl: string | null;
  pageCount?: number;
  description?: string;
}

export interface MediaSearchResponse {
  results: MediaResult[];
}

export interface BookSearchResponse {
  results: BookResult[];
}

// --- Link preview ---

export interface LinkPreview {
  url: string;
  finalUrl: string;
  title: string | null;
  description: string | null;
  /** Upstream image URL — verified reachable + content-type=image when present. */
  image: string | null;
  /**
   * CDN-proxied + resized variant of `image`. Clients prefer this for
   * rendering (smaller, always reachable, survives the upstream hotlink
   * blocking or going dark). `null` when there is no `image` to proxy.
   */
  imageProxy: string | null;
  favicon: string | null;
  siteName: string | null;
  /** Where the preview came from: oembed | site-handler | html. */
  source: "oembed" | "site" | "html";
  fetchedAt: string;
}

export interface LinkPreviewResponse {
  preview: LinkPreview;
}

// --- Activity feed ---

export interface ActivityEvent {
  id: string;
  listId: string;
  actorId: string;
  actorDisplayName: string | null;
  type: ActivityEventType;
  itemId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface ActivityFeedResponse {
  events: ActivityEvent[];
  nextCursor: string | null;
}

export interface MarkActivityReadRequest {
  listIds?: string[];
}

export interface MarkActivityReadResponse {
  ok: true;
}

// Daily-game score types live in `./games` (`GameStandingsEntry`,
// `GameLeaderboardResponse`, etc.) now that the Games tab is the canonical
// surface. The legacy Lists-side leaderboard score shapes (`ItemScore`,
// `LeaderboardEntry`, `ListScoresResponse`, …) were removed with the
// `/v1/items/:id/scores` + `/v1/lists/:id/scores` bridge.

/**
 * One album in the admin-only album lab (`GET /v1/admin/album-library`): a
 * Spotify album the user saved, plus the tags the lab groups and maps by.
 * `genre`, `subgenre`, `energy` and `mood` are null until the album is tagged.
 */
export interface AlbumLibraryAlbum {
  id: string;
  name: string;
  artists: string[];
  year: number;
  /** ISO timestamp of when the user saved it in Spotify. */
  savedAt: string;
  albumType: string;
  trackCount: number;
  label: string | null;
  popularity: number | null;
  imageUrl: string | null;
  imageSmallUrl: string | null;
  spotifyUrl: string;
  genre: string | null;
  subgenre: string | null;
  vibes: string[];
  /** 0 (still) to 100 (intense). */
  energy: number | null;
  /** 0 (dark) to 100 (bright). */
  mood: number | null;
  /** Community genre tags from MusicBrainz. */
  tags: string[];
  /** False when the tags were guessed from the artist, not this release. */
  tagsKnown: boolean;
}

export interface AlbumLibraryResponse {
  albums: AlbumLibraryAlbum[];
}

/** `POST /v1/admin/album-library/lists`: album ids in list order, first on top. */
export interface CreateAlbumListRequest {
  name: string;
  albumIds: string[];
}

export interface CreateAlbumListResponse {
  listId: string;
  /** How many of the ids were in the library and became rows. */
  added: number;
}

/**
 * How a play's duration was estimated (`GET /v1/admin/play-time`):
 * `gap` = time since the previous score in the same session, `timer` = the
 * game's own time score (a first-of-session time game), `typical` = the
 * game's median in-session gap across all players, `backfill` = an old day's
 * share pasted late (shown, never counted).
 */
export type AdminPlayEstimateSource = "gap" | "timer" | "typical" | "backfill";

export interface AdminPlayTimeDay {
  /** Local date (the user's timezone), `YYYY-MM-DD`. */
  day: string;
  seconds: number;
  scores: number;
  sessions: number;
}

/** One player in the play-time leaderboard, over the window. */
export interface AdminPlayTimeUser {
  id: string;
  displayName: string | null;
  email: string | null;
  /** IANA zone from the newest push token; `timezoneAssumed` when there is none. */
  timezone: string;
  timezoneAssumed: boolean;
  activeDays: number;
  scores: number;
  totalSeconds: number;
  /** `totalSeconds / activeDays`. */
  avgSecondsPerActiveDay: number;
  /** Every active day, oldest first. */
  days: AdminPlayTimeDay[];
}

export interface AdminPlayTimeResponse {
  generatedAt: string;
  rangeDays: number;
  /** Two posts further apart than this start a new session. */
  sessionGapMinutes: number;
  /** Fallback first-of-session estimate when a game has too few samples. */
  defaultTypicalSeconds: number;
  /** Sorted by `totalSeconds`, most first. */
  users: AdminPlayTimeUser[];
}

export interface AdminPlayEvent {
  /** ISO timestamp the score was first posted (`game_scores.created_at`). */
  at: string;
  /** Minutes since local midnight, 0–1439.99. */
  localMinute: number;
  gameId: string;
  gameTitle: string;
  periodKey: string;
  summary: string | null;
  entrySource: string | null;
  /** Index into `sessions`; -1 for a backfill. */
  session: number;
  /** Estimated play before this post, seconds (0 for a backfill). */
  estimatedSeconds: number;
  source: AdminPlayEstimateSource;
}

export interface AdminPlaySession {
  /** Estimated start (first post minus its estimate) and last post, ISO. */
  start: string;
  end: string;
  startMinute: number;
  endMinute: number;
  seconds: number;
  scores: number;
}

export interface AdminPlayTimeDayResponse {
  userId: string;
  displayName: string | null;
  timezone: string;
  timezoneAssumed: boolean;
  day: string;
  seconds: number;
  events: AdminPlayEvent[];
  sessions: AdminPlaySession[];
}
