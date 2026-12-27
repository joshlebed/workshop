import { MutationObserver, useMutationState, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@workshop/api-client/apiError";
import { haptics } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { usePlayReminderOffer } from "../../components/PlayReminderPrompt";
import { clearNotificationsAfterPost } from "../../hooks/useNotificationClearing";
import { useToast } from "../../theme";
import { scoreInputRejection } from "../api/teach";
import { askScoreDirection } from "../lib/askScoreDirection";
import {
  currentWrite,
  PENDING_SCORES,
  type PendingScore,
  SCORE_WRITES,
  type ScoreWrite,
  scoreScope,
} from "../lib/pendingScores";
import { postedCheckNotice } from "../lib/postedCheck";
import { rejectedView } from "../lib/scoreCheck";
import { scoreNoteErrorMessage } from "../lib/scoreNotes";
import {
  executeWrite,
  matchScoreScope,
  observedPlay,
  PartialMoveError,
  pendingConflict,
  scoreAcknowledgement,
  scoreConflict,
  withScoreBasis,
} from "../lib/scoreWrites";
import { teachAfterPost, teachOutcomeMessage } from "../lib/teachAfterPost";
import { useGamesRuntime } from "../runtime";
import { useScoreLandingRequests } from "../state/scoreLanding";
import { useToday } from "../state/viewDay";

export function usePendingScores() {
  const { user } = useGamesRuntime();
  return useMutationState({
    filters: PENDING_SCORES,
    select: (m) => m.state.variables as PendingScore,
  }).filter((w) => w.viewer.id === user?.id);
}

export function useScoreWrite() {
  const { token, user, routes } = useGamesRuntime();
  const router = useRouter();
  const client = useQueryClient();
  const { showToast, retireStaleToasts } = useToast();
  const offerReminder = usePlayReminderOffer();
  const today = useToday();
  const landing = useScoreLandingRequests();

  return function submit(input: ScoreWrite, mode?: "retry" | "post-and-add"): boolean {
    if (!token || !user) return false;
    const { id, displayName } = user;
    const write = withScoreBasis(
      client,
      matchScoreScope(client, {
        ...input,
        viewer: { id, displayName },
        timestamp: new Date().toISOString(),
      }),
    );
    const play = observedPlay(client, write);
    if (play && play.userId !== id) {
      showToast({
        message: "You’re on a shared score. Leave it on the game board before posting your own.",
        tone: "danger",
      });
      return false;
    }
    const conflict = pendingConflict(client, write);
    if (conflict === "duplicate") {
      landing.request(write);
      return true;
    }
    if (conflict) {
      showToast({ message: "Finish moving this score first.", tone: "danger" });
      return false;
    }
    const { periodKey, title } = write;
    const current = () => currentWrite(client, write);
    const feedback = mode === "retry" ? null : scoreAcknowledgement(client, write);
    haptics.medium();
    // Every post ends at that game's leaderboard, whichever screen sent it.
    if (write.kind === "post") landing.request(write);
    let retry = input;
    const request = executeWrite(client, write, token, (gameId, expectedUpdatedAt) => {
      if (input.kind !== "post") return;
      const { taught, ...prepared } = input;
      retry = { ...prepared, gameId, basis: { updatedAt: expectedUpdatedAt } };
    });
    // executeWrite registers the mutation synchronously. Retire obsolete
    // actions before acknowledging the row, even when this tap is silent.
    retireStaleToasts();
    const invitees = write.kind === "post" ? write.inviteeIds : undefined;
    if (!invitees && feedback === "added" && mode !== "post-and-add") {
      showToast({
        message: "Score added",
        tone: "success",
        score: { scope: scoreScope(write), title },
        isCurrent: current,
      });
    } else if (!invitees && feedback === "updated") {
      showToast({ message: "Score updated", icon: "pencil", durationMs: 1600, isCurrent: current });
    }
    void request.then(
      async (result) => {
        if (!result || !current() || (write.kind !== "post" && write.kind !== "fix")) return;
        const { gameId } = result.score;
        // Only confirmed posts can dismiss notifications, prompt for push,
        // teach a parser or offer a corrective action. Ordinary success is quiet.
        if (write.kind === "post") {
          landing.saved(scoreScope(write), gameId);
          // The combined action gets one confirmation, only once membership is known.
          if (invitees?.length) {
            const own = result.standings?.entries.find((entry) => entry.userId === id);
            const invited = [...(own?.pendingInvites ?? []), ...(own?.playedWith ?? [])];
            const sent = invitees.every((person) => invited.some((p) => p.userId === person));
            showToast({
              message: sent
                ? invitees.length === 1
                  ? "Score posted and invite sent"
                  : "Score posted and invites sent"
                : "Score posted. Some friends couldn’t be invited.",
              tone: sent ? "success" : "danger",
              isCurrent: current,
            });
          } else if (mode === "post-and-add" && feedback === "added") {
            showToast({
              message: result.added ? "Score posted and game added" : "Score added",
              tone: "success",
              durationMs: 2000,
              isCurrent: current,
            });
          }
          offerReminder();
          clearNotificationsAfterPost(client, { gameId, periodKey });
          const notice = postedCheckNotice(result.check, today);
          if (notice)
            showToast({
              message: notice.message,
              isCurrent: current,
              durationMs: 8000,
              actionLabel: notice.actionLabel,
              onAction: () => {
                if (!current()) return;
                if (notice.kind === "same_text")
                  submit({ kind: "clear", gameId, periodKey, title });
                else
                  submit({
                    kind: "post",
                    gameId: notice.other.id,
                    title: notice.other.title,
                    periodKey,
                    moveFrom: gameId,
                    scoreRaw: write.scoreRaw,
                    entrySource: write.entrySource,
                    ...(write.note !== undefined
                      ? { note: write.note, noteSpoiler: write.noteSpoiler }
                      : {}),
                    extras: {
                      body: { previewSeen: true, wrongGame: { gameId, choice: "there" } },
                      scoreDirection: null,
                    },
                  });
              },
            });
        }
        const taught = await teachAfterPost({
          gameId,
          periodKey,
          hint: result.teach,
          scoreDirection: write.extras?.scoreDirection ?? null,
          askDirection: askScoreDirection(title),
          token,
        });
        if (!taught || !current()) return;
        void client.invalidateQueries({ queryKey: ["games"] });
        void client.invalidateQueries({ queryKey: ["game-score-check"] });
        const message = teachOutcomeMessage(taught, title);
        if (message) showToast({ message, tone: "success" });
      },
      (error) => {
        if (!current()) return;
        if (write.kind === "post") landing.failed(scoreScope(write));
        const partial = error instanceof PartialMoveError;
        const retryable =
          !(error instanceof ApiError) || error.status >= 500 || error.status === 429;
        const reason = scoreInputRejection(error);
        const rejection = reason && rejectedView(reason);
        const message =
          rejection?.kind === "no_result_text"
            ? rejection.copy
            : partial
              ? error.message
              : write.kind === "note"
                ? scoreNoteErrorMessage(error)
                : error instanceof ApiError && !retryable
                  ? error.message
                  : write.kind === "clear"
                    ? `Couldn't clear ${title} score.`
                    : `Couldn't save ${title} score.`;
        const failed = client
          .getMutationCache()
          .findAll({ mutationKey: SCORE_WRITES })
          .find((m) => m.state.variables === write);
        const gameId = retry.gameId;
        // A conflict is final: the server's newer score is refetched (onSettled)
        // and Review reopens this result over it, to post again or let go.
        const conflict = scoreConflict(error);
        const editable =
          error instanceof ApiError &&
          (error.status === 400 || conflict) &&
          gameId &&
          failed &&
          (write.kind === "post" || write.kind === "note");
        showToast({
          message,
          tone: "danger",
          isCurrent: current,
          ...(failed && (editable || retryable)
            ? {
                durationMs: 0,
                // React Query normally collects a failed mutation after five
                // minutes. Keep its in-memory draft while Edit/Retry is offered.
                retain: () => {
                  const observer = new MutationObserver(client, {});
                  failed.addObserver(observer);
                  return () => failed.removeObserver(observer);
                },
              }
            : {}),
          ...(editable
            ? {
                actionLabel: conflict ? "Review" : "Edit",
                onAction: () => {
                  // Only an opaque in-memory ID goes in navigation history.
                  if (current())
                    router.push(
                      `${routes.game(gameId, periodKey)}&draft=${failed.mutationId}` as Href,
                    );
                },
              }
            : {}),
          ...(retryable
            ? {
                actionLabel: "Retry",
                onAction: () => {
                  if (!current()) return;
                  if (partial && write.kind === "post" && write.moveFrom) {
                    submit({ kind: "clear", gameId: write.moveFrom, periodKey, title: "original" });
                  } else submit(retry, "retry");
                },
              }
            : {}),
        });
      },
    );
    return true;
  };
}
