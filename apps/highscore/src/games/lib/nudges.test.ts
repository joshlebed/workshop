import type {
  ChallengeCandidatesResponse,
  GameNudgeState,
  GamesResponse,
  MyGame,
} from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  applyNudgeSentToCandidates,
  applyNudgeSentToGames,
  CHALLENGE_MENU_COLLAPSED,
  CHALLENGE_MENU_SEARCH_MIN,
  challengeMenuNoMatch,
  challengeMenuRows,
  challengeMenuSearchRows,
  challengeMenuSearchShown,
  challengeMenuSubtitle,
  challengeRowState,
  challengeShareScore,
  challengeShareText,
  friendName,
  guessNudgeKind,
  homePokeHandsShown,
  nudgeRefusalMessage,
  nudgeSentMessage,
  OUT_OF_POKES_MESSAGE,
  outOfPokesToastDue,
  pokeAllowanceLabel,
  pokeBlockedMessage,
  pokeHandLabel,
  pokeRowStatus,
  pushForPokesCopy,
  withNudgeSent,
} from "./nudges";

const state = (over: Partial<GameNudgeState> = {}): GameNudgeState => ({
  limit: 5,
  remaining: 5,
  nudgedUserIds: [],
  reachableUserIds: ["a", "b"],
  canSend: true,
  ...over,
});

describe("messages", () => {
  it("tells a sender without notifications how to get them", () => {
    expect(pokeBlockedMessage("dismissed")).toBe("Turn on notifications to poke friends");
    expect(pokeBlockedMessage("denied")).toBe(
      "Turn on notifications for HighScore in Settings to poke friends",
    );
    expect(pokeBlockedMessage("outdated")).toBe(
      "Update HighScore from the App Store and enable notifications to send pokes",
    );
    expect(pokeBlockedMessage("unsupported")).toBe(
      "Download HighScore for iPhone or iPad and enable notifications to send pokes",
    );
  });
});

describe("withNudgeSent", () => {
  it("marks the friend and takes the server's allowance", () => {
    const next = withNudgeSent(state(), "a", { limit: 5, remaining: 4 });
    expect(next.nudgedUserIds).toEqual(["a"]);
    expect(next.remaining).toBe(4);
    expect(withNudgeSent(next, "a", { limit: 5, remaining: 4 }).nudgedUserIds).toEqual(["a"]);
  });
});

describe("pokes: row hands", () => {
  it("is hidden without an allowance (past day, not posted, older server)", () => {
    expect(pokeRowStatus(undefined, [], "a")).toBe("hidden");
    expect(pokeRowStatus(null, ["a"], "a")).toBe("hidden");
  });

  it("is available, sent once poked, spent when nothing is left", () => {
    expect(pokeRowStatus({ remaining: 3 }, [], "a")).toBe("available");
    expect(pokeRowStatus({ remaining: 3 }, ["a"], "a")).toBe("sent");
    expect(pokeRowStatus({ remaining: 0 }, [], "a")).toBe("spent");
    expect(pokeRowStatus({ remaining: 0 }, ["a"], "a")).toBe("sent");
    expect(pokeRowStatus({ remaining: 3 }, undefined, "a")).toBe("available");
  });

  it("never asks about the friend's device and never runs out for an admin", () => {
    expect(pokeRowStatus(state({ reachableUserIds: [] }), [], "a")).toBe("available");
    expect(pokeRowStatus({ remaining: null }, [], "a")).toBe("available");
  });

  it("shows home hands only to a viewer who posted, on today, with an allowance", () => {
    const base = { viewingToday: true, viewerPosted: true, allowance: {} };
    expect(homePokeHandsShown(base)).toBe(true);
    expect(homePokeHandsShown({ ...base, viewingToday: false })).toBe(false);
    expect(homePokeHandsShown({ ...base, viewerPosted: false })).toBe(false);
    expect(homePokeHandsShown({ ...base, allowance: undefined })).toBe(false);
  });
});

