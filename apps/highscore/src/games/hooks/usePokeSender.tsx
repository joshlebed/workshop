// Pokes v2 (docs/highscore-pokes-v2.md): one sender for row hands (home card
// and board) and the challenge menu, so both screens share the rules, the
// cache writes and the two sheets. The server decides poke vs challenge; this
// only gates on what the viewer already knows (no push here, out for today),
// and sends. Sends are optimistic, and how is `lib/pendingNudges.ts`: a send
// is a mutation, a pending one shows as sent everywhere, and only the server's
// answer is ever written to a cache. Nothing here writes or undoes a guess.
//
// Sheets never stack (root CLAUDE.md): a tap in the menu by a sender without
// push closes the menu, opens the push sheet from the menu's `onClosed`, and
// the iOS dialog / Settings runs from the push sheet's `onClosed`.
//
// One send per friend at a time (`createSendGuard`, checked synchronously, so
// a fast double tap sends once), never while an admin is impersonating (the
// device's push token is the admin's), and every failure toasts and leaves
// the menu open and the hand idle. Only the push setup shows a spinner.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  ChallengeCandidatesResponse,
  GameLeaderboardResponse,
  GamesResponse,
} from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useAuth } from "../../hooks/useAuth";
import { getPermissionStatus, isPushSupported } from "../../lib/pushNotifications";
import { ensurePushRegistered, type PushReadiness } from "../../lib/pushRegistration";
import { useToast } from "../../theme";
import { challengeCandidatesKey, createChallengeLink } from "../api/challenges";
import { sendGameNudge } from "../api/games";
import { ChallengeMenuSheet, type ChallengeMenuTarget } from "../components/ChallengeMenuSheet";
import { PushForPokesSheet } from "../components/PushForPokesSheet";
import { localDateKey } from "../lib/gameDate";
import {
  challengeShareText,
  createSendGuard,
  friendName,
  gamesDaysStaleAfterSend,
  guessNudgeKind,
  IMPERSONATING_POKE_MESSAGE,
  nudgeRefusalMessageV2,
  nudgeSentMessage,
  OUT_OF_POKES_MESSAGE,
  OUT_OF_POKES_TOAST_MS,
  outOfPokesToastDue,
  POKE_SEND_FAILED_MESSAGE,
  pokeBlockedMessage,
  pokePushBlockReason,
} from "../lib/nudges";
import { type NudgeSend, nudgeMutationOptions, nudgeRefusalReason } from "../lib/pendingNudges";
import { prewarmGameShareCard } from "../lib/prewarmShareCard";
import { shareOrCopyLink } from "../lib/share";
import { useGamesRuntime } from "../runtime";

export interface PokeTarget {
  gameId: string;
  periodKey: string;
  userId: string;
  /** For the toast ("You poked {name}"). */
  name: string;
}

/** What the surface that was tapped knows about the viewer's allowance. */
export interface PokeAllowance {
  remaining: number | null;
  canSend: boolean;
}

type PushAsk = { target: PokeTarget; permission: "denied" | "undetermined"; fromMenu: boolean };

export interface PokeSender {
  /** Send a poke (row hand) or challenge (menu row). */
  send: (target: PokeTarget, allowance: PokeAllowance | null | undefined) => void;
  /**
   * This device is getting ready to send to that friend (push setup): the
   * hand's spinner. A send itself shows as sent at once, through the data.
   */
  isSettingUp: (gameId: string, userId: string) => boolean;
  /**
   * The challenge menu. Its link icon is the only place a challenge link is
   * made (minted, then the share sheet on native or the clipboard on web).
   */
  openMenu: (target: ChallengeMenuTarget) => void;
  /** Mount once, anywhere in the screen. */
  sheets: ReactNode;
}

const sendKey = (gameId: string, userId: string) => `${gameId}:${userId}`;

