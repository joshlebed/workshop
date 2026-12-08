import { apiRequest } from "@workshop/api-client/api";
import type { PushPromptStage, PushPromptTrigger } from "@workshop/shared/constants";

/**
 * A structured snapshot of what `useShareIntent()` handed us, sent to the
 * server so the iOS share-extension payload shape is debuggable without a
 * Mac/device debugger (the extension is native — never exercised by CI or
 * web). Mirrors Workshop's `src/api/telemetry.ts`; both post to the same
 * log-only `POST /v1/telemetry/share-intent`. Fire-and-forget — telemetry
 * must never affect the user-facing share flow.
 */
export interface ShareIntentTelemetry {
  source?: string;
  type?: string | null;
  hasWebUrl: boolean;
  webUrlLen: number;
  hasText: boolean;
  textLen: number;
  textPreview?: string;
  webUrlPreview?: string;
  fileCount?: number;
  metaKeys?: string[];
  runtimeVersion?: string | null;
  updateId?: string | null;
}

export async function reportShareIntent(
  snapshot: ShareIntentTelemetry,
  token: string | null,
): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>({
      method: "POST",
      path: "/v1/telemetry/share-intent",
      body: snapshot,
      token,
    });
  } catch {
    // Telemetry must never affect the user-facing flow.
  }
}

/**
 * One stage of the push-permission funnel (`POST /v1/telemetry/push-prompt`):
 * the admin dashboard's "Push permission funnel". Fire-and-forget like the
 * share-intent report.
 */
export async function reportPushPrompt(
  token: string | null,
  stage: PushPromptStage,
  trigger: PushPromptTrigger,
): Promise<void> {
  if (!token) return;
  try {
    await apiRequest<{ ok: boolean }>({
      method: "POST",
      path: "/v1/telemetry/push-prompt",
      body: { stage, trigger },
      token,
    });
  } catch {
    // Telemetry must never affect the user-facing flow.
  }
}

/** Home-screen widget events (spike 9). Mirrors `widgetTelemetrySchema` on the backend. */
export interface WidgetTelemetry {
  event:
    | "card_shown"
    | "card_dismissed"
    | "howto_opened"
    | "snapshot_write"
    | "widget_tap"
    | "widget_seen";
  source?: string;
  family?: string;
  gameId?: string;
  writes?: number;
  gameCount?: number;
  playedCount?: number;
  runtimeVersion?: string | null;
  updateId?: string | null;
}

/** Log-only `POST /v1/telemetry/widget` (CloudWatch filter `client_widget`). Fire-and-forget. */
export async function reportWidgetEvent(
  event: WidgetTelemetry,
  token: string | null,
): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>({
      method: "POST",
      path: "/v1/telemetry/widget",
      body: event,
      token,
    });
  } catch {
    // Telemetry must never affect the user-facing flow.
  }
}
