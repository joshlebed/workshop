import { HomeAccountButtons } from "../../src/components/HomeAccountButtons";
import { PokesLaunchPrompt } from "../../src/components/PokesLaunchPrompt";
import { Wordmark } from "../../src/components/Wordmark";
import { GamesHome } from "../../src/games/screens/GamesHome";

export default function HomeScreen() {
  return (
    <>
      <GamesHome headerLeft={<Wordmark />} headerTrailing={<HomeAccountButtons />} />
      <PokesLaunchPrompt />
    </>
  );
}
