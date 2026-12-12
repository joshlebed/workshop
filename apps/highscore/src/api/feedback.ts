// In-app feedback: the send (`POST /v1/feedback`), the player's threads with
// the team (`/v1/feedback/mine`, `/v1/feedback/replies`), and the admin
// dashboard's triage and message calls (`/v1/admin/feedback`,
// `/v1/admin/messages`, 403 for everyone but the admin).

import { apiRequest } from "@workshop/api-client/api";
import type {
  AdminConversationResponse,
  AdminConversationsResponse,
  AdminFeedbackItem,
  AdminFeedbackListResponse,
  AdminFeedbackReplyResponse,
  AdminMessageUsersResponse,
  AdminSendMessageResponse,
  CreateFeedbackRequest,
  CreateFeedbackResponse,
  FeedbackBuildPreviewResponse,
  FeedbackBuildRequest,
  FeedbackFilter,
  FeedbackSort,
  MyFeedbackResponse,
  PlayerReplyResponse,
  StartFeedbackBuildRequest,
  StartFeedbackBuildResponse,
  UpdateFeedbackRequest,
  UploadFeedbackImageResponse,
} from "@workshop/shared/feedback";

export function sendFeedback(
  body: CreateFeedbackRequest,
  token: string | null,
  signal?: AbortSignal,
): Promise<CreateFeedbackResponse> {
  return apiRequest<CreateFeedbackResponse>({
    method: "POST",
    path: "/v1/feedback",
    token,
    body,
    ...(signal ? { signal } : {}),
  });
}

export interface AdminFeedbackQuery {
  filter: FeedbackFilter;
  sort: FeedbackSort;
}

export function fetchAdminFeedback(
  token: string | null,
  query: AdminFeedbackQuery,
  offset: number,
): Promise<AdminFeedbackListResponse> {
  const params = new URLSearchParams({ sort: query.sort, offset: String(offset) });
  if (query.filter === "needs_reply") params.set("needsReply", "1");
  else if (query.filter) params.set("status", query.filter);
  return apiRequest<AdminFeedbackListResponse>({
    method: "GET",
    path: `/v1/admin/feedback?${params.toString()}`,
    token,
  });
}

export function updateAdminFeedback(
  token: string | null,
  id: string,
  body: UpdateFeedbackRequest,
): Promise<AdminFeedbackItem> {
  return apiRequest<AdminFeedbackItem>({
    method: "PATCH",
    path: `/v1/admin/feedback/${encodeURIComponent(id)}`,
    token,
    body,
  });
}

/** Every admin feedback list query starts with this key. */
export const adminFeedbackQueryKey = ["admin", "feedback"] as const;

/** What a build of these rows would send. Nothing is sent or stored. */
export function previewFeedbackBuild(
  token: string | null,
  body: FeedbackBuildRequest,
): Promise<FeedbackBuildPreviewResponse> {
  return apiRequest<FeedbackBuildPreviewResponse>({
    method: "POST",
    path: "/v1/admin/feedback/builds/preview",
    token,
    body,
  });
}

/**
 * Start a Niteshift task from selected feedback. Only the admin dashboard's
 * Feedback tab calls this, after the operator has read the preview and typed
 * the confirm word: never automation, never an agent
 * (docs/feedback-build-runbook.md).
 */
export function startFeedbackBuild(
  token: string | null,
  body: StartFeedbackBuildRequest,
): Promise<StartFeedbackBuildResponse> {
  return apiRequest<StartFeedbackBuildResponse>({
    method: "POST",
    path: "/v1/admin/feedback/builds",
    token,
    body,
  });
}

/** Upload one image (a PNG or JPEG `data:` URL) to attach to feedback. */
export function uploadFeedbackImage(
  token: string | null,
  image: string,
): Promise<UploadFeedbackImageResponse> {
  return apiRequest<UploadFeedbackImageResponse>({
    method: "POST",
    path: "/v1/feedback/images",
    token,
    body: { image },
  });
}

// --- Threads with the team ---------------------------------------------------------

/** The viewer's feedback threads; the You page's Feedback group reads it too. */
export const myFeedbackQueryKey = ["feedback", "mine"] as const;

export function fetchMyFeedback(token: string | null): Promise<MyFeedbackResponse> {
  return apiRequest<MyFeedbackResponse>({ method: "GET", path: "/v1/feedback/mine", token });
}

/** Answer the team in a thread: a feedback id, or `DIRECT_THREAD_ID`. */
export function sendPlayerReply(
  token: string | null,
  threadId: string,
  body: string,
): Promise<PlayerReplyResponse> {
  return apiRequest<PlayerReplyResponse>({
    method: "POST",
    path: "/v1/feedback/replies",
    token,
    body: { threadId, body },
  });
}

/** The admin answers a feedback row in the app: the sender's inbox, thread and devices. */
export function replyToFeedback(
  token: string | null,
  id: string,
  body: string,
): Promise<AdminFeedbackReplyResponse> {
  return apiRequest<AdminFeedbackReplyResponse>({
    method: "POST",
    path: `/v1/admin/feedback/${encodeURIComponent(id)}/replies`,
    token,
    body: { body },
  });
}

/** Every admin Messages query starts with this key. */
export const adminMessagesQueryKey = ["admin", "messages"] as const;

export function fetchAdminConversations(token: string | null): Promise<AdminConversationsResponse> {
  return apiRequest<AdminConversationsResponse>({
    method: "GET",
    path: "/v1/admin/messages",
    token,
  });
}

export function fetchAdminConversation(
  token: string | null,
  userId: string,
): Promise<AdminConversationResponse> {
  return apiRequest<AdminConversationResponse>({
    method: "GET",
    path: `/v1/admin/messages/${encodeURIComponent(userId)}`,
    token,
  });
}

export function searchAdminMessageUsers(
  token: string | null,
  q: string,
): Promise<AdminMessageUsersResponse> {
  return apiRequest<AdminMessageUsersResponse>({
    method: "GET",
    path: `/v1/admin/messages/users?${new URLSearchParams({ q }).toString()}`,
    token,
  });
}

/**
 * Write to one player as the team. Only the dashboard's Messages section calls
 * this, when the operator presses Send: it pushes to the player's devices.
 */
export function sendAdminMessage(
  token: string | null,
  userId: string,
  body: string,
): Promise<AdminSendMessageResponse> {
  return apiRequest<AdminSendMessageResponse>({
    method: "POST",
    path: "/v1/admin/messages",
    token,
    body: { userId, body },
  });
}
