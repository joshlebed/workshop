// The draft on the game page and every score write it makes: the board's own
// box, and the sheet shown on the way back from Play. What a draft becomes is
// decided in `lib/scoreDraft.ts`, and `useScoreWrite` sends it.

import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { Game, GameLeaderboardResponse, GameStandingsEntry } from "@workshop/shared/games";
import { confirm } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { useState } from "react";
import { useScoreWrite } from "../../hooks/useScoreWrite";
import { formatGameDateLabel } from "../../lib/gameDate";
import type { PendingScore } from "../../lib/pendingScores";
import {
  clearScoreConfirm,
  composerScoreWrite,
  EMPTY_SCORE_DRAFT,
  failedScoreWrites,
  postToOtherScoreWrite,
  restoreScoreDraft,
  type ScoreDraft,
} from "../../lib/scoreDraft";
import type { ScorePostExtras } from "../../lib/useScoreCheck";
import { useGamesRuntime } from "../../runtime";

/** What the sheet after Play hands back. */
type ReturnedResult = Pick<ScoreDraft, "scoreRaw"> & Partial<ScoreDraft>;

/**
 * Call it above the screen's loading states: a board that reloads (at
 * midnight, say) must not lose what the player typed.
 */
export function useBoardComposer({
  gameId,
  game,
  draftId,
  linkedDay,
  today,
  date,
  myEntry,
  myScore,
  inLibrary,
  pending,
}: {
  gameId: string | undefined;
  /** Undefined while it loads. Nothing can be posted until then. */
  game: Game | undefined;
  draftId: string | undefined;
  linkedDay: string | undefined;
  today: string;
  /** The day shown, which the board's own box posts to. */
  date: string;
  /** The viewer's row for that day, with its result text. */
  myEntry: GameStandingsEntry | undefined;
  myScore: string | null;
  inLibrary: boolean;
  pending: readonly PendingScore[];
}) {
  const { user, routes } = useGamesRuntime();
  const queryClient = useQueryClient();
  const router = useRouter();
  const submitScore = useScoreWrite();
  // Edit (a 400) and Review (a 409) reopen the failed write by its opaque
  // mutation ID. Read once on mount: a later poll, response or route change
  // must never replace a draft the player is holding.
  const [draft, setDraft] = useState<ScoreDraft>(() =>
    restoreScoreDraft({
      draftId,
      failed: failedScoreWrites(queryClient),
      viewerId: user?.id,
      gameId,
      periodKey: linkedDay,
      board: queryClient.getQueryData<GameLeaderboardResponse>(
        queryKeys.games.leaderboard(gameId ?? "", linkedDay ?? ""),
      ),
    }),
  );
  // The editor was opened from my note, so the cursor starts there.
  const [noteFirst, setNoteFirst] = useState(false);
  const reset = () => setDraft(EMPTY_SCORE_DRAFT);
  const change = (fields: Partial<ScoreDraft>) => setDraft((d) => ({ ...d, ...fields }));

  const postToOther = (
    from: ScoreDraft,
    periodKey: string,
    other: { id: string; title: string },
  ): boolean => {
    if (!game) return false;
    const write = postToOtherScoreWrite({ draft: from, fromGameId: game.id, other, periodKey });
    if (!write || !submitScore(write)) return false;
    reset();
    router.replace(routes.game(other.id, periodKey) as Href);
    return true;
  };

  const isToday = date === today;
  const dateLabel = formatGameDateLabel(date, today);

  return {
    draft,
    reset,
    startEdit: (entry: GameStandingsEntry, atNote = false) => {
      setDraft({
        scoreRaw: entry.scoreRaw ?? "",
        note: entry.note ?? "",
        noteSpoiler: entry.noteSpoiler,
        editing: true,
      });
      setNoteFirst(atNote);
    },

    /** The board's own box (`ScoreComposer`): what it shows and what its taps do. */
    box: {
      mode: myScore ? ("edit" as const) : ("new" as const),
      shared: !!myEntry?.playedWith?.length,
      inLibrary,
      isToday,
      dateLabel,
      periodKey: date,
      today,
      draft: draft.scoreRaw,
      baseline: myScore ?? "",
      onChangeDraft: (scoreRaw: string) => change({ scoreRaw }),
      note: draft.note,
      baselineNote: myEntry?.note ?? null,
      onChangeNote: (note: string) => change({ note }),
      focusNote: noteFirst,
      noteSpoiler: draft.noteSpoiler,
      baselineNoteSpoiler: myEntry?.noteSpoiler,
      onChangeNoteSpoiler: (noteSpoiler: boolean) => change({ noteSpoiler }),
      onSubmit: (extras?: ScorePostExtras, inviteeIds?: string[]) => {
        if (!user || !game) return;
        const write = composerScoreWrite({
          draft: { ...draft, inviteeIds },
          stored: myEntry,
          pending,
          viewerId: user.id,
          game,
          periodKey: date,
          ...(extras ? { extras } : {}),
        });
        const postAndAdd = !inLibrary && !myScore;
        if (write && submitScore(write, postAndAdd ? "post-and-add" : undefined)) reset();
      },
      onPostToOther: (other: { id: string; title: string }) => postToOther(draft, date, other),
      onCancel: reset,
      onClear: async () => {
        if (!game) return;
        const ok = await confirm({
          ...clearScoreConfirm({ entry: myEntry, isToday, dateLabel }),
          confirmLabel: "Clear",
          destructive: true,
        });
        if (
          ok &&
          submitScore({ kind: "clear", gameId: game.id, title: game.title, periodKey: date })
        )
          reset();
      },
    },

    // The sheet after Play is always about today, whichever day is showing.
    // Both say whether the score went out, so the sheet can close.
    submitReturned: (returned: ReturnedResult, extras?: ScorePostExtras): boolean => {
      if (!user || !game) return false;
      const write = composerScoreWrite({
        draft: { ...EMPTY_SCORE_DRAFT, ...returned },
        stored: undefined,
        pending,
        viewerId: user.id,
        game,
        periodKey: today,
        ...(extras ? { extras } : {}),
      });
      if (!write || !submitScore(write, "post-and-add")) return false;
      reset();
      return true;
    },
    submitReturnedToOther: (
      returned: ReturnedResult,
      other: { id: string; title: string },
    ): boolean => postToOther({ ...EMPTY_SCORE_DRAFT, ...returned }, today, other),
  };
}
