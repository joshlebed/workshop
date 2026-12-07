import { describe, expect, it } from "vitest";
import { postAcceptGames } from "./postAcceptGames";

const game = (title: string, inMyGames = false) => ({ game: { title }, inMyGames });

describe("postAcceptGames", () => {
  it("offers the friend's games when none are shared", () => {
    expect(
      postAcceptGames({ friendName: "Will Grant", games: [game("Bandle"), game("Worldle")] }),
    ).toEqual({
      caption: null,
      label: "Will Grant plays",
      addable: [game("Bandle"), game("Worldle")],
    });
  });

  it("names the shared games and offers the rest", () => {
    const out = postAcceptGames({
      friendName: "Will Grant",
      games: [game("Bandle"), game("Fermi", true), game("Maptap", true)],
    });
    expect(out.caption).toBe("You both play Fermi and Maptap.");
    expect(out.label).toBe("Will Grant also plays");
    expect(out.addable).toEqual([game("Bandle")]);
  });

  it("has nothing to add when the two share every game", () => {
    expect(
      postAcceptGames({
        friendName: "Will Grant",
        games: ["A", "B", "C", "D"].map((t) => game(t, true)),
      }),
    ).toEqual({ caption: "You both play A, B and 2 more.", label: null, addable: [] });
  });

  it("says so when the friend has no games, and falls back for a blank name", () => {
    expect(postAcceptGames({ friendName: " ", games: [] })).toEqual({
      caption: "Your friend hasn't added any games yet.",
      label: null,
      addable: [],
    });
  });
});
