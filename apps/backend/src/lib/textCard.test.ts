import { describe, expect, it } from "vitest";
import {
  type CardTitle,
  drawTextCard,
  friendInviteCardTitle,
  playLinkCardTitle,
  textCardLines,
} from "./textCard.js";

const words = (title: CardTitle) => `${title.before}${title.name}${title.after}`;

describe("the words on a text card", () => {
  it("a play link names the sharer by first name only", () => {
    expect(words(playLinkCardTitle("Josh Lebedinsky"))).toBe("Play games with Josh");
    expect(words(playLinkCardTitle("  Josh  "))).toBe("Play games with Josh");
  });

  it("a friend invite names the inviter in full", () => {
    expect(words(friendInviteCardTitle("Robin O'Hara"))).toBe("Robin O'Hara wants to be friends");
    expect(words(friendInviteCardTitle("Francisco  Silveira Azar"))).toBe(
      "Francisco Silveira Azar wants to be friends",
    );
  });

  it("no name, or one the card's font cannot draw, gets the nameless line", () => {
    for (const name of [null, "", "   ", "田中太郎", "Josh 🎮", "<b>Bobby</b>"]) {
      expect(words(playLinkCardTitle(name)), String(name)).toBe("Play daily games on HighScore");
      expect(words(friendInviteCardTitle(name)), String(name)).toBe("Add a friend on HighScore");
    }
    // Cyrillic and Greek are in the font.
    expect(words(friendInviteCardTitle("Юлия"))).toBe("Юлия wants to be friends");
  });
});

describe("laying out a title", () => {
  it("a short title is one large line", async () => {
    const { lines, size } = await textCardLines(playLinkCardTitle("Josh"));
    expect(lines).toEqual(["Play games with Josh"]);
    expect(size).toBeGreaterThan(90);
  }, 30_000);

  it("a long name wraps onto two lines and is not cut", async () => {
    // 40 characters is the longest display name there is.
    for (const name of [
      "Francisco Silveira Azar",
      "Maximiliano Alexander Fitzgerald-Montoya",
      "Wolfeschlegelsteinhausenbergerdorffwelche",
    ]) {
      const { lines, size } = await textCardLines(friendInviteCardTitle(name));
      expect(lines, name).toHaveLength(2);
      expect(lines.join(" "), name).toBe(`${name} wants to be friends`);
      expect(size, name).toBeGreaterThanOrEqual(48);
    }
  }, 30_000);

  it("a name too wide for two lines is cut, and the ellipsis touches a letter", async () => {
    // The cut would land on the space after MMM, and on the hyphen after MM.
    const cases = {
      "WWWWWWWW MMMMMMMM WWWWWWWW MMM WWWWWWW": "WWWWWWWW MMM… wants to be friends",
      "WWWWWWWW MMMMMMMM WWWWWWWW MM-WWWWWWWW": "WWWWWWWW MM… wants to be friends",
    };
    for (const [name, secondLine] of Object.entries(cases)) {
      const { lines } = await textCardLines(friendInviteCardTitle(name));
      expect(lines, name).toEqual(["WWWWWWWW MMMMMMMM", secondLine]);
    }
  }, 30_000);
});

describe("drawing a text card", () => {
  const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  const plain = (text: string): CardTitle => ({ before: text, name: "", after: "" });

  it("draws the words: one changed letter is a different picture", async () => {
    const a = await drawTextCard({ title: plain("Play games with Josh") });
    const b = await drawTextCard({ title: plain("Play games with Jost") });
    expect(a && size(a)).toEqual([1200, 630]);
    expect(a && b && !a.equals(b)).toBe(true);
  }, 30_000);

  it("draws markup in a title as text", async () => {
    const markup = await drawTextCard({ title: plain(`<text>&"x"</text> wants to be friends`) });
    expect(markup && size(markup)).toEqual([1200, 630]);
  }, 30_000);
});
