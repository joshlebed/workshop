import type { GameScoreDirection } from "@workshop/shared/games";
import { confirm } from "@workshop/ui";
import { Platform } from "react-native";
import type { AskDirection } from "./teachAfterPost";

/**
 * The after-the-post question for a first teach whose picker could not ask:
 * "is a lower score better?". A yes/no: native labels the two buttons with the
 * answers; web's dialog only has OK / Cancel, so the message says which is which.
 * `suggested` decides nothing — it is only which answer the default button is.
 */
export function askScoreDirection(gameTitle: string): AskDirection {
  return async (_suggested: GameScoreDirection | null) => {
    const lower = await confirm({
      title: `In ${gameTitle}, is a lower score better?`,
      message:
        Platform.OS === "web"
          ? "This sets how everyone's scores are ranked. OK for lower, Cancel for higher."
          : "This sets how everyone's scores are ranked.",
      confirmLabel: "Lower is better",
      cancelLabel: "Higher is better",
    });
    return lower ? "asc" : "desc";
  };
}
