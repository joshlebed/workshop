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

/** Admin list orders. `status` and `user` break ties newest first. */
export const FEEDBACK_SORTS = ["newest", "oldest", "status", "user"] as const;
export type FeedbackSort = (typeof FEEDBACK_SORTS)[number];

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
}

export interface CreateFeedbackResponse {
  feedbackId: string;
}

/** One row of the admin list. */
export interface AdminFeedbackItem {
  id: string;
  body: string;
  status: FeedbackStatus;
  /** Private to the admin; never shown to the sender. */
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
}

/** `GET /v1/admin/feedback?status=&sort=&offset=` */
export interface AdminFeedbackListResponse {
  items: AdminFeedbackItem[];
  /** Rows per status across the whole table, whatever the filter. */
  counts: Record<FeedbackStatus, number>;
  /** Offset to pass for the next page, or null at the end. */
  nextOffset: number | null;
}

/** `PATCH /v1/admin/feedback/:id` — send only what changes. */
export interface UpdateFeedbackRequest {
  status?: FeedbackStatus;
  /** Empty or null clears the note. */
  adminNote?: string | null;
}
