import { requireOptionalNativeModule } from "expo";

import { Platform } from "react-native";

import { deviceCacheGet, deviceCacheRemove, deviceCacheSet } from "../lib/deviceCache";

type Read = { revision?: number; text?: string; unavailable?: boolean };
type Clipboard = {
  revision(): Promise<number>;
  readChanged(previous: number | null): Promise<Read>;
};

// Older OTA recipients do not have this module. Resolving it never touches UIKit.
export const clipboard =
  Platform.OS === "ios" ? requireOptionalNativeModule<Clipboard>("ScoreClipboard") : null;
const pref = "score-suggestions";
const history = "score-suggestions.history";
const listeners = new Set<() => void>();
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  for (const listener of listeners) listener();
}

export function getSetting() {
  return deviceCacheGet(pref);
}
let lastRevision: number | null = null;
export function clearExperiment() {
  if (!clipboard) return;
  deviceCacheRemove(pref);
  deviceCacheRemove(history);
  lastRevision = null;
  notify();
}

export async function enable(owner: string) {
  if (!clipboard) return;
  const revision = await clipboard.revision();
  lastRevision = revision;
  deviceCacheSet(pref, owner);
  notify();
}

export async function checkCopy(owner: string) {
  if (!clipboard || deviceCacheGet(pref) !== owner) return;
  const result = await clipboard.readChanged(lastRevision);
  if (deviceCacheGet(pref) !== owner) return;
  if (result.revision !== undefined) lastRevision = result.revision;
  if (result.unavailable) {
    deviceCacheSet(pref, `paused/${owner}`);
    notify();
  }
  return result;
}

// Only recognized puzzle IDs, never copied text or a digest of it.
export function seen(key: string) {
  return deviceCacheGet(history)?.split("\n").includes(key) ?? false;
}
export function remember(key: string) {
  const previous = deviceCacheGet(history)?.split("\n") ?? [];
  deviceCacheSet(history, [key, ...previous].slice(0, 80).join("\n"));
}
