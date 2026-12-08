// Pokes v2 (docs/highscore-pokes-v2.md): one sender for row hands (home card
// and board) and the challenge menu, so both screens share the rules, the
// cache writes and the two sheets. The server decides poke vs challenge; this
// only gates on what the viewer already knows (no push here, out for today),
// sends, and writes the answer into every cache that shows it.
//
// Sheets never stack (root CLAUDE.md): a tap in the menu by a sender without
// push closes the menu, opens the push sheet from the menu's `onClosed`, and
// the iOS dialog / Settings runs from the push sheet's `onClosed`.

import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  ChallengeCandidatesResponse,
  GameLeaderboardResponse,
  GamesResponse,
} from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { getPermissionStatus } from "../../lib/pushNotifications";
import { ensurePushRegistered } from "../../lib/pushRegistration";
import { useToast } from "../../theme";
import { challengeCandidatesKey, createChallengeLink } from "../api/challenges";
import { sendGameNudge } from "../api/games";
import { ChallengeMenuSheet, type ChallengeMenuTarget } from "../components/ChallengeMenuSheet";
import { PushForPokesSheet } from "../components/PushForPokesSheet";
import {
  applyNudgeSentToCandidates,
  applyNudgeSentToGames,
  challengeShareText,
  friendName,
  nudgeRefusalMessageV2,
  nudgeSentMessage,
  OUT_OF_POKES_MESSAGE,
  OUT_OF_POKES_TOAST_MS,
  outOfPokesToastDue,
  pokeBlockedMessage,
  withNudgeSent,
} from "../lib/nudges";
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
  /** `${gameId}:${userId}` keys with a send in flight. */
  isSending: (gameId: string, userId: string) => boolean;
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
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [sending, setSending] = useState<ReadonlySet<string>>(() => new Set());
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

  const refresh = useCallback(
    (gameId: string, periodKey: string) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(periodKey) });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.games.leaderboard(gameId, periodKey),
      });
      void queryClient.invalidateQueries({ queryKey: challengeCandidatesKey(gameId, periodKey) });
    },
    [queryClient],
  );

  const deliver = async (target: PokeTarget, fromMenu: boolean) => {
    const { gameId, periodKey, userId, name } = target;
    const key = sendKey(gameId, userId);
    setSending((s) => new Set(s).add(key));
    try {
      const res = await sendGameNudge(gameId, { userId, periodKey }, token);
      haptics.medium();
      queryClient.setQueryData<GamesResponse>(queryKeys.games.mine(periodKey), (list) =>
        applyNudgeSentToGames(list, gameId, userId, res.nudges, res.kind),
      );
      queryClient.setQueryData<GameLeaderboardResponse>(
        queryKeys.games.leaderboard(gameId, periodKey),
        (board) =>
          board?.nudges
            ? { ...board, nudges: withNudgeSent(board.nudges, userId, res.nudges, res.kind) }
            : board,
      );
      queryClient.setQueryData<ChallengeCandidatesResponse>(
        challengeCandidatesKey(gameId, periodKey),
        (menu) => applyNudgeSentToCandidates(menu, userId, res.nudges),
      );
      showToast({ message: nudgeSentMessage(name, res), tone: "success" });
    } catch (e) {
      const reason =
        e instanceof ApiError ? (e.details as { reason?: unknown } | undefined)?.reason : null;
      if (reason === "sender_unreachable") {
        // This device's token is gone server-side: ask again, as for a first send.
        setCanSend(false);
        void askForPush(target, fromMenu);
        return;
      }
      if (reason === "daily_limit") {
        toastOutOfPokes();
      } else {
        showToast({
          message: nudgeRefusalMessageV2(reason, errorMessage(e, "Couldn't send that")),
          tone: reason === "already_nudged" ? "default" : "danger",
        });
      }
      refresh(gameId, periodKey);
    } finally {
      setSending((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  };

  // No push on this device yet. Web (and a binary without push) can never
  // send: today's toast. Already granted: register quietly and send. Else the
  // sheet, after the menu has closed when the tap came from it.
  const askForPush = async (target: PokeTarget, fromMenu: boolean) => {
    const permission = await getPermissionStatus().catch(() => "unsupported" as const);
    if (permission === "unsupported") {
      showToast({
        message: pokeBlockedMessage(Platform.OS === "web" ? "unsupported" : "outdated"),
      });
      return;
    }
    if (permission === "granted") {
      await registerThenSend(target, fromMenu, false);
      return;
    }
    const ask: PushAsk = { target, permission, fromMenu };
    if (fromMenu && menuVisibleRef.current) {
      afterMenuClosed.current = () => {
        setPushAsk(ask);
        setPushVisible(true);
      };
      setMenuVisible(false);
      return;
    }
    setPushAsk(ask);
    setPushVisible(true);
  };

  const registerThenSend = async (target: PokeTarget, fromMenu: boolean, reopenMenu: boolean) => {
    if (!token || !user) return;
    const readiness = await ensurePushRegistered(token, user.id, "poke");
    if (readiness !== "ready") {
      const why = readiness === "unsupported" && Platform.OS !== "web" ? "outdated" : readiness;
      showToast({ message: pokeBlockedMessage(why) });
      return;
    }
    setCanSend(true);
    if (reopenMenu) setMenuVisible(true);
    await deliver(target, fromMenu);
  };

  const send = (target: PokeTarget, allowance: PokeAllowance | null | undefined) => {
    if (!allowance) return;
    const fromMenu = menuVisibleRef.current;
    if (!allowance.canSend) {
      void askForPush(target, fromMenu);
      return;
    }
    if (allowance.remaining !== null && allowance.remaining <= 0) {
      toastOutOfPokes();
      return;
    }
    void deliver(target, fromMenu);
  };

  // The menu's link icon: mint, then share (native) or copy (web).
  const shareLink = async (target: ChallengeMenuTarget) => {
    const key = `${target.gameId}:${target.periodKey}`;
    if (linkPendingFor) return;
    setLinkPendingFor(key);
    try {
      const { url } = await createChallengeLink(target.gameId, target.periodKey, token);
      prewarmGameShareCard(url);
      const result = await shareOrCopyLink(
        challengeShareText({ gameTitle: target.gameTitle, url, score: target.score }),
      );
      if (result === "copied") showToast({ message: "Challenge link copied", tone: "success" });
      else if (result === "failed") showToast({ message: "Couldn't copy", tone: "danger" });
    } catch (e) {
      showToast({ message: errorMessage(e, "Couldn't make a link"), tone: "danger" });
    } finally {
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
    void registerThenSend(ask.target, ask.fromMenu, ask.fromMenu);
  };

  const sheets = (
    <>
      <ChallengeMenuSheet
        visible={menuVisible}
        target={menu}
        token={token}
        sendingIds={
          new Set(
            [...sending]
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
    isSending: (gameId, userId) => sending.has(sendKey(gameId, userId)),
    openMenu: (target) => {
      setMenu(target);
      setMenuVisible(true);
    },
    sheets,
  };
}