describe("pokes: copy", () => {
  it("names the friend, with a fallback", () => {
    expect(friendName("  Renata ")).toBe("Renata");
    expect(friendName("  ")).toBe("Your friend");
    expect(friendName(null)).toBe("Your friend");
  });

  it("says what was sent, never whether a push went out", () => {
    expect(nudgeSentMessage("Renata", { kind: "poke" })).toBe("You poked Renata");
    expect(nudgeSentMessage("Renata", { kind: "challenge" })).toBe("You challenged Renata");
    // An older server: a pushed poke.
    expect(nudgeSentMessage("Renata", {})).toBe("You poked Renata");
  });

  it("maps a refusal", () => {
    expect(nudgeRefusalMessage("daily_limit", "x")).toBe(OUT_OF_POKES_MESSAGE);
    expect(OUT_OF_POKES_MESSAGE).toBe("You're out of pokes for today");
    expect(nudgeRefusalMessage("not_played", "x")).toBe("Post your score first");
    expect(nudgeRefusalMessage("already_nudged", "x")).toBe("Already sent today");
    expect(nudgeRefusalMessage(undefined, "Couldn't send that")).toBe("Couldn't send that");
  });

  it("shares a dare and the score on its own line, or an invitation without one", () => {
    expect(
      challengeShareText({
        gameTitle: "Daily Tens",
        url: "https://highscore.live/c/abc",
        score: "0:42",
      }),
    ).toBe("See if you can beat my Daily Tens score:\n\n0:42\nhttps://highscore.live/c/abc");
    expect(
      challengeShareText({
        gameTitle: "Daily Tens",
        url: "https://highscore.live/c/abc",
        score: null,
      }),
    ).toBe("Play Daily Tens with me: https://highscore.live/c/abc");
  });

  it("prints the score as the player's row shows it, or the bare value", () => {
    const row = "98🔥 97🔥 87🎓 85💫 96🔥\nFinal score: 912";
    expect(challengeShareScore(row, "912")).toBe(row);
    expect(challengeShareScore(null, "912")).toBe("912");
    expect(challengeShareScore("  ", "912")).toBe("912");
    expect(challengeShareScore(null, null)).toBeNull();
    expect(
      challengeShareText({ gameTitle: "MapTap", url: "https://highscore.live/c/abc", score: row }),
    ).toBe(`See if you can beat my MapTap score:\n\n${row}\nhttps://highscore.live/c/abc`);
  });

  it("keeps the PRODDOWN grid and percentages with only the challenge link", () => {
    const recap = [
      "PRODDOWN #1 · 3/3 🔥1",
      "1. 🟩🟩🟩\u00a0\u00a098%",
      "2. 🟩🟩\u00a0\u00a094%",
      "3. 🟩🟩\u00a0\u00a097%",
      "Score: 96/100 · 99.999% · 22s",
    ].join("\n");
    const url = "https://highscore.live/c/abc";
    const score = challengeShareScore(`${recap}\nproddown.io`, "96");
    expect(challengeShareText({ gameTitle: "PRODDOWN", url, score })).toBe(
      `See if you can beat my PRODDOWN score:\n\n${recap}\n${url}`,
    );
  });

  it("removes inline links and falls back to the score when the recap is only links", () => {
    expect(
      challengeShareScore("www.MapTap.gg June 11\n\n  🎉  🔥\n912 https://maptap.gg/?day=1", "912"),
    ).toBe("June 11\n\n  🎉  🔥\n912");
    expect(challengeShareScore("play.example.co.uk/daily#2\nhttp://example.org", "0:42")).toBe(
      "0:42",
    );
    expect(challengeShareScore("proddown.io", null)).toBeNull();
  });

  it("keeps a domain-shaped game title readable without linking it", () => {
    const url = "https://highscore.live/c/abc";
    expect(challengeShareText({ gameTitle: "moonshotdailygame.com", url, score: null })).toBe(
      `Play moonshotdailygame · com with me: ${url}`,
    );
  });

  it("quotes a points recap whole, so a Newyorkcillion challenge shows the points", () => {
    // The server's Newyorkcillion recap (apps/backend/src/lib/gameCode/scorecards.ts).
    const row = "165 pts · top 52% · niche 52/100\n📸⭐📦🧳📸🚇🧳";
    const text = challengeShareText({
      gameTitle: "Newyorkcillion",
      url: "https://highscore.live/c/abc",
      score: challengeShareScore(row, "165"),
    });
    expect(text).toBe(
      `See if you can beat my Newyorkcillion score:\n\n${row}\nhttps://highscore.live/c/abc`,
    );
    for (const part of ["165 pts", "top 52%", "niche 52/100", "📸⭐📦🧳📸🚇🧳"]) {
      expect(text).toContain(part);
    }
  });

  it("asks a sender without push to turn it on, or to open Settings once denied", () => {
    expect(pushForPokesCopy("undetermined")).toEqual({
      message: "Pokes go both ways. Turn on notifications to send them.",
      action: "Turn on",
    });
    expect(pushForPokesCopy("denied").action).toBe("Open Settings");
  });
});

