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
  draftScoreNote,
  noteForPost,
  scoreNoteChanged,
  scoreNoteCounter,
  scoreNoteErrorMessage,
  scoreNoteFits,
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

describe("draftScoreNote / scoreNoteChanged / scoreNoteFits", () => {
  it("cleans the draft the way the server stores it", () => {
    expect(draftScoreNote("  left hand\n only ")).toBe("left hand only");
    expect(draftScoreNote("   ")).toBeNull();
  });

  it("compares the cleaned draft with the stored note", () => {
    expect(scoreNoteChanged("", null)).toBe(false);
    expect(scoreNoteChanged("no hints ", "no hints")).toBe(false);
    expect(scoreNoteChanged("no hints", null)).toBe(true);
    expect(scoreNoteChanged("", "no hints")).toBe(true);
  });

  it("fits up to the cap", () => {
    expect(scoreNoteFits("")).toBe(true);
    expect(scoreNoteFits("a".repeat(80))).toBe(true);
    expect(scoreNoteFits("a".repeat(81))).toBe(false);
  });
});

describe("noteForPost", () => {
  it("sends a first post's note only when there is one", () => {
    expect(noteForPost("  ", null, false)).toBeUndefined();
    expect(noteForPost(" no hints ", null, false)).toBe("no hints");
  });

  it("sends an edit's note only when it changed, null to clear", () => {
    expect(noteForPost("no hints", "no hints", true)).toBeUndefined();
    expect(noteForPost("solo", "no hints", true)).toBe("solo");
    expect(noteForPost("", "no hints", true)).toBeNull();
    expect(noteForPost("", null, true)).toBeUndefined();
  });
});

describe("scoreNoteCounter", () => {
  it("stays quiet until the draft nears the cap", () => {
    expect(scoreNoteCounter("no hints")).toBeNull();
    expect(scoreNoteCounter("a".repeat(60))).toBeNull();
    expect(scoreNoteCounter("a".repeat(72))).toEqual({ label: "72/80", over: false });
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
