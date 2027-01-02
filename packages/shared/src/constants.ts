// Pure-runtime constants exported from `@workshop/shared`. Kept in a
// separate module from `types.ts` so the mobile bundler can import them at
// runtime via the `./constants` subpath without pulling in the type-only
// barrel (whose `./types.js` re-export trips Metro — see CLAUDE.md).

// Version stamp the client uses to bust persisted query cache when shapes
// change. Bump on any breaking edit to a request/response type in
// `./types.ts` — the offline persister keys cached state by this string and
// discards anything older on cold start. Pure addition (new optional field,
// new endpoint type) doesn't require a bump.
export const SHARED_TYPES_VERSION = "6";

// Stable product identities sent by @workshop/api-client. The backend uses
// the same tuple to validate X-Workshop-Client before choosing a branded URL.
export const WORKSHOP_CLIENTS = ["workshop", "highscore"] as const;
export type WorkshopClient = (typeof WORKSHOP_CLIENTS)[number];

// Includes the data URL prefix and base64 payload sent to PATCH /v1/users/me.
export const AVATAR_MAX_CHARS = 1_500_000;

// Chart windows the admin analytics dashboard (`GET /v1/admin/analytics`)
// accepts, in days. Runtime constant so both apps render the same range picker.
// Windows above WEEKLY_BUCKET_ABOVE days are served as weekly buckets.
export const ADMIN_ANALYTICS_RANGES = [7, 30, 90, 365] as const;
export const ADMIN_ANALYTICS_WEEKLY_BUCKET_ABOVE = 90;
export const ADMIN_ANALYTICS_BUCKETS = ["day", "week"] as const;
export type AdminAnalyticsBucket = (typeof ADMIN_ANALYTICS_BUCKETS)[number];
// Fixed-order platform segments for stacked charts (never re-ordered by rank).
export const ADMIN_ANALYTICS_PLATFORMS = ["ios", "web", "other"] as const;
export type AdminAnalyticsPlatform = (typeof ADMIN_ANALYTICS_PLATFORMS)[number];
export type AdminAnalyticsRange = (typeof ADMIN_ANALYTICS_RANGES)[number];

// First-time milestones (`user_milestones`, apps/backend/src/lib/milestones.ts).
// One row per (user, key), written once at the moment the user first reached
// it; the admin "2-3-1" activation cohorts read them. Adding a key means a
// write at every code path that can reach it (see apps/backend/CLAUDE.md).
export const MILESTONE_KEYS = [
  "first_friend",
  "second_friend",
  "first_game",
  "third_game",
  "first_score",
  "first_share_extension_score",
  "push_granted",
  "reminders_enabled",
  "share_setup_completed",
] as const;
export type MilestoneKey = (typeof MILESTONE_KEYS)[number];

// HighScore push-permission funnel (`POST /v1/telemetry/push-prompt`). `shown`
// = our pre-prompt sheet appeared; `accepted` / `declined` = the answer to it
// (or the tap that asks directly, for triggers with no pre-prompt); `os_*` =
// the iOS system dialog's answer, reported only when that dialog was shown.
export const PUSH_PROMPT_STAGES = [
  "shown",
  "accepted",
  "declined",
  "os_granted",
  "os_denied",
] as const;
export type PushPromptStage = (typeof PUSH_PROMPT_STAGES)[number];
/**
 * What asked: the post-score pre-prompt, the Notifications screen or the
 * inbox's "Turn on" card. `poke` was the ask a send used to open (a send no
 * longer needs the sender's notifications, Dec 2026) and `launch` the pokes v2
 * launch prompt (removed 2026-12-08); both are kept for their stored funnel
 * rows and for clients still running the old JS.
 */
export const PUSH_PROMPT_TRIGGERS = ["post_score", "poke", "settings", "launch", "inbox"] as const;
export type PushPromptTrigger = (typeof PUSH_PROMPT_TRIGGERS)[number];

// HighScore crash reports (`POST /v1/client/crash-report`, public). `fatal` = a
// JS error that kills the app (the global handler's isFatal); `render` = an
// error the root ErrorBoundary caught (a blank or broken screen, not a crash);
// `incomplete_launch` = the previous launch started JS but never drew its first
// screen, which is what a native crash right after start looks like from JS.
export const CLIENT_CRASH_KINDS = ["fatal", "render", "incomplete_launch"] as const;
export type ClientCrashKind = (typeof CLIENT_CRASH_KINDS)[number];
export const CLIENT_CRASH_LIMITS = {
  message: 500,
  name: 100,
  stack: 4000,
  componentStack: 2000,
  /** Reports per request; the client batches what it saved while offline or crashing. */
  batch: 5,
} as const;

// Client diagnostics (`POST /v1/client/diagnostics`, public, counters only).
// `stale_request` = a bearer request discarded because the active session changed;
// `invalid_response` = a 2xx body the client's schema rejected (the contract side).
// `repaired_response` = a 2xx body it accepted after dropping or replacing a value.
export const CLIENT_DIAGNOSTIC_KINDS = [
  "stale_request",
  "invalid_response",
  "repaired_response",
] as const;
export type ClientDiagnosticKind = (typeof CLIENT_DIAGNOSTIC_KINDS)[number];
/** Highest count one report may carry per kind; the client clamps to it. */
export const CLIENT_DIAGNOSTIC_MAX_COUNT = 1000;

// Which surface a game-score write arrived from at PUT /v1/games/:id/scores
// (`entrySource`). Optional on the wire (older clients omit it → NULL in
// `game_scores.entry_source`). Not to be confused with `score_source`
// (`parsed` | `picked`), which is how the stored value was derived.
export const GAME_SCORE_ENTRY_SOURCES = ["share_extension", "paste"] as const;
export type GameScoreEntrySource = (typeof GAME_SCORE_ENTRY_SOURCES)[number];

