import type { Game } from "@workshop/shared/games";
import { openExternalUrl } from "@workshop/ui";
import { useIsFocused } from "expo-router";
import { Platform } from "react-native";
import { useReturnToPaste } from "../../hooks/useReturnToPaste";
import type { PendingScore } from "../../lib/pendingScores";
import { isBeingAdded, playStartsTrial } from "../../lib/trialGame";
import { useGamesRuntime } from "../../runtime";
import { useTrialGame } from "../../state/trialGame";

/**
 * Play, and coming back from it. On a game outside My Games, Play starts
 * today's trial, and the return asks for the result over this page (the home's
 * sheet only knows My Games). A result already in the page's own box needs no
 * sheet.
 */
export function useBoardPlay({
  gameId,
  game,
  inLibrary,
  postedToday,
  hasDraft,
  pending,
}: {
  gameId: string | undefined;
  game: Game | undefined;
  inLibrary: boolean;
  postedToday: boolean;
  hasDraft: boolean;
  pending: readonly PendingScore[];
}) {
  const { user } = useGamesRuntime();
  const { start: startTrial } = useTrialGame(user?.id, (id) => inLibrary && id === gameId);
  const returning = useReturnToPaste({
    hasScoreForItem: () => postedToday || hasDraft,
    scope: `trial:${gameId}`,
    // This game's page can also be open underneath (a friend's profile leads back to it).
    focused: useIsFocused(),
  });
  const beingAdded = !!game && isBeingAdded(game, pending);

  const onPlay = () => {
    if (!game || !playStartsTrial({ inLibrary, beingAdded, postedToday })) return;
    startTrial(game);
    returning.armReturn(game.id);
  };
  return {
    /** A post on its way out adds the game, so Add has nothing left to do. */
    beingAdded,
    /** The game to ask a result for, now that the player is back from it. */
    returnedFrom: game && returning.promptItemId === game.id && !inLibrary ? game : null,
    dismissReturn: returning.dismiss,
    // React Native Web renders a real anchor when given href. Let the browser
    // handle Enter, modifier clicks and opening a single new tab.
    link: (url: string) =>
      Platform.OS === "web"
        ? {
            href: url,
            hrefAttrs: { target: "_blank", rel: "noopener noreferrer" },
            onPress: onPlay,
          }
        : {
            onPress: () => {
              onPlay();
              openExternalUrl(url);
            },
          },
  };
}
