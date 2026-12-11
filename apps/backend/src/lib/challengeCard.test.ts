import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildChallengeCardSvg,
  CARD_HEIGHT,
  CARD_WIDTH,
  cardInitial,
  drawablePicture,
  renderChallengeCard,
} from "./challengeCard.js";

const ASSETS = { background: "data:image/png;base64,BG", brandIcon: "data:image/png;base64,BRAND" };
const PHOTO = { contentType: "image/jpeg", body: Buffer.from("photo") };
const ICON = { contentType: "image/png", body: Buffer.from("icon") };

describe("challenge card", () => {
  it("draws the photo beside the game icon, with the HighScore mark in the corner", () => {
    const svg = buildChallengeCardSvg({ avatar: PHOTO, initial: "J", gameIcon: ICON }, ASSETS);
    expect(svg).toContain(`width="${CARD_WIDTH}" height="${CARD_HEIGHT}"`);
    expect(svg).toContain(`xlink:href="data:image/jpeg;base64,${PHOTO.body.toString("base64")}"`);
    expect(svg).toContain(`xlink:href="data:image/png;base64,${ICON.body.toString("base64")}"`);
    // Brand icon once: the corner mark.
    expect(svg.split(ASSETS.brandIcon).length - 1).toBe(1);
    expect(svg).not.toContain("<text");
  });

  it("no photo: the initial (escaped); no game icon: the HighScore icon on a tile, no corner", () => {
    const svg = buildChallengeCardSvg({ avatar: null, initial: "<", gameIcon: null }, ASSETS);
    expect(svg).toContain(">&lt;</text>");
    expect(svg.split(ASSETS.brandIcon).length - 1).toBe(1);
    expect(svg).toContain('fill="#1F1A2B"');
  });

  it("takes the first character of the name, and only PNG or JPEG pictures", () => {
    expect(cardInitial("  dee o'neil")).toBe("D");
    expect(cardInitial("Éva")).toBe("É");
    expect(cardInitial(null)).toBe("?");
    expect(cardInitial("   ")).toBe("?");
    expect(drawablePicture({ contentType: "image/webp", body: Buffer.from("x") })).toBeNull();
    expect(drawablePicture({ contentType: "image/png", body: Buffer.alloc(0) })).toBeNull();
    expect(drawablePicture(ICON)).toBe(ICON);
  });

  it("renders a real 1200x630 PNG from HighScore's own background, icon and font", async () => {
    const icon = readFileSync(
      new URL("../../../highscore/public/icon-source.png", import.meta.url),
    );
    const png = await renderChallengeCard({
      avatar: null,
      initial: "J",
      gameIcon: { contentType: "image/png", body: icon },
    });
    expect(png).not.toBeNull();
    expect(png?.readUInt32BE(16)).toBe(CARD_WIDTH);
    expect(png?.readUInt32BE(20)).toBe(CARD_HEIGHT);
  }, 30_000);
});
