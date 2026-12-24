// The player's choice to have their scores counted in the anonymous daily
// global best (`apps/backend/src/routes/v1/me.ts`).

import { apiRequest } from "@workshop/api-client/api";
import type { GlobalBestSettings, UpdateGlobalBestRequest } from "@workshop/shared/games";

export function fetchGlobalBestSettings(token: string | null): Promise<GlobalBestSettings> {
  return apiRequest<GlobalBestSettings>({ method: "GET", path: "/v1/me/global-best", token });
}

export function saveGlobalBestSettings(
  token: string | null,
  body: UpdateGlobalBestRequest,
): Promise<GlobalBestSettings> {
  return apiRequest<GlobalBestSettings>({
    method: "PUT",
    path: "/v1/me/global-best",
    token,
    body,
  });
}