describe("pokes: the challenge menu", () => {
  it("flips a row from idle to sending to sent", () => {
    const c = { id: "a", challenged: false };
    expect(challengeRowState(c, new Set())).toBe("idle");
    expect(challengeRowState(c, new Set(["a"]))).toBe("sending");
    expect(challengeRowState({ ...c, challenged: true }, new Set(["a"]))).toBe("sent");
  });

  it("shows 20 friends without the game, then the rest on Show all", () => {
    const rows = Array.from({ length: 23 }, (_, i) => `w${i}`);
    expect(CHALLENGE_MENU_COLLAPSED).toBe(20);
    const withGame = ["h1", "h2"];
    // One list: everyone with the game first, then the first 20 without it.
    expect(challengeMenuRows(withGame, rows, false)).toEqual({
      rows: [...withGame, ...rows.slice(0, 20)],
      hidden: 3,
    });
    expect(challengeMenuRows(withGame, rows, true)).toEqual({
      rows: [...withGame, ...rows],
      hidden: 0,
    });
    expect(challengeMenuRows(withGame, rows.slice(0, 20), false).hidden).toBe(0);
    // The cut never touches friends with the game, however many.
    const many = Array.from({ length: 30 }, (_, i) => `h${i}`);
    expect(challengeMenuRows(many, [], false)).toEqual({ rows: many, hidden: 0 });
  });

  it("shows the search field only for a long list", () => {
    expect(CHALLENGE_MENU_SEARCH_MIN).toBe(8);
    expect(challengeMenuSearchShown(8)).toBe(false);
    expect(challengeMenuSearchShown(9)).toBe(true);
  });

  it("searches both groups by name, in order, with no cut", () => {
    const p = (id: string, displayName: string | null) => ({ id, displayName });
    const withGame = [p("h1", "Sam Ortiz"), p("h2", "Alex")];
    const withoutGame = [
      ...Array.from({ length: 25 }, (_, i) => p(`w${i}`, `Friend ${i}`)),
      p("j", "José Samuels"),
      p("n", null),
    ];
    // Blank: the usual list.
    expect(challengeMenuSearchRows(withGame, withoutGame, "")).toBeNull();
    expect(challengeMenuSearchRows(withGame, withoutGame, "   ")).toBeNull();
    // Anywhere in the name, any case, accents folded, from both groups.
    expect(challengeMenuSearchRows(withGame, withoutGame, " SAM ")?.map((c) => c.id)).toEqual([
      "h1",
      "j",
    ]);
    expect(challengeMenuSearchRows(withGame, withoutGame, "jose")?.map((c) => c.id)).toEqual(["j"]);
    // Past the 20-row cut.
    expect(challengeMenuSearchRows(withGame, withoutGame, "friend 24")?.map((c) => c.id)).toEqual([
      "w24",
    ]);
    // Nobody: an empty list, and the line that says so.
    expect(challengeMenuSearchRows(withGame, withoutGame, "zz")).toEqual([]);
    expect(challengeMenuNoMatch(" zz ")).toBe("No friends match “zz”");
  });

  it("says how many are left today", () => {
    expect(challengeMenuSubtitle("MapTap", { remaining: 12 })).toBe("MapTap · 12 left today");
    expect(challengeMenuSubtitle("MapTap", { remaining: 0 })).toBe("You're out of pokes for today");
    // Unlimited (an admin), or not loaded yet: the game alone, never "∞".
    expect(challengeMenuSubtitle("MapTap", { remaining: null })).toBe("MapTap");
    expect(challengeMenuSubtitle("MapTap", undefined)).toBe("MapTap");
  });
});

