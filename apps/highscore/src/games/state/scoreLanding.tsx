// The posted score the player has not been taken to yet (`lib/scoreLanding.ts`).
// It outlives the screen that posted: "Add score" closes on the tap, and the
// Games home it returns to does the scrolling.
import { useIsFocused } from "expo-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Platform } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import type { PendingScore } from "../lib/pendingScores";
import { endedLanding, type ScoreLanding, scoreLanding } from "../lib/scoreLanding";
import { useGamesRuntime } from "../runtime";

interface LandingRequests {
  request: (write: PendingScore) => void;
  /** The server stored it, under this game. */
  saved: (scope: string, gameId: string) => void;
  /** The write failed: there is no score to show. */
  failed: (scope: string) => void;
  clear: (landing: ScoreLanding) => void;
}

const RequestsContext = createContext<LandingRequests | null>(null);
const LandingContext = createContext<ScoreLanding | null>(null);

export function ScoreLandingProvider({ children }: { children: ReactNode }) {
  const [landing, setLanding] = useState<ScoreLanding | null>(null);
  const requests = useMemo<LandingRequests>(
    () => ({
      request: (write) => setLanding(scoreLanding(write, Date.now())),
      saved: (scope, gameId) =>
        setLanding((l) => (l?.scope === scope ? { ...l, gameId, saved: true } : l)),
      failed: (scope) => setLanding((l) => (l?.scope === scope ? null : l)),
      clear: (done) => setLanding((l) => endedLanding(l, done)),
    }),
    [],
  );
  return (
    <RequestsContext.Provider value={requests}>
      <LandingContext.Provider value={landing}>{children}</LandingContext.Provider>
    </RequestsContext.Provider>
  );
}

export function useScoreLandingRequests(): LandingRequests {
  const value = useContext(RequestsContext);
  if (!value) throw new Error("useScoreLandingRequests must be used inside ScoreLandingProvider");
  return value;
}

/**
 * The landing for the screen in front, if any: covered screens stay mounted
 * and must not use it up. `arrive` says it was scrolled to, so it ends when
 * the player leaves, and whether to animate: only when they posted from this
 * screen. Arriving on it, or with reduced motion on, it opens in place.
 * `end` when it is settled; spread `userScroll` on the list so the player's
 * own scrolling ends it too.
 */
export function useScoreLanding() {
  const landing = useContext(LandingContext);
  const { clear } = useScoreLandingRequests();
  const current = useRef(landing);
  current.current = landing;
  const arrived = useRef<string | null>(null);
  const { user } = useGamesRuntime();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  const focusedAt = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!focused) return;
    focusedAt.current = Date.now();
    return () => {
      focusedAt.current = Number.POSITIVE_INFINITY;
      const left = current.current;
      if (left && arrived.current === left.scope) clear(left);
      arrived.current = null;
    };
  }, [focused, clear]);
  const arrive = useCallback(
    (l: ScoreLanding) => {
      arrived.current = l.scope;
      return !reduced && focusedAt.current < l.requestedAt;
    },
    [reduced],
  );
  const mine = focused && landing?.write.viewer.id === user?.id ? landing : null;
  const release = () => mine && clear(mine);
  // The web list has no drag event for a wheel or trackpad.
  const userScroll = {
    onScrollBeginDrag: release,
    ...(Platform.OS === "web" ? { onTouchMove: release, onWheel: release } : {}),
  };
  return { landing: mine, arrive, end: clear, userScroll };
}
