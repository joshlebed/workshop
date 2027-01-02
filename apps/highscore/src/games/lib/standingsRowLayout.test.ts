import { describe, expect, it } from "vitest";
import { recapFitsBesideScore, recapPreviewLines, recapWidth } from "./standingsRowLayout";

// What a card's rows get on the home: the window less its 16pt gutters.
const SMALL = 320 - 32;
const PHONE = 390 - 32;
const WIDE = 680;

const fits = (recap: string, score: string | null, width: number, fontScale = 1) =>
  recapFitsBesideScore({ recap, score, hand: true, fix: false }, width, fontScale);

const WORDLE = "Wordle 1,659 4/6\n⬛🟨⬛⬛⬛\n🟨🟩⬛⬛⬛\n🟩🟩⬛🟩⬛\n🟩🟩🟩🟩🟩";

describe("recapFitsBesideScore", () => {
  it("moves the reported share under its score on a phone", () => {
    const share = "I got 81,985,301 people in today’s Popuhunt: Ring of Flames!";
    expect(fits(share, "81,985,301", SMALL)).toBe(false);
    expect(fits(share, "81,985,301", PHONE)).toBe(false);
  });

  it("keeps the game's own summary beside the score once there is room", () => {
    expect(fits("81,985,301 people", "81,985,301", SMALL)).toBe(false);
    expect(fits("81,985,301 people", "81,985,301", PHONE)).toBe(true);
  });

  it("keeps short grids on one compact row, down to 320", () => {
    expect(fits(WORDLE, "4", SMALL)).toBe(true);
    expect(fits("🟨🟨🟨🟨\n🟩🟩🟩🟩\n🟦🟦🟦🟦\n🟪🟪🟪🟪", "4", SMALL)).toBe(true);
    expect(fits("Played", null, SMALL)).toBe(true);
  });

  it("goes by the longest line, so one long line moves a multi-line share", () => {
    const share = "Survey Hop #128\n🐇 Hop 4: rarest answer 💎 +39,250,000\nTotal: 123";
    expect(fits(share, "123", PHONE)).toBe(false);
    expect(fits(share, "123", WIDE)).toBe(true);
  });

  it("gives way to large text and to the Fix score link", () => {
    expect(fits(WORDLE, "4", SMALL, 2)).toBe(false);
    const row = { recap: "🧱🧱🧱 the crane fell", score: null, hand: true };
    expect(recapFitsBesideScore({ ...row, fix: false }, SMALL, 1)).toBe(true);
    expect(recapFitsBesideScore({ ...row, fix: true }, SMALL, 1)).toBe(false);
  });
});

describe("recapWidth", () => {
  it("counts an emoji once, with its variation selector, keycap box or skin tone", () => {
    expect(recapWidth("✂️")).toBe(recapWidth("✂"));
    expect(recapWidth("👍🏽")).toBe(recapWidth("👍"));
    expect(recapWidth("1️⃣")).toBe(recapWidth("1"));
  });
});

describe("recapPreviewLines", () => {
  const lines = (n: number) => Array.from({ length: n }, () => "🟩🟩🟩").join("\n");

  it("never cuts a grid of up to eight lines", () => {
    for (let n = 1; n <= 8; n++) expect(recapPreviewLines(lines(n))).toBeGreaterThanOrEqual(n);
  });

  it("previews a longer share, and a paragraph that wraps, in five lines", () => {
    expect(recapPreviewLines(lines(9))).toBe(5);
    expect(recapPreviewLines("one very long line")).toBe(5);
  });
});
