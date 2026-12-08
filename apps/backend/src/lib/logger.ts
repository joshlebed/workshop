import { getConfig } from "./config.js";

type Level = "debug" | "info" | "warn" | "error";

const levelOrder: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

function shouldLog(level: Level): boolean {
  const cfg = getConfig();
  return levelOrder[level] >= levelOrder[cfg.logLevel];
}

function serialize(level: Level, msg: string, fields?: Record<string, unknown>) {
  const entry: Record<string, unknown> = {
    level,
    msg,
    ts: new Date().toISOString(),
    ...fields,
  };
  if (fields?.error instanceof Error) {
    const err = fields.error;
    entry.error = {
      name: err.name,
      message: err.message,
      stack: err.stack,
    };
  }
  return JSON.stringify(entry);
}

export type LogObserver = (level: Level, msg: string, fields?: Record<string, unknown>) => void;

// One listener for warnings and errors (lib/logAlerts.ts). A setter, not an
// import, because that module logs too.
let observer: LogObserver | null = null;

export function setLogObserver(next: LogObserver | null): void {
  observer = next;
}

function emit(level: Level, msg: string, fields?: Record<string, unknown>) {
  if (observer && (level === "warn" || level === "error")) {
    try {
      observer(level, msg, fields);
    } catch {
      // Watching the log must never stop a line being written.
    }
  }
  if (!shouldLog(level)) return;
  const line = serialize(level, msg, fields);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>) => emit("debug", msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => emit("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => emit("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => emit("error", msg, fields),
};
