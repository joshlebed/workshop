import { ApiError } from "@workshop/api-client/apiError";
import type {
  GameLeaderboardResponse,
  GameStandingsEntry,
  GamesResponse,
} from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  applyScoreNoteToBoard,
  applyScoreNoteToGames,
  canSaveScoreNote,
  draftScoreNote,
  scoreNoteCounter,
  scoreNoteErrorMessage,
  scoreNoteSavedMessage,
} from "./scoreNotes";

describe("scoreNoteErrorMessage", () => {
  it("says why the server refused", () => {
    const refused = (code: string) =>
      new ApiError("VALIDATION", "x", 400, { code }) as unknown as Error;
    expect(scoreNoteErrorMessage(refused("OBJECTIONABLE_CONTENT"))).toBe(
      "Notes can't include slurs or abuse",
    );
    expect(scoreNoteErrorMessage(refused("TOO_LONG"))).toBe("That note is too long");
    expect(scoreNoteErrorMessage(new ApiError("NOT_FOUND", "x", 404))).toBe("Post a score first");
    expect(scoreNoteErrorMessage(new Error("offline"))).toBe("Couldn't save the note");
  });
});

const entry = (userId: string, note: string | null = null): GameStandingsEntry => ({
  userId,
  displayName: userId,
  avatarVersion: null,
  scoreRaw: "3/6",
  scoreValue: 3,
  rank: 1,
  updatedAt: "2026-12-07T12:00:00.000Z",
  reactions: [],
  note,
});

const target = { gameId: "g1", periodKey: "2026-12-07", userId: "me" };

describe("draftScoreNote / canSaveScoreNote", () => {
  it("cleans the draft the way the server stores it", () => {
    expect(draftScoreNote("  left hand\n only ")).toBe("left hand only");
    expect(draftScoreNote("   ")).toBeNull();
  });

  it("saves only a change", () => {
    expect(canSaveScoreNote("", null)).toBe(false);
    expect(canSaveScoreNote("no hints ", "no hints")).toBe(false);
    expect(canSaveScoreNote("no hints", null)).toBe(true);
    // Emptying the box removes the note: that is a change.
    expect(canSaveScoreNote("", "no hints")).toBe(true);
  });

  it("refuses a draft over the cap", () => {
    expect(canSaveScoreNote("a".repeat(80), null)).toBe(true);
    expect(canSaveScoreNote("a".repeat(81), null)).toBe(false);
  });
});

describe("scoreNoteCounter", () => {
  it("counts the cleaned draft against the cap", () => {
    expect(scoreNoteCounter("  ")).toBeNull();
    expect(scoreNoteCounter(" no  hints ")).toEqual({ label: "8/80", over: false });
    expect(scoreNoteCounter("🙈 ok")).toEqual({ label: "4/80", over: false });
    expect(scoreNoteCounter("a".repeat(82))).toEqual({ label: "82/80", over: true });
  });
});

describe("scoreNoteSavedMessage", () => {
  it("names what happened", () => {
    expect(scoreNoteSavedMessage("x", null)).toBe("Note added");
    expect(scoreNoteSavedMessage("x", "y")).toBe("Note updated");
    expect(scoreNoteSavedMessage(null, "y")).toBe("Note removed");
  });
});

describe("cache writes", () => {
  const games: GamesResponse = {
    periodKey: "2026-12-07",
    games: [
      {
        gameId: "g1",
        position: 0,
        addedAt: "2026-12-01T00:00:00.000Z",
        game: {} as GamesResponse["games"][number]["game"],
        standings: {
          periodKey: "2026-12-07",
          entries: [entry("me"), entry("friend", "together")],
          viewerHasPlayed: true,
          viewerStreak: 0,
        },
      },
      {
        gameId: "g2",
        position: 1,
        addedAt: "2026-12-01T00:00:00.000Z",
        game: {} as GamesResponse["games"][number]["game"],
        standings: {
          periodKey: "2026-12-07",
          entries: [entry("me")],
          viewerHasPlayed: true,
          viewerStreak: 0,
        },
      },
    ],
  };

  it("puts the note on my row of that game only", () => {
    const next = applyScoreNoteToGames(games, target, "no hints");
    expect(next?.games[0]?.standings.entries.map((e) => e.note)).toEqual(["no hints", "together"]);
    expect(next?.games[1]).toBe(games.games[1]);
  });

  it("leaves a list for another day alone", () => {
    expect(applyScoreNoteToGames(games, { ...target, periodKey: "2026-12-06" }, "x")).toBe(games);
  });

  it("clears with null", () => {
    const withNote = applyScoreNoteToGames(games, target, "no hints");
    const cleared = applyScoreNoteToGames(withNote, target, null);
    expect(cleared?.games[0]?.standings.entries[0]?.note).toBeNull();
  });

  it("writes the board for the same game and day", () => {
    const board: GameLeaderboardResponse = {
      gameId: "g1",
      periodKey: "2026-12-07",
      entries: [entry("friend"), entry("me")],
    };
    expect(applyScoreNoteToBoard(board, target, "solo")?.entries[1]?.note).toBe("solo");
    expect(applyScoreNoteToBoard(board, { ...target, gameId: "g2" }, "solo")).toBe(board);
    expect(applyScoreNoteToBoard(undefined, target, "solo")).toBeUndefined();
  });
});
