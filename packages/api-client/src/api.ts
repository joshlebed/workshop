import type { ApiErrorResponse } from "@workshop/shared";
import type { WorkshopClient } from "@workshop/shared/constants";
import { parseLeniently } from "@workshop/shared/lenient";
import Constants from "expo-constants";
import { Platform } from "react-native";
import type { z } from "zod";
import { ApiError, ApiResponseShapeError } from "./apiError";
import { recordClientDiagnostic } from "./clientDiagnostics";
import { API_URL } from "./config";
import { currentSession, SessionChangedError } from "./requestSession";

const PLATFORM = Platform.OS;
const APP_VERSION = Constants.expoConfig?.version ?? "unknown";

export { ApiError, ApiResponseShapeError, apiErrorCode, errorMessage } from "./apiError";

interface ApiRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
  /** Disable the one-shot managed-session refresh retry for auth bootstrap endpoints. */
  authRetry?: boolean;
}

let clientIdentity: WorkshopClient | null = null;

interface ClientDevice {
  modelName: string | null;
  modelId: string | null;
  osVersion: string | null;
}

let deviceHeaders: Record<string, string> = {};

/** The model ID is shared by all devices of that model. Never send a device name or unique ID. */
export function configureApiClient({
  client,
  device,
}: {
  client: WorkshopClient;
  device?: ClientDevice;
}): void {
  clientIdentity = client;
  deviceHeaders = {};
  if (device?.modelName) deviceHeaders["X-Workshop-Device-Model"] = device.modelName;
  if (device?.modelId) deviceHeaders["X-Workshop-Device-Model-Id"] = device.modelId;
  if (device?.osVersion) deviceHeaders["X-Workshop-OS-Version"] = device.osVersion;
}

function isApiError(value: unknown): value is ApiErrorResponse {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.error === "string" && typeof v.code === "string";
}

// Compose query cancellation and account retirement on native runtimes
// without AbortSignal.any. Release listeners even if reading the body fails.
async function readResponse(url: string, init: RequestInit, account?: AbortSignal) {
  const caller = init.signal;
  let cleanup: (() => void) | undefined;
  if (caller && account) {
    if (typeof AbortSignal.any === "function") {
      init.signal = AbortSignal.any([caller, account]);
    } else {
      const controller = new AbortController();
      const abort = () => controller.abort();
      if (caller.aborted || account.aborted) abort();
      else {
        caller.addEventListener("abort", abort);
        account.addEventListener("abort", abort);
        cleanup = () => {
          caller.removeEventListener("abort", abort);
          account.removeEventListener("abort", abort);
        };
      }
      init.signal = controller.signal;
    }
  } else if (account) init.signal = account;
  try {
    const res = await fetch(url, init);
    return { res, text: await res.text() };
  } finally {
    cleanup?.();
  }
}

// Count at the logical request boundary, so a cancelled refresh or retry
// contributes once and ordinary caller cancellations do not count.
async function requestBody(request: ApiRequest) {
  const session = request.token && request.authRetry !== false ? currentSession() : null;
  try {
    return await send(request, session);
  } catch (error) {
    if (session && (session.signal.aborted || error instanceof SessionChangedError)) {
      recordClientDiagnostic("stale_request", clientIdentity);
    }
    throw error;
  }
}

/**
 * The response body, untyped. Owns the headers, the single-flight managed-session
 * refresh + one-shot retry on 401, and the v1 error envelope → `ApiError`.
 */
async function send(
  { method, path, body, token, signal, authRetry = true }: ApiRequest,
  session: ReturnType<typeof currentSession>,
): Promise<{ status: number; body: unknown }> {
  if (session && token) token = session.bearer(token);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Workshop-Platform": PLATFORM,
    "X-Workshop-App-Version": APP_VERSION,
    "X-Workshop-Session-Version": "2",
    ...deviceHeaders,
  };
  if (clientIdentity) headers["X-Workshop-Client"] = clientIdentity;
  if (token) headers.Authorization = `Bearer ${token}`;

  const init: RequestInit = { method, headers, credentials: "include" };
  if (body !== undefined) init.body = JSON.stringify(body);
  if (signal) init.signal = signal;
  const { res, text } = await readResponse(`${API_URL}${path}`, init, session?.signal);
  // Fetch implementations can still return a response after cancellation.
  session?.check();
  const parsed: unknown = text.length > 0 ? JSON.parse(text) : null;

  if (!res.ok) {
    if (res.status === 401 && token && authRetry && session) {
      const refreshedToken = await session.retryToken(token);
      if (refreshedToken) {
        return send(
          {
            method,
            path,
            body,
            token: refreshedToken,
            signal,
            authRetry: false,
          },
          session,
        );
      }
    }
    if (isApiError(parsed)) {
      throw new ApiError(parsed.code, parsed.error, res.status, parsed.details);
    }
    throw new ApiError("INTERNAL", `http ${res.status}`, res.status);
  }
  return { status: res.status, body: parsed };
}

/**
 * Unchecked: `T` is the caller's claim about the body, not verified. Prefer
 * `apiRequestParsed` with a schema for anything the app keeps (auth does).
 */
export async function apiRequest<T>(request: ApiRequest): Promise<T> {
  const { body } = await requestBody(request);
  return body as T;
}

/**
 * `apiRequest` that checks the 2xx body against `schema` and returns the
 * schema's output type, so no cast is involved. A body that doesn't match
 * throws `ApiResponseShapeError` (an `ApiError` carrying the 2xx status, so a
 * caller that treats only 401/404 as "signed out" keeps the credentials).
 * Error responses throw `ApiError` exactly as `apiRequest` does. A schema built
 * with `@workshop/shared/lenient` keeps the rest of a body with a bad row or
 * value in it; that is counted as `repaired_response`, once per response.
 *
 * `errorPath` replaces `path` in the shape error's details. Pass the route
 * pattern (`/v1/challenge-links/:token/join`) when the path carries a secret.
 */
export async function apiRequestParsed<Schema extends z.ZodType>({
  schema,
  errorPath,
  ...request
}: ApiRequest & { schema: Schema; errorPath?: string }): Promise<z.output<Schema>> {
  const { status, body } = await requestBody(request);
  const { result, repairs } = parseLeniently(schema, body);
  if (result.success && repairs > 0) recordClientDiagnostic("repaired_response", clientIdentity);
  if (!result.success) {
    recordClientDiagnostic("invalid_response", clientIdentity);
    throw new ApiResponseShapeError(errorPath ?? request.path, status, result.error.issues);
  }
  return result.data;
}
