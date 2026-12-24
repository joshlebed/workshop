import { useSyncExternalStore } from "react";
import { useAuth } from "../hooks/useAuth";
import { canExperiment } from "./model";
import { clipboard, getSetting, subscribe } from "./preferences";
export function useExperiment() {
  const { user, status, impersonation } = useAuth();
  const owner = canExperiment(!!clipboard, !!user?.isAdmin, !!impersonation, status === "signed-in")
    ? user?.id
    : undefined;
  const setting = useSyncExternalStore(
    subscribe,
    () => (owner ? getSetting() : null),
    () => null,
  );
  return {
    owner,
    enabled: !!owner && setting === owner,
    paused: !!owner && setting === `paused/${owner}`,
  };
}
