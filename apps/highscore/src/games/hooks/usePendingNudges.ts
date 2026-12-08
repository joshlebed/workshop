// The pokes and challenges still on their way to the server, from any screen
// (the mutation cache is shared, so a send started on the home shows on the
// board). Pass the result to a `withPendingNudgesOn*` overlay in the query's
// `select`; see `lib/pendingNudges.ts` for the pattern.

import { useMutationState } from "@tanstack/react-query";
import { type NudgeSend, PENDING_NUDGES_FILTER } from "../lib/pendingNudges";

export function usePendingNudges(): readonly NudgeSend[] {
  return useMutationState({
    filters: PENDING_NUDGES_FILTER,
    select: (mutation) => mutation.state.variables as NudgeSend,
  });
}
