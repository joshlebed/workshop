import { describe, expect, it } from "vitest";
import { redactTokenUrl } from "./logRedaction.js";

const T = "MarkerTok3n";

describe("redactTokenUrl", () => {
  it.each([
    // API paths: resolve, card, join, behind the Pages /api proxy, odd casing.
    [`/v1/challenge-links/${T}`, "/v1/challenge-links/:token"],
    [`/v1/challenge-links/${T}/card`, "/v1/challenge-links/:token/card"],
    [`/v1/challenge-links/${T}/join`, "/v1/challenge-links/:token/join"],
    [`/v1/challenge-links/${T}/nope/extra`, "/v1/challenge-links/:token/nope/extra"],
    [`/api/v1/challenge-links/${T}/join`, "/api/v1/challenge-links/:token/join"],
    [`/V1/Challenge-Links/${T}`, "/V1/Challenge-Links/:token"],
    [`/v1/challenge-links/${T}%2Fx/join`, "/v1/challenge-links/:token/join"],
    // Hono's debug logger prints the method, the path with its query and status.
    [
      `<-- GET /v1/challenge-links/${T}?src=landing&today=2026-12-15`,
      "<-- GET /v1/challenge-links/:token?src=landing&today=2026-12-15",
    ],
    [
      `--> POST /v1/challenge-links/${T}/join 404 3ms`,
      "--> POST /v1/challenge-links/:token/join 404 3ms",
    ],
    [`<-- GET /v1/friends/users/u1?via=${T}`, "<-- GET /v1/friends/users/u1?via=:token"],
    // Referrers: the landing, its card, the board it opens, a vouched profile.
    [`https://highscore.live/c/${T}`, "https://highscore.live/c/:token"],
    [`https://highscore.live/c/${T}?utm_source=x`, "https://highscore.live/c/:token?utm_source=x"],
    [`https://highscore.live/og/c/${T}.png?v=3`, "https://highscore.live/og/c/:token.png?v=3"],
    [
      `https://highscore.live/games/g1?date=2026-12-15&challenge=${T}`,
      "https://highscore.live/games/g1?date=2026-12-15&challenge=:token",
    ],
    [
      `https://highscore.live/games/g1?challenge=${T}#x`,
      "https://highscore.live/games/g1?challenge=:token#x",
    ],
    [
      `https://highscore.live/profile?id=u1&via=${T}`,
      "https://highscore.live/profile?id=u1&via=:token",
    ],
  ])("redacts %s", (input, expected) => {
    const out = redactTokenUrl(input);
    expect(out).toBe(expected);
    expect(out).not.toContain(T);
  });

  it.each([
    "/v1/challenge-links",
    "/v1/challenge-links/",
    "/v1/games/0b7e7a0e-6b0e-4d0e-9a2b-1c2d3e4f5a6b/challenge-link",
    "/v1/game-share/abc123",
    "/v1/friends/requests/abc123",
    "/v1/games?date=2026-12-15",
    "https://highscore.live/",
    "https://highscore.live/games/g1?date=2026-12-15",
    "https://highscore.live/g/abc123",
    "https://highscore.live/cards/abc",
    "https://highscore.live/profile?id=u1&avia=1",
  ])("leaves %s unchanged", (input) => {
    expect(redactTokenUrl(input)).toBe(input);
  });

  it("passes empty values through", () => {
    expect(redactTokenUrl(undefined)).toBeUndefined();
    expect(redactTokenUrl("")).toBe("");
  });
});
