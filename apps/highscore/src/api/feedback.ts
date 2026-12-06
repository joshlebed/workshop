// In-app feedback: the send (`POST /v1/feedback`) and the admin dashboard's
// triage calls (`/v1/admin/feedback`, 403 for everyone but the admin).

import { apiRequest } from "@workshop/api-client/api";
import type {
  AdminFeedbackItem,
  AdminFeedbackListResponse,
  CreateFeedbackRequest,
  CreateFeedbackResponse,
  FeedbackSort,
  FeedbackStatus,
  UpdateFeedbackRequest,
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
