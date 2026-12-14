import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect } from "react";
import { Platform } from "react-native";
import {
  adminHistory,
  adminLinkParents,
  FEEDBACK_SPLIT_FROM,
  type Params,
  pushesAdminScreen,
} from "./adminHistory";

export function useAdminRoute() {
  const router = useRouter();
  const navigation = useNavigation();
  const stack = () => navigation.getState() ?? { routes: [], index: 0 };
  const raw = useLocalSearchParams();
  const params: Params = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => typeof value === "string"),
  );
  const go = useCallback(
    (changes: Params, replace = false) => {
      if (!navigation.isFocused()) return;
      const reset = "tab" in changes;
      const next = reset ? changes : { ...params, ...changes };
      if (replace || (Platform.OS !== "web" && !pushesAdminScreen(params, next))) {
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
    [navigation, params, router],
  );
  // Pop an in-app drill-down so Back doesn't visit two copies of its
  // parent. A deep link or refresh may have no matching history entry.
  const up = (fallback: Params) => {
    if (!navigation.isFocused()) return;
    const { routes, index } = stack();
    const previous = routes[index - 1];
    if (Platform.OS !== "web") {
      // Same pop as the interactive gesture, including shortcuts from Today.
      if (previous && previous.name === routes[index]?.name) return router.back();
    } else {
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
  const finishTool = (fallback: Params) => {
    if (!navigation.isFocused()) return;
    const { routes, index } = stack();
    const { toolDepth } = adminHistory(routes, index);
    if (Platform.OS !== "web" && toolDepth) return router.dismiss(toolDepth);
    go(fallback, true);
  };
  const close = () => {
    if (Platform.OS === "web") return router.dismissTo("/");
    const { routes, index } = stack();
    const { start } = adminHistory(routes, index);
    if (start > 0) return router.dismiss(index - start + 1);
    router.dismissTo("/");
  };
  return { params, go, up, finishTool, close };
}

// Install parents under a directly opened phone route without replaying
// push animations. Never rewrite existing in-app history (including Today
// shortcuts), or let an unfocused copy of Admin change the active stack.
export function useAdminLinkHistory(params: Params, width: number, enabled: boolean) {
  const navigation = useNavigation();
  useEffect(() => {
    if (Platform.OS === "web" || !enabled || !navigation.isFocused()) return;
    const state = navigation.getState();
    if (!state) return;
    const { routes, index } = state;
    const current = routes[index];
    if (!current || routes[index - 1]?.name === current.name) return;

    const parents = adminLinkParents(params, width >= FEEDBACK_SPLIT_FROM);
    if (index && !parents.length) return;
    const before = index ? routes.slice(0, index) : [{ name: "(tabs)" }];
    navigation.dispatch({
      type: "RESET",
      payload: {
        ...state,
        index: before.length + parents.length,
        routes: [
          ...before,
          ...parents.map((params) => ({ name: current.name, params })),
          ...routes.slice(index),
        ],
      },
    });
  }, [enabled, navigation, params, width]);
}