// `users.signup_source` — how a new account found the app, recorded once at
// signup (apps/backend/src/lib/signupAttribution.ts). `none` = the client sent
// attribution and it was empty (App Store / direct / typed URL). NULL in the
// column (not a member here) = pre-attribution account or client.
export const SIGNUP_SOURCES = [
  "friend_invite",
  "play_link",
  "challenge_link",
  "list_invite",
  "web_referral",
  "none",
] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];

// Canonical `user_flags` keys — shared so backend writers and client readers
// can't drift. `shareExtensionScore` is written server-side on the first score
// that arrives with entrySource "share_extension" (value `{ firstAt }`): the only
// reliable "this user actually set up the share sheet" signal, since iOS has
// no API to detect share-panel membership.
//
// `appUpdateDismissed` is client-authored (`{ version }`): the HighScore
// "new version on the App Store" banner was dismissed for that latestVersion.
// A newer latestVersion no longer matches, so the banner comes back.
export const USER_FLAG_KEYS = {
  shareExtensionScore: "games.share-extension-score",
  appUpdateDismissed: "app.update-banner-dismissed",
  /** HighScore's one-time "daily nudge?" pre-prompt was answered (`{ choice, at }`). */
  playReminderPrompted: "games.play-reminder-prompted",
  // One-time share-sheet announcement on HighScore's Games home. Client-
  // authored: `{ dismissedAt }` when X'd away, `{ completedAt }` when the
  // walkthrough finished. Server-side so a reinstall/second device never
  // re-blasts a user who already dealt with it.
  shareSheetAnnouncement: "games.share-sheet-announcement",
  /** When the account last opened HighScore's inbox (`{ at }`): rows newer than it are unread. */
  inboxOpened: "inbox.opened",
  /**
   * Retired: HighScore's pokes v2 launch prompt (removed 2026-12-08) wrote
   * `{ choice, at }` here. Kept so a client still on the old JS can write it.
   */
  pokesLaunchPrompt: "push.pokes-launch-prompt",
  /**
   * HighScore's inbox card inviting a player to turn on notifications for
   * pokes and challenges. Client-authored: `{ shown, lastShownAt }` while it
   * is only being seen, plus `{ choice, at }` once answered ("turn_on" or
   * "dismissed"), after which it never shows again. The server does not
   * simply replace this one: see `mergePokeAlertsInviteFlag` in `./userFlags`.
   */
  pokeAlertsInvite: "push.poke-alerts-invite",
  /**
   * HighScore's Games home notice that pokes and challenges no longer need
   * notifications. Client-authored `{ dismissedAt }`, written only when the
   * player closes it; any value means dismissed, for the account on every
   * device. Who is shown it: `apps/backend/src/lib/pokesNotice.ts`.
   */
  pokesNotice: "games.pokes-without-notifications-notice",
} as const;

/**
 * When pokes v2 (challenges, the inbox, challenge links) went public. An
 * account that has never opened its inbox counts unread items from here:
 * pokes from before launch, which were pushed but never badged, do not badge
 * everyone, and the first ones after it do.
 */
export const POKES_V2_LAUNCHED_AT = "2026-12-08T12:20:00Z";
/** Pokes and challenges a player may send per day, combined; admins are unlimited. */
export const POKES_V2_DAILY_LIMIT = 15;
/** A challenge link makes friendships at once for this many days after it is minted… */
export const CHALLENGE_LINK_INSTANT_DAYS = 7;
/** …and for this many people, whichever runs out first. After that, Add is a request. */
export const CHALLENGE_LINK_INSTANT_USES = 10;
/** How far back the inbox shows received pokes, challenges and friend news. */
export const INBOX_DAYS = 7;

/** Longest message text an inbox row carries (a team message; the thread has it whole). */
export const INBOX_MESSAGE_PREVIEW_CHARS = 140;

/** The name team messages go out under (inbox rows, pushes, threads). */
export const TEAM_DISPLAY_NAME = "HighScore";

// Operator-set "update from the App Store" nudge (`client_releases`, read by
// `GET /v1/client/release`, written ONLY by the operator through
// `PUT /v1/admin/client-release` from the admin dashboard — see
// docs/release-nudge-runbook.md). Versions are plain `major.minor.patch`.
export const CLIENT_RELEASE_PLATFORMS = ["ios", "android", "web"] as const;
export type ClientReleasePlatform = (typeof CLIENT_RELEASE_PLATFORMS)[number];
export const CLIENT_RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

// Workshop → HighScore games cutover. From WORKSHOP_GAMES_SUNSET_AT (midnight
// Pacific) the backend answers Workshop clients' games calls with 410
// (`middleware/workshop-games-sunset.ts`) — the backstop for installs that
// never took the OTA. The Workshop client itself dropped every games surface
// on 2026-11-06; only the `/g/:token` → HighScore link hand-off remains, which
// uses the HighScore URLs below.
export const WORKSHOP_GAMES_SUNSET_AT = "2026-10-31T07:00:00Z";
export const HIGHSCORE_WEB_URL = "https://highscore.live";
export const HIGHSCORE_APP_STORE_URL =
  "https://apps.apple.com/us/app/highscore-daily-games/id6805206753";
export const HIGHSCORE_APP_SCHEME = "highscore";

/**
 * Operator push panel limits (`POST /v1/admin/push/send`, HighScore admin →
 * Push). Operator only, by hand — docs/push-runbook.md.
 */
export const ADMIN_PUSH_MAX_RECIPIENTS = 500;
export const ADMIN_PUSH_TITLE_MAX = 100;
export const ADMIN_PUSH_BODY_MAX = 500;