describe("pokes: cache writes after a send", () => {
  const myGame = (gameId: string, nudgedUserIds?: string[]) =>
    ({ gameId, ...(nudgedUserIds ? { nudgedUserIds } : {}) }) as unknown as MyGame;

  it("lights the hand on that game and takes the server's allowance", () => {
    const list = {
      periodKey: "2026-12-08",
      games: [myGame("g1", []), myGame("g2", ["b"])],
      nudges: { limit: 15, remaining: 15, canSend: true },
    } as GamesResponse;
    const next = applyNudgeSentToGames(list, "g1", "a", { limit: 15, remaining: 14 });
    expect(next?.nudges).toEqual({ limit: 15, remaining: 14, canSend: true });
    expect(next?.games[0]?.nudgedUserIds).toEqual(["a"]);
    expect(next?.games[1]?.nudgedUserIds).toEqual(["b"]);
  });

  it("leaves a list without poke state alone", () => {
    const list = { periodKey: "2026-12-08", games: [myGame("g1")] } as GamesResponse;
    expect(applyNudgeSentToGames(list, "g1", "a", { limit: 5, remaining: 4 })).toBe(list);
    expect(applyNudgeSentToGames(undefined, "g1", "a", { limit: 5, remaining: 4 })).toBeUndefined();
  });

  it("marks the menu row challenged in either section", () => {
    const menu: ChallengeCandidatesResponse = {
      gameId: "g1",
      periodKey: "2026-12-08",
      withGame: [{ id: "a", displayName: "A", avatarVersion: null, challenged: false }],
      withoutGame: [{ id: "b", displayName: "B", avatarVersion: null, challenged: false }],
      allowance: { limit: 15, remaining: 15, canSend: true },
    };
    const next = applyNudgeSentToCandidates(menu, "b", { limit: 15, remaining: 14 });
    expect(next?.withGame[0]?.challenged).toBe(false);
    expect(next?.withoutGame[0]?.challenged).toBe(true);
    expect(next?.allowance.remaining).toBe(14);
  });
});

describe("pokes: out of pokes and lit-hand labels (operator review)", () => {
  it("says one phrase for a spent day: toast, menu footer and board footer", () => {
    expect(OUT_OF_POKES_MESSAGE).toBe("You're out of pokes for today");
    expect(challengeMenuSubtitle("MapTap", { remaining: 0 })).toBe(OUT_OF_POKES_MESSAGE);
    expect(pokeAllowanceLabel({ remaining: 0 }, 2)).toBe(OUT_OF_POKES_MESSAGE);
    expect(pokeAllowanceLabel({ remaining: 3 }, 2)).toBe("Poke a friend · 3 left today");
    expect(pokeAllowanceLabel({ remaining: 3 }, 0)).toBeNull();
  });

  it("never stacks the out-of-pokes toast while one is showing", () => {
    expect(outOfPokesToastDue(null, 1000)).toBe(true);
    expect(outOfPokesToastDue(1000, 2000)).toBe(false);
    expect(outOfPokesToastDue(1000, 1000 + 3500)).toBe(true);
  });

  it("dims idle menu rows once the day is spent, keeps sent and sending", () => {
    const c = { id: "a", challenged: false };
    expect(challengeRowState(c, new Set(), { remaining: 0 })).toBe("spent");
    expect(challengeRowState(c, new Set(), { remaining: 2 })).toBe("idle");
    expect(challengeRowState(c, new Set(), { remaining: null })).toBe("idle");
    expect(challengeRowState({ ...c, challenged: true }, new Set(), { remaining: 0 })).toBe("sent");
  });

  it("labels a lit hand by what was sent", () => {
    expect(pokeHandLabel("Ava", "available", false)).toBe("Poke Ava");
    expect(pokeHandLabel("Ava", "spent", true)).toBe("Poke Ava");
    expect(pokeHandLabel("Ava", "sent", false)).toBe("Poked Ava");
    expect(pokeHandLabel("Ava", "sent", true)).toBe("Challenged Ava");
  });

  it("remembers a challenge in the caches after a send", () => {
    const next = withNudgeSent(state(), "a", { limit: 15, remaining: 14 }, "challenge");
    expect(next.challengedUserIds).toEqual(["a"]);
    expect(
      withNudgeSent(state(), "a", { limit: 15, remaining: 14 }, "poke").challengedUserIds,
    ).toBe(undefined);
  });
});

describe("guessNudgeKind", () => {
  it("guesses a challenge from the menu and a poke from a row hand", () => {
    expect(guessNudgeKind(true)).toBe("challenge");
    expect(guessNudgeKind(false)).toBe("poke");
  });
});
