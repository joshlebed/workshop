import { type GameRecognizer, recognizerEvidence } from "@workshop/shared/gameRecognition";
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
const games: GameRecognizer[] = examples.map(([title, normalizedUrl]) => ({
  id: title,
  title,
  normalizedUrl,
  url: `https://${normalizedUrl}`,
  parser: title === "Wordle" ? null : { code: "function parse() { return 4; }", version: 1 },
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
    it(`recognizes one complete ${title} share`, async () => {
      expect((await suggestionFor(text, games, today))?.game.title).toBe(title);
      expect(await suggestionFor(text + text, games, today)).toBeNull();
      expect(await suggestionFor(`${text}\nprivate text`, games, today)).toBeNull();
    });
  it("checks explicit dates and flags unknown dates for review", async () => {
    expect(await suggestionFor(mini, games, "2026-12-25")).toBeNull();
    expect((await suggestionFor(mini, games, today))?.canPostDirectly).toBe(true);
    const linkedMini = `${mini}\nhttps://www.nytimes.com/crosswords/game/mini`;
    expect((await suggestionFor(linkedMini, games, today))?.canPostDirectly).toBe(false);
    expect(await suggestionFor(linkedMini, games, "2026-12-25")).toBeNull();
    expect(await suggestionFor(fermi, games, today)).toMatchObject({
      canPostDirectly: false,
      key: "Fermi/107",
    });
    expect((await suggestionFor(fermi.replace("1.73", "2.89"), games, today))?.key).toBe(
      "Fermi/107",
    );
  });
  it("ignores ambiguous, missing and unrelated shares", async () => {
    for (const text of [
      "",
      "123456",
      "https://fermi.gg/s/daily",
      "Wordle 123 2/6",
      "Fermi",
      fermi.replace("fermi.gg", "evil.test"),
      "x".repeat(3000),
    ])
      expect(await suggestionFor(text, games, today)).toBeNull();
    expect(await suggestionFor(fermi, [], today)).toBeNull();
    expect(await suggestionFor(fermi, games.concat(games), today)).toBeNull();
  });
});

describe("automatic recognition across My Games", () => {
  const size = {
    id: "size",
    normalizedUrl: "magnitudle.com/size-it-up",
    title: "Size It Up",
    url: "https://magnitudle.com/size-it-up",
    parser: {
      code: String.raw`function parse(raw) {
      return Number(raw.match(/Score: (\d+)\/500/)[1]);
    }`,
      version: 1,
    },
    scoreUnit: null,
    ...recognizerEvidence([]),
  };
  const raw = `Magnitudle — Size It Up
${today}

Score: 257/500

🟥🟥🟥🟥⬜ 79
🟥🟥🟥⬜⬜ 61
🟥🟥⬜⬜⬜ 47
🟥🟥🟥⬜⬜ 54
🟥⬜⬜⬜⬜ 16

${size.url}`;
  const mine = [...games, size];
  it("reads Size It Up locally and requires review of the entire copy", async () => {
    expect(await suggestionFor(raw.replaceAll("\n", "\r\n"), mine, today)).toMatchObject({
      game: { id: size.id },
      raw,
      read: { kind: "score", value: 257 },
      canPostDirectly: false,
      detail: today,
      key: `size/${today}`,
    });
    expect(await suggestionFor(raw, mine, "2026-12-25")).toBeNull();
    expect(await suggestionFor(raw, games, today)).toBeNull();
  });

  it("stays quiet for missing or failed parsers, ambiguity, and unrelated copies", async () => {
    expect(await suggestionFor(raw, [{ ...size, parser: null }], today)).toBeNull();
    for (const copy of [
      size.url,
      "I played Size It Up 3 times",
      raw.replace("257", "?"),
      `${raw}\n${fermi}`,
      `${raw}\nmy private message`,
      `${raw}\nhttps://unrelated.test`,
      `PIN #123456\nSize It Up\nScore: 257/500\n${size.url}`,
      raw + raw,
      raw + "0".repeat(2048),
    ])
      expect(await suggestionFor(copy, mine, today)).toBeNull();
  });

  it("accepts new games without per-game rules, including zero and timed results", async () => {
    const game: GameRecognizer = {
      ...size,
      id: "new",
      title: "New Puzzle",
      normalizedUrl: "new.example",
      url: "https://new.example",
      scoreUnit: "seconds",
      parser: { code: "function parse() { return 0; }", version: 1 },
    };
    const copy = "New Puzzle\nTime: 0:00";
    expect(await suggestionFor(copy, [game], today)).toMatchObject({
      read: { kind: "score", value: 0, unit: "seconds" },
      canPostDirectly: false,
      detail: null,
      key: `new/${today}`,
    });
    expect((await suggestionFor(copy, [game], "2026-12-25"))?.key).toBe("new/2026-12-25");
  });
});
