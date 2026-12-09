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
  nudgeAllowanceLabel,
  nudgeRefusalMessage,
  nudgeRefusalMessageV2,
  nudgeRowStatus,
  nudgeSentMessage,
  OUT_OF_POKES_MESSAGE,
  outOfPokesToastDue,
  pokeAllowanceLabelV2,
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

describe("nudgeRowStatus", () => {
  it("hides the control without state, and flags a friend with no device", () => {
    expect(nudgeRowStatus(undefined, "a")).toBe("hidden");
    expect(nudgeRowStatus(state(), "c")).toBe("unreachable");
    // Notifications off outranks an empty allowance: it's the more useful thing to say.
    expect(nudgeRowStatus(state({ remaining: 0 }), "c")).toBe("unreachable");
  });

  it("is available, then sent, and spent once the allowance is gone", () => {
    expect(nudgeRowStatus(state(), "a")).toBe("available");
    expect(nudgeRowStatus(state({ nudgedUserIds: ["a"] }), "a")).toBe("sent");
    expect(nudgeRowStatus(state({ remaining: 0 }), "b")).toBe("spent");
    // A sent one still reads as sent when nothing is left.
    expect(nudgeRowStatus(state({ remaining: 0, nudgedUserIds: ["a"] }), "a")).toBe("sent");
  });

  it("stays available when the viewer has no device: the tap asks for notifications", () => {
    expect(nudgeRowStatus(state({ canSend: false }), "a")).toBe("available");
  });

  it("never runs out for an unlimited sender", () => {
    expect(nudgeRowStatus(state({ limit: null, remaining: null }), "a")).toBe("available");
  });
});

describe("nudgeAllowanceLabel", () => {
  it("says what the hand does and what is left", () => {
    expect(nudgeAllowanceLabel(state({ remaining: 4 }), 3)).toBe("Poke a friend · 4 left today");
    expect(nudgeAllowanceLabel(state({ remaining: 0 }), 3)).toBe("No pokes left today");
    expect(nudgeAllowanceLabel(state({ limit: null, remaining: null }), 3)).toBe(
      "Poke a friend · ∞ left today",
    );
  });

  it("is silent when there is nobody to poke", () => {
    expect(nudgeAllowanceLabel(null, 3)).toBeNull();
    expect(nudgeAllowanceLabel(state(), 0)).toBeNull();
    // Friends with notifications off still count: their hands show.
    expect(nudgeAllowanceLabel(state({ reachableUserIds: [] }), 2)).toBe(
      "Poke a friend · 5 left today",
    );
  });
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
      "Download the HighScore iPhone app and enable notifications to send pokes",
    );
  });

  it("maps the server's refusals, else keeps the fallback", () => {
    expect(nudgeRefusalMessage("unreachable", "Renata", "x")).toBe(
      "Renata doesn't have push notifications. They need to enable notifications to receive pokes.",
    );
    expect(nudgeRefusalMessage("sender_unreachable", "Renata", "x")).toBe(
      "Turn on notifications to poke friends",
    );
    expect(nudgeRefusalMessage("push_failed", "Renata", "Failed to send poke")).toBe(
      "Failed to send poke",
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

describe("pokes v2: row hands", () => {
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
    // v1 would call a friend missing from reachableUserIds "unreachable".
    expect(pokeRowStatus(state({ reachableUserIds: [] }), [], "a")).toBe("available");
    expect(pokeRowStatus({ remaining: null }, [], "a")).toBe("available");
  });

  it("shows home hands only to a v2 viewer who posted, on today, with an allowance", () => {
    const base = { v2: true, viewingToday: true, viewerPosted: true, allowance: {} };
    expect(homePokeHandsShown(base)).toBe(true);
    expect(homePokeHandsShown({ ...base, v2: false })).toBe(false);
    expect(homePokeHandsShown({ ...base, viewingToday: false })).toBe(false);
    expect(homePokeHandsShown({ ...base, viewerPosted: false })).toBe(false);
    expect(homePokeHandsShown({ ...base, allowance: undefined })).toBe(false);
  });
});

describe("pokes v2: copy", () => {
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

  it("maps a v2 refusal", () => {
    expect(nudgeRefusalMessageV2("daily_limit", "x")).toBe(OUT_OF_POKES_MESSAGE);
    expect(OUT_OF_POKES_MESSAGE).toBe("You're out of pokes for today");
    expect(nudgeRefusalMessageV2("not_played", "x")).toBe("Post your score first");
    expect(nudgeRefusalMessageV2("already_nudged", "x")).toBe("Already sent today");
    expect(nudgeRefusalMessageV2(undefined, "Couldn't send that")).toBe("Couldn't send that");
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

  it("asks a sender without push to turn it on, or to open Settings once denied", () => {
    expect(pushForPokesCopy("undetermined")).toEqual({
      message: "Pokes go both ways. Turn on notifications to send them.",
      action: "Turn on",
    });
    expect(pushForPokesCopy("denied").action).toBe("Open Settings");
  });
});

describe("pokes v2: the challenge menu", () => {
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

describe("pokes v2: cache writes after a send", () => {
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

  it("leaves a list without v2 state alone", () => {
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

describe("pokes v2: out of pokes and lit-hand labels (operator review)", () => {
  it("says one phrase for a spent day: toast, menu footer and board footer", () => {
    expect(OUT_OF_POKES_MESSAGE).toBe("You're out of pokes for today");
    expect(challengeMenuSubtitle("MapTap", { remaining: 0 })).toBe(OUT_OF_POKES_MESSAGE);
    expect(pokeAllowanceLabelV2({ remaining: 0 }, 2)).toBe(OUT_OF_POKES_MESSAGE);
    expect(pokeAllowanceLabelV2({ remaining: 3 }, 2)).toBe("Poke a friend · 3 left today");
    expect(pokeAllowanceLabelV2({ remaining: 3 }, 0)).toBeNull();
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
