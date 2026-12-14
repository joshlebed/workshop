import { useMutationState, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@workshop/api-client/apiError";
import { haptics } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { usePlayReminderOffer } from "../../components/PlayReminderPrompt";
import { clearNotificationsAfterPost } from "../../hooks/useNotificationClearing";
import { usePokesV2 } from "../../lib/pokesV2";
import { useToast } from "../../theme";
import { scoreInputRejection } from "../api/teach";
import { askScoreDirection } from "../lib/askScoreDirection";
import {
  currentWrite,
  PENDING_SCORES,
  type PendingScore,
  SCORE_WRITES,
  type ScoreWrite,
} from "../lib/pendingScores";
import { postedCheckNotice } from "../lib/postedCheck";
import { rejectedView } from "../lib/scoreCheck";
import { scoreNoteErrorMessage } from "../lib/scoreNotes";
import {
  executeWrite,
  matchScoreScope,
  PartialMoveError,
  pendingConflict,
} from "../lib/scoreWrites";
import { teachAfterPost, teachOutcomeMessage } from "../lib/teachAfterPost";
import { useGamesRuntime } from "../runtime";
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
  const { showToast } = useToast();
  const offerReminder = usePlayReminderOffer();
  const pokesV2 = usePokesV2();
  const today = useToday();

  return function submit(input: ScoreWrite): boolean {
    if (!token || !user) return false;
    const { id, displayName } = user;
    const write = matchScoreScope(client, {
      ...input,
      viewer: { id, displayName },
      timestamp: new Date().toISOString(),
    });
    const conflict = pendingConflict(client, write);
    if (conflict === "duplicate") return true;
    if (conflict) {
      showToast({ message: "Finish moving this score first.", tone: "danger" });
      return false;
    }
    const { periodKey, title } = write;
    const current = () => currentWrite(client, write);
    haptics.medium();
    let retry = input;
    void executeWrite(client, write, token, (gameId) => {
      if (input.kind !== "post") return;
      const { taught, ...prepared } = input;
      retry = { ...prepared, gameId };
    }).then(
      async (result) => {
        if (!result || !current() || (write.kind !== "post" && write.kind !== "fix")) return;
        const { gameId } = result.score;
        // Only confirmed posts can dismiss notifications, prompt for push,
        // teach a parser or offer a corrective action. Ordinary success is quiet.
        if (write.kind === "post") {
          offerReminder();
          if (pokesV2) clearNotificationsAfterPost(client, { gameId, periodKey });
          const notice = postedCheckNotice(result.check, today);
          if (notice)
            showToast({
              message: notice.message,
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
                    ...(write.note !== undefined ? { note: write.note } : {}),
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
        showToast({
          message,
          tone: "danger",
          ...(error instanceof ApiError &&
          error.status === 400 &&
          gameId &&
          failed &&
          (write.kind === "post" || write.kind === "note")
            ? {
                actionLabel: "Edit",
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
                  } else submit(retry);
                },
              }
            : {}),
        });
      },
    );
    return true;
  };
}
