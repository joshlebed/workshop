import { describe, expect, it } from "vitest";
import { drawTextCard, friendInviteCardTitle, playLinkCardTitle } from "./textCard.js";

describe("the words on a text card", () => {
  it("a play link names the sharer by first name only", () => {
    expect(playLinkCardTitle("Josh Lebedinsky")).toBe("Play games with Josh");
    expect(playLinkCardTitle("  Josh  ")).toBe("Play games with Josh");
    expect(playLinkCardTitle("Bartholomew-Christopherson Q")).toBe(
      "Play games with Bartholomew-Christo…",
    );
  });

  it("a friend invite names the inviter in full, up to 20 characters", () => {
    expect(friendInviteCardTitle("Robin O'Hara")).toBe("Robin O'Hara wants to be friends");
    expect(friendInviteCardTitle("Francisco Silveira Azar")).toBe(
      "Francisco Silveira … wants to be friends",
    );
  });

  it("no name, or one the card's font cannot draw, gets the nameless line", () => {
    for (const name of [null, "", "   ", "田中太郎", "Josh 🎮"]) {
      expect(playLinkCardTitle(name), String(name)).toBe("Play daily games on HighScore");
      expect(friendInviteCardTitle(name), String(name)).toBe("Add a friend on HighScore");
    }
    // Cyrillic and Greek are in the font.
    expect(friendInviteCardTitle("Юлия")).toBe("Юлия wants to be friends");
  });
});

describe("drawing a text card", () => {
  const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];

  it("draws the words: one changed letter is a different picture", async () => {
    const a = await drawTextCard({ title: "Play games with Josh" });
    const b = await drawTextCard({ title: "Play games with Jost" });
    expect(a && size(a)).toEqual([1200, 630]);
    expect(a && b && !a.equals(b)).toBe(true);
  }, 30_000);

  it("draws markup in a title as text, and a title too long for one line", async () => {
    const markup = await drawTextCard({ title: `<text>&"x"</text> wants to be friends` });
    expect(markup && size(markup)).toEqual([1200, 630]);
    const long = await drawTextCard({ title: "Wolfeschlegelsteinh… wants to be friends" });
    expect(long && size(long)).toEqual([1200, 630]);
  }, 30_000);
});
