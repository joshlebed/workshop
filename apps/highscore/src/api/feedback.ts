// In-app feedback: the send (`POST /v1/feedback`) and the admin dashboard's
// triage calls (`/v1/admin/feedback`, 403 for everyone but the admin).

import { apiRequest } from "@workshop/api-client/api";
import type {
  AdminFeedbackItem,
  AdminFeedbackListResponse,
  CreateFeedbackRequest,
  CreateFeedbackResponse,
  FeedbackBuildPreviewResponse,
  FeedbackBuildRequest,
  FeedbackSort,
  FeedbackStatus,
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
  /** Null lists every status. */
  status: FeedbackStatus | null;
  sort: FeedbackSort;
}

export function fetchAdminFeedback(
  token: string | null,
  query: AdminFeedbackQuery,
  offset: number,
): Promise<AdminFeedbackListResponse> {
  const params = new URLSearchParams({ sort: query.sort, offset: String(offset) });
  if (query.status) params.set("status", query.status);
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
