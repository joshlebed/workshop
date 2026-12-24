import { recognizerEvidence } from "@workshop/shared/gameRecognition";
import { describe, expect, it } from "vitest";
import { canExperiment, suggestionFor } from "./model";

const today = "2026-12-24";
const fermi =
  "Fermi · No. 107\n01 ↓ 2.43×\n02 ↑ 2.00×\n03 ↑ 1.07×\n─────────\n1.73× score · top 5%\n<https://fermi.gg/s/daily>";
const mini = "I solved the 12/24/2026 New York Times Mini Crossword in 0:16!";
const examples = [
  ["Fermi", "fermi.gg", fermi],
  ["Wordle", "nytimes.com/games/wordle", "Wordle 1,234 2/6\n\n🟩🟨⬜⬛🟨\n🟩🟩🟩🟩🟩"],
  [
    "Connections",
    "nytimes.com/games/connections",
    "Connections\nPuzzle #999\n🟨🟨🟨🟨\n🟩🟩🟩🟩\n🟦🟦🟦🟦\n🟪🟪🟪🟪",
  ],
  ["Strands", "nytimes.com/games/strands", "Strands #283\n“Kitchen tools”\n🔵🔵🟡🔵\n🔵🔵🔵"],
  ["NYT Mini", "nytimes.com/crosswords/game/mini", mini],
] as const;
const games = examples.map(([title, normalizedUrl]) => ({
  id: title,
  title,
  normalizedUrl,
  url: `https://${normalizedUrl}`,
  parser: null,
  scoreUnit: null,
  ...recognizerEvidence([]),
}));

describe("score suggestions", () => {
  it("requires the native module, signed-in admin and no impersonation", () => {
    expect(canExperiment(true, true, false, true)).toBe(true);
    expect(canExperiment(false, true, false, true)).toBe(false);
    expect(canExperiment(true, false, false, true)).toBe(false);
    expect(canExperiment(true, true, true, true)).toBe(false);
    expect(canExperiment(true, true, false, false)).toBe(false);
  });
  for (const [title, , text] of examples)
    it(`recognizes one complete ${title} share`, () => {
      expect(suggestionFor(text, games, today)?.game.title).toBe(title);
      expect(suggestionFor(text + text, games, today)).toBeNull();
      expect(suggestionFor(`${text}\nprivate text`, games, today)).toBeNull();
    });
  it("checks explicit dates and flags unknown dates for review", () => {
    expect(suggestionFor(mini, games, "2026-12-25")).toBeNull();
    expect(suggestionFor(fermi, games, today)).toMatchObject({ dated: false, key: "Fermi/107" });
    expect(suggestionFor(fermi.replace("1.73", "2.89"), games, today)?.key).toBe("Fermi/107");
  });
  it("ignores ambiguous, missing and unrelated shares", () => {
    for (const text of [
      "",
      "123456",
      "https://fermi.gg/s/daily",
      "Wordle 123 2/6",
      "Fermi",
      fermi.replace("fermi.gg", "evil.test"),
      "x".repeat(3000),
    ])
      expect(suggestionFor(text, games, today)).toBeNull();
    expect(suggestionFor(fermi, [], today)).toBeNull();
    expect(suggestionFor(fermi, games.concat(games), today)).toBeNull();
  });
});
