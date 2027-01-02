import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import type { Game } from "@workshop/shared/games";
import { useToast } from "../../../theme";
import { setScoreDirection } from "../../api/teach";
import { useGamesRuntime } from "../../runtime";

/**
 * The "Lower is better · Change" footer. Teach v2: whoever set a game's
 * direction changes it outright; anyone else's request waits for a second
 * player asking for the same thing. Call it from the screen, not the footer,
 * which goes away while another day loads: a request still out keeps the
 * button off.
 */
export function useRankingDirection() {
  const { token } = useGamesRuntime();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const mutation = useMutation({
    mutationFn: ({ id, to }: { id: string; title: string; to: "asc" | "desc" }) =>
      setScoreDirection(id, to, token),
    onSuccess: async (data, { title }) => {
      if (data.applied) await queryClient.invalidateQueries({ queryKey: ["games"] });
      showToast({
        message: data.applied
          ? `${title} now ranks ${data.game.scoreDirection === "asc" ? "lower" : "higher"} scores first`
          : "The ranking changes when one more player agrees",
        tone: "success",
      });
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't change the ranking"), tone: "danger" });
    },
  });
  return {
    pending: mutation.isPending,
    flip: ({ id, title, scoreDirection }: Pick<Game, "id" | "title" | "scoreDirection">) =>
      mutation.mutate({ id, title, to: scoreDirection === "asc" ? "desc" : "asc" }),
  };
}
