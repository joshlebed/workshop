// Counter-only client diagnostics: `POST /v1/client/diagnostics`
// (apps/backend/src/routes/v1/client.ts). Monitoring: docs/recovery-runbook.md.
//
// To bound load and avoid loops, this skips `apiRequest` (no
// auth, no refresh, no retry), sends no cookies, coalesces every record into
// one send per flush window, stops after `MAX_SENDS` per app run, and turns
// itself off for the run after the first failed send. It sends only counters
// and fixed identity fields — never URLs, payloads or user data.

import {
  CLIENT_DIAGNOSTIC_MAX_COUNT,
  type ClientDiagnosticKind,
  type WorkshopClient,
} from "@workshop/shared/constants";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { API_URL } from "./config";

/** Records within this window share one send. */
const FLUSH_MS = 60_000;
/** Sends per app run; records past it are dropped. */
const MAX_SENDS = 3;

let counts: Partial<Record<ClientDiagnosticKind, number>> = {};
let pendingClient: WorkshopClient | null = null;
let scheduled = false;
let sends = 0;
let disabled = false;

/** Count one event. Cheap and synchronous; the send happens later, at most once per window. */
export function recordClientDiagnostic(
  kind: ClientDiagnosticKind,
  client: WorkshopClient | null,
): void {
  if (disabled || sends >= MAX_SENDS) return;
  counts[kind] = Math.min((counts[kind] ?? 0) + 1, CLIENT_DIAGNOSTIC_MAX_COUNT);
  if (client) pendingClient = client;
  if (!scheduled) {
    scheduled = true;
    setTimeout(flush, FLUSH_MS);
  }
}

function flush(): void {
  scheduled = false;
  const body = {
    client: pendingClient,
    platform: Platform.OS,
    appVersion: Constants.expoConfig?.version ?? null,
    counts,
  };
  counts = {};
  pendingClient = null;
  if (disabled) return;
  sends += 1;
  const off = () => {
    disabled = true;
  };
  try {
    // text/plain keeps a cross-origin browser send a simple request (no preflight).
    fetch(`${API_URL}/v1/client/diagnostics`, {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(body),
    }).then((res) => {
      if (!res.ok) off();
    }, off);
  } catch {
    off();
  }
}
