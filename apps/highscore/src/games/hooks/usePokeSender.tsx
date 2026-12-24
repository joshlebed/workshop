// One sender for pokes and challenges: row hands (home card
// and board) and the challenge menu, so both screens share the rules, the
// cache writes and the menu sheet. The server decides poke vs challenge; this
// only holds a send the viewer already knows is spent (out for today), and
// sends. Sends are optimistic, and how is `lib/pendingNudges.ts`: a send
// is a mutation, a pending one shows as sent everywhere, and only the server's
// answer is ever written to a cache. Nothing here writes or undoes a guess.
//
// **A send never waits on this device's notifications.** It goes out on the
// first tap whether or not the sender was ever asked, said no, has a token, or
// is on the web: no permission read, no token post, no sheet, no spinner
// (until Dec 2026 a sender without push got a "Pokes go both ways" sheet
// first). Notifications are the recipient's choice; the invitation to turn
// them on lives in the inbox (`components/PokeAlertsInvite.tsx`), never here.
// `canSend` on the server's allowance is for apps on older JS and is not read.
//
// One send per friend at a time (`createSendGuard`, checked synchronously, so
// a fast double tap sends once), never while an admin is impersonating (it
// would go out under the player's name), and every failure toasts and leaves
// the menu open and the hand idle.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { haptics } from "@workshop/ui";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { useAuth } from "../../hooks/useAuth";
import { useToast } from "../../theme";
import { challengeCandidatesKey, createChallengeLink } from "../api/challenges";
import { sendGameNudge } from "../api/games";
import { ChallengeMenuSheet, type ChallengeMenuTarget } from "../components/ChallengeMenuSheet";
import { localDateKey } from "../lib/gameDate";
import {
  challengeShareText,
  createSendGuard,
  friendName,
  gamesDaysStaleAfterSend,
  guessNudgeKind,
  IMPERSONATING_POKE_MESSAGE,
  nudgeRefusalMessage,
  nudgeSentMessage,
  OUT_OF_POKES_MESSAGE,
  OUT_OF_POKES_TOAST_MS,
  outOfPokesToastDue,
  POKE_SEND_FAILED_MESSAGE,
} from "../lib/nudges";
import { type NudgeSend, nudgeMutationOptions, nudgeRefusalReason } from "../lib/pendingNudges";
import { prewarmGameShareCard } from "../lib/prewarmShareCard";
import { shareOrCopyLink } from "../lib/share";
import { useGamesRuntime } from "../runtime";

interface PokeTarget {
  gameId: string;
  periodKey: string;
  userId: string;
  /** For the toast ("You poked {name}"). */
  name: string;
}

/** What the surface that was tapped knows about the viewer's allowance. */
interface PokeAllowance {
  remaining: number | null;
}

export interface PokeSender {
  /** Send a poke (row hand) or challenge (menu row). Shows as sent at once, through the data. */
  send: (target: PokeTarget, allowance: PokeAllowance | null | undefined) => void;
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
  const { token } = useGamesRuntime();
  const { impersonation } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { mutateAsync: sendNudge } = useMutation(
    nudgeMutationOptions(queryClient, ({ gameId, periodKey, userId }) =>
      sendGameNudge(gameId, { userId, periodKey }, token),
    ),
  );
  const [menu, setMenu] = useState<ChallengeMenuTarget | null>(null);
  const [menuVisible, setMenuVisibleState] = useState(false);
  // Read by async sends, which outlive the render that started them.
  const menuVisibleRef = useRef(false);
  const setMenuVisible = (v: boolean) => {
    menuVisibleRef.current = v;
    setMenuVisibleState(v);
  };
  const [linkPendingFor, setLinkPendingFor] = useState<string | null>(null);
  // Synchronous: a second tap in the same frame sees the first.
  const linkBusy = useRef(false);
  const guardRef = useRef<ReturnType<typeof createSendGuard> | null>(null);
  guardRef.current ??= createSendGuard();
  const guard = guardRef.current;
  // One out-of-pokes toast at a time: taps while it shows add none.
  const outToastAt = useRef<number | null>(null);
  const toastOutOfPokes = () => {
    const now = Date.now();
    if (!outOfPokesToastDue(outToastAt.current, now)) return;
    outToastAt.current = now;
    showToast({ message: OUT_OF_POKES_MESSAGE, durationMs: OUT_OF_POKES_TOAST_MS });
  };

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

  // One send, start to finish, under the guard (a second tap for that friend
  // while it is out does nothing). Said and felt on the tap: the hand lights
  // because the send is pending (`lib/pendingNudges.ts`), not because of
  // anything here.
  const start = (target: PokeTarget, fromMenu: boolean) => {
    guard.run(sendKey(target.gameId, target.userId), async () => {
      const kind = guessNudgeKind(fromMenu);
      haptics.medium();
      showToast({
        message: nudgeSentMessage(target.name, { kind }),
        icon: "poke",
        tone: "success",
      });
      await deliver(target, kind);
    });
  };

  // The request. While it is out the send is pending, which is what every
  // screen shows; a refusal ends that, so here it only has to say why.
  const deliver = async (target: PokeTarget, kind: NudgeSend["kind"]): Promise<void> => {
    const { gameId, periodKey, userId } = target;
    try {
      await sendNudge({ gameId, periodKey, userId, kind });
      refreshToday(periodKey);
    } catch (e) {
      const reason = nudgeRefusalReason(e);
      // `already_nudged` (sent from another device) is what the toast already said.
      if (reason === "daily_limit") toastOutOfPokes();
      else if (reason !== "already_nudged") {
        showToast({
          message: nudgeRefusalMessage(reason, errorMessage(e, POKE_SEND_FAILED_MESSAGE)),
          tone: "danger",
        });
      }
      refresh(gameId, periodKey);
    }
  };

  const send = (target: PokeTarget, allowance: PokeAllowance | null | undefined) => {
    if (!allowance) return;
    // An admin viewing someone else's account never pokes as them.
    if (impersonation) {
      showToast({ message: IMPERSONATING_POKE_MESSAGE });
      return;
    }
    if (allowance.remaining !== null && allowance.remaining <= 0) {
      toastOutOfPokes();
      return;
    }
    start(target, menuVisibleRef.current);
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

  const sheets = (
    <ChallengeMenuSheet
      visible={menuVisible}
      target={menu}
      token={token}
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
    />
  );

  return {
    send,
    openMenu: (target) => {
      setMenu(target);
      setMenuVisible(true);
    },
    sheets,
  };
}
