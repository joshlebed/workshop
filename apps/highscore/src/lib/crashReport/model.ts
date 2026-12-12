// The rules of HighScore's crash recorder, kept pure so they are unit-tested
// (`model.test.ts`). The side effects live in `index.ts`.
//
// Two things are stored on the device (deviceCache: NSUserDefaults on iOS,
// synchronous, so a write finishes before a fatal error kills the app):
//
// - the launch state: did the last launch get as far as drawing its first
//   screen? A launch that started JS and never did is reported next time as
//   `incomplete_launch`, which is how a native crash after start looks from JS.
// - the queue of reports not yet accepted by the server, newest kept.

import type { ClientCrashReport } from "@workshop/shared";
import { CLIENT_CRASH_LIMITS, type ClientCrashKind } from "@workshop/shared/constants";

export const LAUNCH_STATE_KEY = "crash.launch-state";
export const QUEUE_KEY = "crash.queue";

export interface LaunchState {
  startedAt: string;
  /** Reached the first screen (AuthGate's first commit). */
  completed: boolean;
  /** A fatal error was already recorded for this launch: no `incomplete_launch` too. */
  fatalRecorded: boolean;
  /** Launches in a row, before this one, that never reached the first screen. */
  incompleteBefore: number;
}

export interface LaunchContext {
  now: string;
  osVersion: string | null;
  runtimeVersion: string | null;
  updateId: string | null;
  isEmbeddedLaunch: boolean | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseLaunchState(raw: string | null): LaunchState | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || typeof value.startedAt !== "string") return null;
    return {
      startedAt: value.startedAt,
      completed: value.completed === true,
      fatalRecorded: value.fatalRecorded === true,
      incompleteBefore:
        typeof value.incompleteBefore === "number" && value.incompleteBefore >= 0
          ? value.incompleteBefore
          : 0,
    };
  } catch {
    return null;
  }
}

/**
 * A new launch: the state to store now, and the report owed for the previous
 * launch if it never reached its first screen and recorded no fatal error.
 */
export function startLaunch(
  previous: LaunchState | null,
  ctx: LaunchContext,
): { state: LaunchState; report: ClientCrashReport | null } {
  const previousIncomplete = previous !== null && !previous.completed;
  const incompleteBefore = previousIncomplete ? previous.incompleteBefore + 1 : 0;
  const state: LaunchState = {
    startedAt: ctx.now,
    completed: false,
    fatalRecorded: false,
    incompleteBefore,
  };
  if (!previousIncomplete || previous.fatalRecorded) return { state, report: null };
  return {
    state,
    report: {
      kind: "incomplete_launch",
      occurredAt: previous.startedAt,
      osVersion: ctx.osVersion,
      runtimeVersion: ctx.runtimeVersion,
      updateId: ctx.updateId,
      isEmbeddedLaunch: ctx.isEmbeddedLaunch,
      consecutive: incompleteBefore,
    },
  };
}

export function completeLaunch(state: LaunchState): LaunchState {
  return { ...state, completed: true, incompleteBefore: 0 };
}

function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  return value.length > max ? value.slice(0, max) : value;
}

/** A report for a thrown value (anything can be thrown, not just an Error). */
export function errorReport(
  kind: Exclude<ClientCrashKind, "incomplete_launch">,
  error: unknown,
  ctx: LaunchContext,
  componentStack?: string | null,
): ClientCrashReport {
  const err = isRecord(error) ? error : null;
  return {
    kind,
    occurredAt: ctx.now,
    name: clip(err?.name, CLIENT_CRASH_LIMITS.name),
    message: clip(err ? err.message : String(error), CLIENT_CRASH_LIMITS.message),
    stack: clip(err?.stack, CLIENT_CRASH_LIMITS.stack),
    componentStack: clip(componentStack, CLIENT_CRASH_LIMITS.componentStack),
    osVersion: ctx.osVersion,
    runtimeVersion: ctx.runtimeVersion,
    updateId: ctx.updateId,
    isEmbeddedLaunch: ctx.isEmbeddedLaunch,
  };
}

export function parseQueue(raw: string | null): ClientCrashReport[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is ClientCrashReport =>
        isRecord(item) && typeof item.kind === "string" && typeof item.occurredAt === "string",
    );
  } catch {
    return [];
  }
}

/** Adds a report, keeping the newest `CLIENT_CRASH_LIMITS.batch`. */
export function enqueue(
  queue: ClientCrashReport[],
  report: ClientCrashReport,
): ClientCrashReport[] {
  return [...queue, report].slice(-CLIENT_CRASH_LIMITS.batch);
}

/** What is left after a send of `sent`: reports added meanwhile stay. */
export function withoutSent(
  queue: ClientCrashReport[],
  sent: ClientCrashReport[],
): ClientCrashReport[] {
  const key = (r: ClientCrashReport) => `${r.kind}|${r.occurredAt}|${r.message ?? ""}`;
  const gone = new Set(sent.map(key));
  return queue.filter((r) => !gone.has(key(r)));
}
