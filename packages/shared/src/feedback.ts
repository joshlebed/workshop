// In-app feedback (HighScore's Feedback button → the `feedback` table → the
// admin dashboard's Feedback tab). Exported via the `./feedback` subpath; the
// clients import its constants at runtime, so this module value-imports no
// sibling (see the root CLAUDE.md note on Metro and `@workshop/shared`).

/** Longest feedback text the server stores, after trimming. */
export const FEEDBACK_MAX_LENGTH = 2000;

/** Feedback one account can send per UTC day. */
export const FEEDBACK_DAILY_LIMIT = 10;

/** Longest private admin note on one feedback row. */
export const FEEDBACK_NOTE_MAX_LENGTH = 2000;

/** Triage states, in the order the admin view lists them. */
export const FEEDBACK_STATUSES = ["new", "planned", "done", "wont_do"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: "New",
  planned: "Planned",
  done: "Done",
  wont_do: "Won't do",
};

/** Activity includes replies. Newest and oldest use the original submission. */
export const FEEDBACK_SORTS = ["activity", "newest", "oldest", "status", "user"] as const;
export type FeedbackSort = (typeof FEEDBACK_SORTS)[number];
export type FeedbackFilter = FeedbackStatus | "needs_reply" | null;

/** Rows per page of the admin list. */
export const FEEDBACK_PAGE_SIZE = 50;

/** `POST /v1/feedback` */
export interface CreateFeedbackRequest {
  /** What the person wrote: 1 to `FEEDBACK_MAX_LENGTH` characters after trimming. */
  body: string;
  /** The app route the sheet was opened from, e.g. `/games/[id]`. */
  screen?: string;
  /** The game on screen, when there was one. */
  gameId?: string;
  /** The day being viewed (`YYYY-MM-DD`), when the screen had one. */
  periodKey?: string;
  /** Keys of images uploaded for this message, at most `FEEDBACK_MAX_IMAGES`. */
  imageKeys?: string[];
}

export interface CreateFeedbackResponse {
  feedbackId: string;
}

/** One row of the admin list. */
export interface AdminFeedbackItem {
  id: string;
  body: string;
  status: FeedbackStatus;
  /** Private to the admin; never shown to the sender (unlike `messages`). */
  adminNote: string | null;
  createdAt: string;
  /** Last status or note change; equals `createdAt` until triaged. */
  updatedAt: string;
  user: {
    id: string;
    displayName: string | null;
    email: string | null;
  };
  /** Context captured with the feedback. Each part is null when unknown. */
  screen: string | null;
  game: { id: string; title: string } | null;
  periodKey: string | null;
  client: string | null;
  platform: string | null;
  appVersion: string | null;
  /** Builds this row was sent in, newest first. Absent from a pre-build backend. */
  builds?: AdminFeedbackBuildRef[];
  /** URLs of the images attached to this row. Absent from a pre-images backend. */
  images?: string[];
  /** The thread with the sender, oldest first. Absent from a pre-messages backend. */
  messages?: PlayerMessage[];
}

/** `GET /v1/admin/feedback?status=&sort=&offset=` */
export interface AdminFeedbackListResponse {
  /** Whether "send to build" is configured on this backend. Absent = no. */
  buildAvailable?: boolean;
  items: AdminFeedbackItem[];
  /** Rows per status across the whole table, whatever the filter. */
  counts: Record<FeedbackStatus, number>;
  /** New unanswered submissions plus threads where the player replied last. */
  needsReplyCount?: number;
  /** Offset to pass for the next page, or null at the end. */
  nextOffset: number | null;
}

/** `PATCH /v1/admin/feedback/:id` — send only what changes. */
export interface UpdateFeedbackRequest {
  status?: FeedbackStatus;
  /** Empty or null clears the note. */
  adminNote?: string | null;
}

// --- Send to build ------------------------------------------------------------
// The admin picks feedback, writes what to do about it, and the backend starts
// a Niteshift task (`POST /v1/admin/feedback/builds`). Rules and the security
// model: `apps/backend/src/lib/feedbackBuild.ts`, docs/feedback-build-runbook.md.

/** Most feedback rows one build may carry. */
export const FEEDBACK_BUILD_MAX_ITEMS = 10;

/** Longest operator comment on a build. */
export const FEEDBACK_BUILD_COMMENT_MAX = 2000;

/** The word the admin types before a build is sent. */
export const FEEDBACK_BUILD_CONFIRM_WORD = "BUILD";

