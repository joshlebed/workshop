// HighScore's crash recorder. Rules in `model.ts`; the server side is
// `POST /v1/client/crash-report` (apps/backend/src/lib/clientCrashReports.ts).
//
// We had no way to see a crash: no crash SDK, and a crash before sign-in leaves
// no trace in the API log. This adds three signals, all OTA-safe (React
// Native's own `ErrorUtils` and `Settings`, no new native module):
//
// - `fatal`: the global JS error handler. The report is written to the device
//   first, then sent, and the app is let die (RN's own handler) once the send
//   returns or after `FATAL_SEND_WAIT_MS`.
// - `render`: the root layout's ErrorBoundary (`recordRenderError`).
// - `incomplete_launch`: the previous launch started JS but never reached
//   `markLaunchCompleted()` (AuthGate's first commit).
//
// iOS release builds only: web has its own console, and dev has the red box.
// Everything here swallows its own failures; a recorder that throws would be
// the crash.

import { ApiError, apiRequest } from "@workshop/api-client/api";
import type { ClientCrashReport } from "@workshop/shared";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
import { deviceCacheGet, deviceCacheSet } from "../deviceCache";
import {
  completeLaunch,
  enqueue,
  errorReport,
  LAUNCH_STATE_KEY,
  type LaunchContext,
  type LaunchState,
  parseLaunchState,
  parseQueue,
  QUEUE_KEY,
  startLaunch,
  withoutSent,
} from "./model";

const FATAL_SEND_WAIT_MS = 1500;
// `Settings.set` is an async native call: after a successful send, give the
// queue's "sent" write time to land before the app dies, or the next launch
// sends the same report again (seen on a simulator build, Dec 2026).
const FATAL_SETTLE_MS = 250;

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsShape {
  getGlobalHandler(): GlobalHandler;
  setGlobalHandler(handler: GlobalHandler): void;
}

const enabled = Platform.OS === "ios" && !__DEV__;

let installed = false;
let launchState: LaunchState | null = null;
let flushing: Promise<void> | null = null;
let handlingFatal = false;

function context(): LaunchContext {
  return {
    now: new Date().toISOString(),
    osVersion: String(Platform.Version),
    runtimeVersion: Updates.runtimeVersion ?? null,
    updateId: Updates.updateId ?? null,
    isEmbeddedLaunch:
      typeof Updates.isEmbeddedLaunch === "boolean" ? Updates.isEmbeddedLaunch : null,
  };
}

function saveLaunchState(state: LaunchState): void {
  launchState = state;
  deviceCacheSet(LAUNCH_STATE_KEY, JSON.stringify(state));
}

function record(report: ClientCrashReport): void {
  const queue = enqueue(parseQueue(deviceCacheGet(QUEUE_KEY)), report);
  deviceCacheSet(QUEUE_KEY, JSON.stringify(queue));
}

async function sendQueue(): Promise<void> {
  const queue = parseQueue(deviceCacheGet(QUEUE_KEY));
  if (queue.length === 0) return;
  try {
    await apiRequest<{ ok: boolean }>({
      method: "POST",
      path: "/v1/client/crash-report",
      body: { reports: queue },
    });
  } catch (error) {
    // A refused body will never be accepted: drop it. Anything else (offline,
    // rate limited, server down) stays for the next launch.
    if (!(error instanceof ApiError && error.status === 400)) return;
  }
  const left = withoutSent(parseQueue(deviceCacheGet(QUEUE_KEY)), queue);
  deviceCacheSet(QUEUE_KEY, JSON.stringify(left));
}

/** Send whatever is waiting. Safe to call any time; never throws. */
export function flushCrashReports(): Promise<void> {
  if (!enabled) return Promise.resolve();
  if (!flushing) {
    flushing = sendQueue()
      .catch(() => {})
      .finally(() => {
        flushing = null;
      });
  }
  return flushing;
}

function onFatal(error: unknown, previous: GlobalHandler): void {
  try {
    record(errorReport("fatal", error, context()));
    if (launchState) saveLaunchState({ ...launchState, fatalRecorded: true });
  } catch {
    // Recording is best effort.
  }
  const die = () => previous(error, true);
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const sent = flushCrashReports().then(() => delay(FATAL_SETTLE_MS));
  Promise.race([sent, delay(FATAL_SEND_WAIT_MS)]).then(die, die);
}

/** Call once, as early as possible (`install.ts` is the root layout's first import). */
export function installCrashReporter(): void {
  if (!enabled || installed) return;
  installed = true;
  try {
    const ctx = context();
    const { state, report } = startLaunch(parseLaunchState(deviceCacheGet(LAUNCH_STATE_KEY)), ctx);
    if (report) record(report);
    saveLaunchState(state);

    const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsShape }).ErrorUtils;
    if (!errorUtils) return;
    const previous = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((error, isFatal) => {
      if (isFatal && !handlingFatal) {
        handlingFatal = true;
        onFatal(error, previous);
        return;
      }
      previous(error, isFatal);
    });
  } catch {
    // Never let the recorder stop the app from starting.
  }
}

/** The launch reached its first screen. */
export function markLaunchCompleted(): void {
  if (!enabled || !launchState || launchState.completed) return;
  try {
    saveLaunchState(completeLaunch(launchState));
  } catch {
    // Best effort.
  }
}

/** An error the root ErrorBoundary caught (a broken screen, not a crash). */
export function recordRenderError(error: unknown, componentStack?: string | null): void {
  if (!enabled) return;
  try {
    record(errorReport("render", error, context(), componentStack));
  } catch {
    return;
  }
  void flushCrashReports();
}
