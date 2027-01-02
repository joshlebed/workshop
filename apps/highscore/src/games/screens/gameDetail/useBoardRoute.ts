import { INBOX_DAYS } from "@workshop/shared/constants";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { DAY_PICKER_LENGTH } from "../../components/DayPicker";
import { resolveRailDate } from "../../lib/gameDate";
import { useViewDay } from "../../state/viewDay";

/**
 * The link that opened the game page, and what the player has moved on to
 * since: the day shown (shared with the home) and the open conversation.
 */
export function useBoardRoute() {
  const params = useLocalSearchParams<{
    id: string;
    date?: string;
    replies?: string;
    draft?: string;
    challenge?: string;
  }>();
  const { today, viewDate: date, setViewDate } = useViewDay();
  const [replyTo, setReplyTo] = useState<{ ownerId: string; day: string } | null>(null);
  // A push can navigate to an already mounted board. Sync each new link once,
  // never on a day-picker change or midnight rollover. A score at the end of
  // the picker can age out while the reply is still in the inbox.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only sync incoming route params
  useEffect(() => {
    if (params.date == null) return;
    const length = DAY_PICKER_LENGTH + (params.replies ? INBOX_DAYS : 0);
    const day = resolveRailDate(params.date, today, length);
    setViewDate(day);
    setReplyTo(
      typeof params.replies === "string" && params.date === day
        ? { ownerId: params.replies, day }
        : null,
    );
  }, [params.date, params.replies, setViewDate]);

  return {
    gameId: Array.isArray(params.id) ? params.id[0] : params.id,
    challengeToken: Array.isArray(params.challenge) ? params.challenge[0] : params.challenge,
    /** A failed write to reopen (`restoreScoreDraft`), and the day it was for. */
    draftId: params.draft,
    linkedDay: params.date,
    today,
    date,
    setViewDate,
    /** Whose score the open conversation is about. Another day closes it. */
    threadOwnerId: replyTo?.day === date ? replyTo.ownerId : null,
    openThread: (ownerId: string) => setReplyTo({ ownerId, day: date }),
    closeThread: () => setReplyTo(null),
  };
}