/**
 * Where a build's dispatch to Niteshift stands (`feedback_builds.dispatch_status`).
 * `pending`: stored, the webhook call has not settled (or the server died while
 * it was out). `accepted`: Niteshift answered 2xx and named at least one task.
 * `unknown`: Niteshift may have started a task — a timeout, a dropped connection,
 * a 5xx, or a 2xx naming no task — so someone must check niteshift.dev before
 * sending these rows again. `rejected`: Niteshift provably did not start one
 * (a 4xx, or the connection was never made); safe to try again.
 */
export const FEEDBACK_BUILD_DISPATCH_STATUSES = [
  "pending",
  "accepted",
  "unknown",
  "rejected",
] as const;
export type FeedbackBuildDispatchStatus = (typeof FEEDBACK_BUILD_DISPATCH_STATUSES)[number];

/**
 * `details.code` on a refused or uncertain `POST /v1/admin/feedback/builds`.
 * `NITESHIFT_NOT_ACCEPTED` (502): provably not started, retry is safe.
 * `NITESHIFT_OUTCOME_UNKNOWN` (502): may have started; check before retrying.
 * `BUILD_IN_PROGRESS` (409): this request key is still being sent.
 * `BUILD_OUTCOME_UNKNOWN` (409): this request, or another build of some of these
 * rows, is pending or uncertain; nothing was sent.
 * `REQUEST_KEY_MISMATCH` (409): the key was used for a different selection,
 * instruction or admin; preview again.
 */
export const FEEDBACK_BUILD_ERROR_CODES = {
  notAccepted: "NITESHIFT_NOT_ACCEPTED",
  outcomeUnknown: "NITESHIFT_OUTCOME_UNKNOWN",
  inProgress: "BUILD_IN_PROGRESS",
  unresolved: "BUILD_OUTCOME_UNKNOWN",
  keyMismatch: "REQUEST_KEY_MISMATCH",
} as const;

/** Shortest and longest accepted `requestKey`. */
export const FEEDBACK_BUILD_REQUEST_KEY_MIN = 16;
export const FEEDBACK_BUILD_REQUEST_KEY_MAX = 128;

/** A build a feedback row was sent in. */
export interface AdminFeedbackBuildRef {
  id: string;
  /** The Niteshift task, or null when Niteshift accepted without naming one. */
  taskUrl: string | null;
  createdAt: string;
  /** Absent from a backend older than dispatch tracking (= accepted). */
  dispatchStatus?: FeedbackBuildDispatchStatus;
}

/** `POST /v1/admin/feedback/builds/preview` and `.../builds` (which adds `confirm`). */
export interface FeedbackBuildRequest {
  issueId?: string;
  intent?: "fix" | "investigate";
  feedbackIds: string[];
  /** The operator's own instruction to the task. The only instruction it gets. */
  comment: string;
}

export interface StartFeedbackBuildRequest extends FeedbackBuildRequest {
  confirm: typeof FEEDBACK_BUILD_CONFIRM_WORD;
  /**
   * One per reviewed preview, made by the client. Sending the same key again
   * never starts a second task: an accepted build answers with what it stored,
   * a pending or uncertain one refuses, a rejected one is tried again. A key
   * reused for a different selection or instruction is refused. Optional so
   * older clients keep working (they get no replay, but still the block on
   * pending and uncertain builds of the same rows).
   */
  requestKey?: string;
}

/** One selected row as the task will see it, with anything worth a second look. */
export interface FeedbackBuildPreviewItem {
  id: string;
  /** The text after cleaning, exactly as it is sent. */
  text: string;
  /** Reasons to read this row closely before sending; empty when none. */
  warnings: string[];
  /** URLs of the row's images, which the task is given too. */
  images?: string[];
}

/** `POST /v1/admin/feedback/builds/preview` — nothing is sent or stored. */
export interface FeedbackBuildPreviewResponse {
  /** False when the Niteshift webhook is not configured on this backend. */
  configured: boolean;
  items: FeedbackBuildPreviewItem[];
  /** The exact payload the task receives, as text. */
  payload: string;
}

/** `POST /v1/admin/feedback/builds` */
export interface StartFeedbackBuildResponse {
  buildId: string;
  taskUrl: string | null;
  /** Every task Niteshift named, linkable ones only. Absent from an older backend. */
  taskUrls?: string[];
  /** Always `accepted` on success. Absent from an older backend. */
  dispatchStatus?: FeedbackBuildDispatchStatus;
  /** True when this answered a repeat of an accepted request: nothing was sent. */
  replayed?: boolean;
}

// --- Images ----------------------------------------------------------------------
// A feedback message can carry a few images (screenshots). Each is uploaded on
// its own (`POST /v1/feedback/images`) and the message then names their keys.

