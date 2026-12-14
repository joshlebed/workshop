import { apiRequest } from "@workshop/api-client/api";
import type {
  CreateListSourceRequest,
  ListRowsResponse,
  ListSourceResponse,
  SourcePreviewRequest,
  SourcePreviewResponse,
  SyncSourceResponse,
} from "@workshop/shared";
import { withListRows } from "./items";

export function previewSource(
  body: SourcePreviewRequest,
  token: string | null,
): Promise<SourcePreviewResponse> {
  return apiRequest<SourcePreviewResponse>({
    method: "POST",
    path: `/v1/sources/preview`,
    body,
    token,
  });
}

export function createSource(
  listId: string,
  body: CreateListSourceRequest,
  token: string | null,
): Promise<ListSourceResponse> {
  return apiRequest<ListSourceResponse>({
    method: "POST",
    path: `/v1/lists/${listId}/sources`,
    body,
    token,
  });
}

export function deleteSource(
  listId: string,
  sourceId: string,
  token: string | null,
): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>({
    method: "DELETE",
    path: `/v1/lists/${listId}/sources/${sourceId}`,
    token,
  });
}

export async function syncSource(
  listId: string,
  sourceId: string,
  token: string | null,
): Promise<SyncSourceResponse & ListRowsResponse> {
  return withListRows(
    await apiRequest<SyncSourceResponse>({
      method: "POST",
      path: `/v1/lists/${listId}/sources/${sourceId}/sync`,
      token,
    }),
  );
}