export function usePokeSender(): PokeSender {
  const { token, user } = useGamesRuntime();
  const { impersonation } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { mutateAsync: sendNudge } = useMutation(
    nudgeMutationOptions(queryClient, ({ gameId, periodKey, userId }) =>
      sendGameNudge(gameId, { userId, periodKey }, token),
    ),
  );
  const [settingUp, setSettingUp] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<ChallengeMenuTarget | null>(null);
  const [menuVisible, setMenuVisibleState] = useState(false);
  // Read by async sends, which outlive the render that started them.
  const menuVisibleRef = useRef(false);
  const setMenuVisible = (v: boolean) => {
    menuVisibleRef.current = v;
    setMenuVisibleState(v);
  };
  const [pushAsk, setPushAsk] = useState<PushAsk | null>(null);
  const [pushVisible, setPushVisible] = useState(false);
  const [linkPendingFor, setLinkPendingFor] = useState<string | null>(null);
  // Synchronous: a second tap in the same frame sees the first.
  const linkBusy = useRef(false);
  const guardRef = useRef<ReturnType<typeof createSendGuard> | null>(null);
  guardRef.current ??= createSendGuard();
  const guard = guardRef.current;
  const afterMenuClosed = useRef<(() => void) | null>(null);
  // One out-of-pokes toast at a time: taps while it shows add none.
  const outToastAt = useRef<number | null>(null);
  const toastOutOfPokes = () => {
    const now = Date.now();
    if (!outOfPokesToastDue(outToastAt.current, now)) return;
    outToastAt.current = now;
    showToast({ message: OUT_OF_POKES_MESSAGE, durationMs: OUT_OF_POKES_TOAST_MS });
  };
  const pushAnswer = useRef<"act" | "not_now" | null>(null);

  const setCanSend = useCallback(
    (canSend: boolean) => {
      queryClient.setQueriesData<GamesResponse>({ queryKey: ["games", "mine"] }, (list) =>
        list?.nudges ? { ...list, nudges: { ...list.nudges, canSend } } : list,
      );
      queryClient.setQueriesData<GameLeaderboardResponse>(
        { queryKey: ["games", "leaderboard"] },
        (board) => (board?.nudges ? { ...board, nudges: { ...board.nudges, canSend } } : board),
      );
      queryClient.setQueriesData<ChallengeCandidatesResponse>(
        { queryKey: ["games", "challenge-candidates"] },
        (menu) => (menu ? { ...menu, allowance: { ...menu.allowance, canSend } } : menu),
      );
    },
    [queryClient],
  );

  // The home's allowance rides on today's list; a send from another day's
  // board leaves it stale.
  const refreshToday = useCallback(
    (periodKey: string) => {
      for (const day of gamesDaysStaleAfterSend(periodKey, localDateKey())) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(day) });
      }
    },
    [queryClient],
  );

  const refresh = useCallback(
    (gameId: string, periodKey: string) => {
      refreshToday(periodKey);
      void queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(periodKey) });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.games.leaderboard(gameId, periodKey),
      });
      void queryClient.invalidateQueries({ queryKey: challengeCandidatesKey(gameId, periodKey) });
    },
    [queryClient, refreshToday],
  );

  // The hand's spinner while this device gets ready to send (the OS
  // permission read, the token post). A send itself never shows one.
  const whileSettingUp = async (key: string, setup: () => Promise<boolean>): Promise<boolean> => {
    setSettingUp((s) => new Set(s).add(key));
    try {
      return await setup();
    } finally {
      setSettingUp((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  };

  // One send, start to finish, under the guard (false = one is already
  // running for that friend). `setup` makes this device able to send first
  // and answers whether it can; null = it already can.
  const start = (target: PokeTarget, fromMenu: boolean, setup: (() => Promise<boolean>) | null) => {
    const key = sendKey(target.gameId, target.userId);
    return guard.run(key, async () => {
      if (setup && !(await whileSettingUp(key, setup))) return;
      const kind = guessNudgeKind(fromMenu);
      // Optimistic: said and felt on the tap. The hand lights because the
      // send is pending (`lib/pendingNudges.ts`), not because of anything here.
      haptics.medium();
      showToast({
        message: nudgeSentMessage(target.name, { kind }),
        icon: "poke",
        tone: "success",
      });
      if ((await deliver(target, kind)) !== "needs_push") return;
      // This device's token is gone server-side: ask as for a first send,
      // then try once more.
      if (!(await whileSettingUp(key, () => askForPush(target, fromMenu)))) return;
      if ((await deliver(target, kind)) === "needs_push") {
        showToast({ message: POKE_SEND_FAILED_MESSAGE, tone: "danger" });
      }
    });
  };

  // The request. While it is out the send is pending, which is what every
  // screen shows; a refusal ends that, so here it only has to say why.
  const deliver = async (
    target: PokeTarget,
    kind: NudgeSend["kind"],
  ): Promise<"done" | "needs_push"> => {
    const { gameId, periodKey, userId } = target;
    try {
      await sendNudge({ gameId, periodKey, userId, kind });
      refreshToday(periodKey);
    } catch (e) {
      const reason = nudgeRefusalReason(e);
      if (reason === "sender_unreachable") {
        setCanSend(false);
        return "needs_push";
      }
      // `already_nudged` (sent from another device) is what the toast already said.
      if (reason === "daily_limit") toastOutOfPokes();
      else if (reason !== "already_nudged") {
        showToast({
          message: nudgeRefusalMessageV2(reason, errorMessage(e, POKE_SEND_FAILED_MESSAGE)),
          tone: "danger",
        });
      }
      refresh(gameId, periodKey);
    }
    return "done";
  };

  const toastBlocked = (readiness: Exclude<PushReadiness, "ready">) => {
    const why = pokePushBlockReason(readiness, {
      os: Platform.OS,
      pushSupported: isPushSupported(),
    });
    showToast({
      message: pokeBlockedMessage(why),
      tone: why === "failed" ? "danger" : "default",
    });
  };

  // No push on this device yet; true = it can send now. Web (and a binary
  // without push) never can: today's toast. Already granted: register
  // quietly. Else the sheet (after the menu has closed when the tap came from
  // it), whose answer starts the send again.
  const askForPush = async (target: PokeTarget, fromMenu: boolean): Promise<boolean> => {
    const permission = await getPermissionStatus().catch(() => "unsupported" as const);
    if (permission === "unsupported") {
      toastBlocked("unsupported");
      return false;
    }
    if (permission === "granted") return registerForPush(false);
    const ask: PushAsk = { target, permission, fromMenu };
    const openSheet = () => {
      setPushAsk(ask);
      setPushVisible(true);
    };
    if (fromMenu && menuVisibleRef.current) {
      afterMenuClosed.current = openSheet;
      setMenuVisible(false);
    } else {
      openSheet();
    }
    return false;
  };

  // Registers this device's push token; true = it can send now.
  const registerForPush = async (reopenMenu: boolean): Promise<boolean> => {
    if (!token || !user) return false;
    try {
      const readiness = await ensurePushRegistered(token, user.id, "poke");
      if (readiness !== "ready") {
        toastBlocked(readiness);
        return false;
      }
      setCanSend(true);
      return true;
    } catch (e) {
      // The token post failed (offline, a server error): nothing was sent.
      showToast({ message: errorMessage(e, POKE_SEND_FAILED_MESSAGE), tone: "danger" });
      return false;
    } finally {
      if (reopenMenu) setMenuVisible(true);
    }
  };

  const send = (target: PokeTarget, allowance: PokeAllowance | null | undefined) => {
    if (!allowance) return;
    // This device's token is the admin's: never registered or used for the
    // account being viewed.
    if (impersonation) {
      showToast({ message: IMPERSONATING_POKE_MESSAGE });
      return;
    }
    const fromMenu = menuVisibleRef.current;
    if (!allowance.canSend) {
      start(target, fromMenu, () => askForPush(target, fromMenu));
      return;
    }
    if (allowance.remaining !== null && allowance.remaining <= 0) {
      toastOutOfPokes();
      return;
    }
    start(target, fromMenu, null);
  };

  // The menu's link icon: mint, then share (native) or copy (web).
  const shareLink = async (target: ChallengeMenuTarget) => {
    const key = `${target.gameId}:${target.periodKey}`;
    if (linkBusy.current) return;
    linkBusy.current = true;
    setLinkPendingFor(key);
    try {
      const res = await createChallengeLink(target.gameId, target.periodKey, token);
      const { url } = res;
      prewarmGameShareCard(url, res.cardImageUrl);
      const result = await shareOrCopyLink(
        challengeShareText({ gameTitle: target.gameTitle, url, score: target.score }),
      );
      if (result === "copied")
        showToast({ message: "Challenge link copied", tone: "success", icon: "copy" });
      else if (result === "failed") showToast({ message: "Couldn't copy", tone: "danger" });
    } catch (e) {
      showToast({ message: errorMessage(e, "Couldn't make a link"), tone: "danger" });
    } finally {
      linkBusy.current = false;
      setLinkPendingFor(null);
    }
  };

  const onMenuClosed = () => {
    const next = afterMenuClosed.current;
    afterMenuClosed.current = null;
    next?.();
  };

  const onPushClosed = () => {
    const answer = pushAnswer.current;
    pushAnswer.current = null;
    const ask = pushAsk;
    if (answer !== "act" || !ask) return;
    if (ask.permission === "denied") {
      void Linking.openSettings().catch(() => {});
      return;
    }
    start(ask.target, ask.fromMenu, () => registerForPush(ask.fromMenu));
  };

  const sheets = (
    <>
      <ChallengeMenuSheet
        visible={menuVisible}
        target={menu}
        token={token}
        settingUpIds={
          new Set(
            [...settingUp]
              .filter((k) => menu && k.startsWith(`${menu.gameId}:`))
              .map((k) => k.slice(k.indexOf(":") + 1)),
          )
        }
        linkPending={!!menu && linkPendingFor === `${menu.gameId}:${menu.periodKey}`}
        onSend={(c, allowance) => {
          if (!menu) return;
          send(
            {
              gameId: menu.gameId,
              periodKey: menu.periodKey,
              userId: c.id,
              name: friendName(c.displayName),
            },
            allowance,
          );
        }}
        onShareLink={() => menu && void shareLink(menu)}
        onRequestClose={() => setMenuVisible(false)}
        onClosed={onMenuClosed}
      />
      <PushForPokesSheet
        visible={pushVisible}
        permission={pushAsk?.permission ?? "undetermined"}
        onAct={() => {
          pushAnswer.current = "act";
          setPushVisible(false);
        }}
        onNotNow={() => {
          pushAnswer.current = "not_now";
          setPushVisible(false);
        }}
        onClosed={onPushClosed}
      />
    </>
  );

  return {
    send,
    isSettingUp: (gameId, userId) => settingUp.has(sendKey(gameId, userId)),
    openMenu: (target) => {
      setMenu(target);
      setMenuVisible(true);
    },
    sheets,
  };
}
