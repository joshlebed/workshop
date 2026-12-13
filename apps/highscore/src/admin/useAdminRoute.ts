import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback } from "react";
import { Platform } from "react-native";

type Params = Partial<
  Record<
    | "tab"
    | "user"
    | "view"
    | "range"
    | "player"
    | "day"
    | "sort"
    | "order"
    | "mode"
    | "feedbackId"
    | "filter"
    | "task"
    | "topic"
    | "work"
    | "match"
    | "panel"
    | "ids"
    | "q",
    string
  >
>;

// Push destinations on web so Expo owns browser history, including deep links.
// Typing and default selections replace the current entry. Native stays in one screen.
export function useAdminRoute() {
  const router = useRouter();
  const navigation = useNavigation();
  const raw = useLocalSearchParams();
  const params: Params = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => typeof value === "string"),
  );
  const go = useCallback(
    (changes: Params, replace = false) => {
      const reset = "tab" in changes;
      const next = reset ? changes : { ...params, ...changes };
      if (Platform.OS !== "web" || replace) {
        router.setParams(
          reset
            ? { ...Object.fromEntries(Object.keys(params).map((k) => [k, undefined])), ...changes }
            : changes,
        );
        return;
      }
      const clean: Record<string, string> = {};
      for (const [key, value] of Object.entries(next))
        if (typeof value === "string" && value) clean[key] = value;
      if (Object.keys({ ...params, ...clean }).every((k) => params[k as keyof Params] === clean[k]))
        return;
      router.push({ pathname: "/admin", params: clean });
    },
    [params, router],
  );
  // Pop an in-app drill-down so Back doesn't visit two copies of its
  // parent. A deep link or refresh may have no matching history entry.
  const up = (fallback: Params) => {
    if (Platform.OS === "web") {
      const { routes, index } = navigation.getState() ?? { routes: [], index: 0 };
      const previous = routes[index - 1];
      if (
        previous?.name === routes[index]?.name &&
        previous?.params &&
        "tab" in previous.params &&
        previous.params.tab === params.tab &&
        // The thread's back arrow leads to the list even after Next or a completed tool.
        !(
          "feedbackId" in fallback &&
          !fallback.feedbackId &&
          ("feedbackId" in previous.params || "panel" in previous.params)
        )
      ) {
        router.back();
        return;
      }
    }
    go(fallback, true);
  };
  return { params, go, up };
}