/** Most images one feedback message carries. */
export const FEEDBACK_MAX_IMAGES = 3;

/** Largest image accepted, in bytes after decoding. */
export const FEEDBACK_IMAGE_MAX_BYTES = 3_000_000;

/** Image uploads one account can make per UTC day. */
export const FEEDBACK_IMAGE_DAILY_LIMIT = 30;

/** `POST /v1/feedback/images` — one PNG or JPEG as a base64 `data:` URL. */
export interface UploadFeedbackImageRequest {
  image: string;
}

export interface UploadFeedbackImageResponse {
  /** Pass back in `CreateFeedbackRequest.imageKeys`. */
  key: string;
  url: string;
}

// --- Messages with the team ------------------------------------------------------
// The admin can answer a feedback row in the app, and write to any player
// directly. Each feedback row is its own thread; a player's direct messages
// are one more thread (`DIRECT_THREAD_ID`). The team's messages land in the
// player's inbox and are pushed to their devices; the player answers in the
// thread once the team has written there. Only the admin writes as the team.
// Rules: `apps/backend/src/lib/playerMessages.ts`.

/** Longest message in a thread, either side, after trimming. */
export const PLAYER_MESSAGE_MAX_LENGTH = 2000;

/** Replies one player can send per UTC day, across every thread. */
export const PLAYER_REPLY_DAILY_LIMIT = 30;

/** The thread id of a player's direct conversation with the team. */
export const DIRECT_THREAD_ID = "direct";

/** One message in a thread. */
export interface PlayerMessage {
  id: string;
  /** True when the team wrote it; false when the player did. */
  fromAdmin: boolean;
  body: string;
  createdAt: string;
  /**
   * On a team message: the display name of the admin who wrote it, as it is
   * now ("Josh"). Null when unknown (no name, or the account is gone); absent
   * on the player's own messages and from older servers. Clients fall back to
   * the team's name.
   */
  adminName?: string | null;
}

/** One of the player's threads, as `GET /v1/feedback/mine` returns it. */
export interface MyFeedbackThread {
  /** The feedback id, or `DIRECT_THREAD_ID` for the direct conversation. */
  id: string;
  /** The feedback that started the thread; null for the direct conversation. */
  feedback: { id: string; body: string; createdAt: string; images: string[] } | null;
  /** Oldest first. */
  messages: PlayerMessage[];
  /** The player may answer once the team has written in the thread. */
  canReply: boolean;
  /** The newest thing in the thread (ISO): the last message, else the feedback. */
  updatedAt: string;
}

/** `GET /v1/feedback/mine`: every thread, newest activity first. */
export interface MyFeedbackResponse {
  threads: MyFeedbackThread[];
}

/** `POST /v1/feedback/replies` */
export interface PlayerReplyRequest {
  /** A feedback id, or `DIRECT_THREAD_ID`. */
  threadId: string;
  body: string;
}

export interface PlayerReplyResponse {
  thread: MyFeedbackThread;
}

/** How a team message reached the player. It is in their inbox either way. */
export interface TeamMessageDelivery {
  /** Devices the player has registered for push. */
  devices: number;
  /** Expo took the push for at least one of them. */
  pushed: boolean;
}

/** `POST /v1/admin/feedback/:id/replies` */
export interface AdminFeedbackReplyRequest {
  body: string;
}

export interface AdminFeedbackReplyResponse {
  item: AdminFeedbackItem;
  delivery: TeamMessageDelivery;
}

/** A player as the admin's Messages section shows them. */
export interface AdminMessageUser {
  id: string;
  displayName: string | null;
  email: string | null;
  /** Devices registered for push. */
  devices: number;
}

/** `GET /v1/admin/messages/users?q=` */
export interface AdminMessageUsersResponse {
  users: AdminMessageUser[];
}

/** One direct conversation in the admin's list. */
export interface AdminConversationSummary {
  user: AdminMessageUser;
  lastMessage: PlayerMessage;
}

/** `GET /v1/admin/messages`: direct conversations, newest activity first. */
export interface AdminConversationsResponse {
  conversations: AdminConversationSummary[];
}

/** `GET /v1/admin/messages/:userId` */
export interface AdminConversationResponse {
  user: AdminMessageUser;
  /** The direct conversation, oldest first. */
  messages: PlayerMessage[];
}

/** `POST /v1/admin/messages` */
export interface AdminSendMessageRequest {
  userId: string;
  body: string;
}

export interface AdminSendMessageResponse {
  conversation: AdminConversationResponse;
  delivery: TeamMessageDelivery;
}
