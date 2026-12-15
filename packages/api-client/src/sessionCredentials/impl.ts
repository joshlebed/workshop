import type { AuthResponse } from "@workshop/shared";
import { getItem, removeItem, setItem } from "../storage";

const ACCESS_TOKEN_KEY = "workshop.session.v1";
const REFRESH_TOKEN_KEY = "workshop.refresh.v1";

export interface StoredSessionCredentials {
  accessToken: string | null;
  refreshToken: string | null;
  canRefresh: boolean;
}

export async function readSessionCredentials(): Promise<StoredSessionCredentials> {
  const [accessToken, refreshToken] = await Promise.all([
    getItem(ACCESS_TOKEN_KEY),
    getItem(REFRESH_TOKEN_KEY),
  ]);
  return { accessToken, refreshToken, canRefresh: refreshToken !== null };
}

// A failed SecureStore call must not release the session queue while a
// sibling write can still finish and overwrite the next account's key.
async function writePair(access: Promise<void>, refresh: Promise<void>) {
  const results = await Promise.allSettled([access, refresh]);
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

export async function persistSessionCredentials(response: AuthResponse): Promise<void> {
  if (response.sessionMode !== "managed") {
    await setItem(ACCESS_TOKEN_KEY, response.token);
    return;
  }

  const refreshToken = response.refreshToken ?? (await getItem(REFRESH_TOKEN_KEY));
  if (!refreshToken) throw new Error("managed native session missing refresh token");
  await writePair(
    setItem(ACCESS_TOKEN_KEY, response.token),
    setItem(REFRESH_TOKEN_KEY, refreshToken),
  );
}

export async function clearSessionCredentials(): Promise<void> {
  await writePair(removeItem(ACCESS_TOKEN_KEY), removeItem(REFRESH_TOKEN_KEY));
}
