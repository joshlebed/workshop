import type { GameRecognizer } from "@workshop/shared/gameRecognition";

export function canExperiment(
  ios: boolean,
  admin: boolean,
  impersonating: boolean,
  signedIn: boolean,
) {
  return ios && admin && !impersonating && signedIn;
}

// A recognizer can name a game from just a URL or a mention. Automatic
// suggestions need a complete, single result with no surrounding prose.
// These filters identify puzzle IDs, never compute a score.
const formats = [
  [
    "fermi.gg",
    /^Fermi · No\. (\d+)\n01 +(?:[↑↓=] +)?[\d,.]+×\n02 +(?:[↑↓=] +)?[\d,.]+×\n03 +(?:[↑↓=] +)?[\d,.]+×\n─+\n[\d,.]+× score · top \d+(?:\.\d+)?%\n(?:<https:\/\/fermi\.gg\/s\/daily>|https:\/\/fermi\.gg\/s\/daily)$/u,
  ],
  [
    "nytimes.com/games/wordle",
    /^Wordle ([\d,]+) [1-6X]\/6\*?\n{1,2}[🟩🟨⬜⬛🟧🟦]{5}(?:\n[🟩🟨⬜⬛🟧🟦]{5}){0,5}$/u,
  ],
  [
    "nytimes.com/games/connections",
    /^Connections\nPuzzle #([\d,]+)\n(?:[🟨🟩🟦🟪]{4}\n){3,6}[🟨🟩🟦🟪]{4}$/u,
  ],
  [
    "nytimes.com/games/strands",
    /^Strands #([\d,]+)\n[“"][^"”\n]{1,60}[”"]\n[🟡🔵💡]{1,4}(?:\n[🟡🔵💡]{1,4}){1,9}$/u,
  ],
  [
    "nytimes.com/crosswords/game/mini",
    /^I solved the (\d{1,2}\/\d{1,2}\/\d{4}) New York Times Mini Crossword in \d+:[0-5]\d!$/,
  ],
] as const;

export function supported(url: string) {
  return formats.some(([target]) => target === url);
}

export function suggestionFor(text: string, recognizers: readonly GameRecognizer[], today: string) {
  if (text.length > 2048) return null;
  const raw = text.trim().replace(/\r\n/g, "\n");
  const format = formats.find(([, pattern]) => pattern.test(raw));
  if (!format) return null;
  const puzzle = format[1].exec(raw)?.[1]?.replaceAll(",", "");
  if (!puzzle) return null;
  const dated = puzzle.includes("/");
  if (dated) {
    const [m, d, y] = puzzle.split("/");
    if (`${y}-${m?.padStart(2, "0")}-${d?.padStart(2, "0")}` !== today) return null;
  }
  // Match the reviewed URL exactly. The generic share matcher needs
  // historical examples to recognize a first Mini without its URL.
  const owned = recognizers.filter((r) => r.normalizedUrl === format[0]);
  const game = owned[0];
  if (!game || owned.length !== 1) return null;
  return { raw, game, puzzle, dated, key: `${game.id}/${puzzle}` };
}

export type Suggestion = NonNullable<ReturnType<typeof suggestionFor>>;
