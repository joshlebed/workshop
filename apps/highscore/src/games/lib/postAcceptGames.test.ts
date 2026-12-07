import { describe, expect, it } from "vitest";
import { postAcceptGames } from "./postAcceptGames";

const will = { userId: "will", displayName: "Will Grant" };
const rahul = { userId: "rahul", displayName: "Rahul Bose" };
const sam = { userId: "sam", displayName: "Sam" };
const game = (title: string, friends: (typeof will)[], inMyGames = false) => ({
  game: { title },
  friends,
  inMyGames,
});

describe("postAcceptGames", () => {
  it("lists the new friend's games under their name", () => {
    const out = postAcceptGames({
      friend: will,
      games: [game("Bandle", [will]), game("Worldle", [will, rahul])],
      pendingIds: ["rahul"],
    });
    expect(out.caption).toBeNull();
    expect(out.sections).toHaveLength(1);
    expect(out.sections[0]).toMatchObject({ key: "friend", label: "Will Grant plays", note: null });
    expect(out.addable).toHaveLength(2);
  });

  it("says which games the two already share and offers the rest", () => {
    const out = postAcceptGames({
      friend: will,
      games: [game("Bandle", [will]), game("Fermi", [will], true), game("Maptap", [will], true)],
      pendingIds: [],
    });
    expect(out.caption).toBe("You both play Fermi and Maptap.");
    expect(out.sections[0]?.label).toBe("Will Grant also plays");
    expect(out.addable.map((g) => g.game.title)).toEqual(["Bandle"]);
  });

  it("keeps a requested person's games apart, with the wait spelled out", () => {
    const out = postAcceptGames({
      friend: will,
      games: [game("Fermi", [will], true), game("Bandle", [rahul]), game("Worldle", [rahul])],
      pendingIds: ["rahul"],
    });
    expect(out.caption).toBe("You both play Fermi.");
    expect(out.sections).toEqual([
      {
        key: "others",
        label: "Rahul Bose plays",
        note: "You'll see Rahul Bose's scores once they accept your request.",
        games: [game("Bandle", [rahul]), game("Worldle", [rahul])],
        showPlayers: false,
      },
    ]);
  });

  it("names each player per row when several requested people supply games", () => {
    const out = postAcceptGames({
      friend: will,
      games: [game("Bandle", [rahul]), game("Worldle", [sam, rahul])],
      pendingIds: [],
    });
    expect(out.sections[0]).toMatchObject({
      label: "People you added play",
      note: null,
      showPlayers: true,
    });
    expect(out.caption).toBe("Will Grant hasn't added any games yet.");
  });

  it("has nothing to add when the two share every game", () => {
    const out = postAcceptGames({
      friend: will,
      games: ["A", "B", "C", "D"].map((t) => game(t, [will], true)),
      pendingIds: [],
    });
    expect(out).toEqual({ caption: "You both play A, B and 2 more.", sections: [], addable: [] });
  });

  it("ignores owned games only other people play, and says a gameless friend has none", () => {
    const out = postAcceptGames({
      friend: { userId: "x", displayName: " " },
      games: [game("Fermi", [rahul], true)],
      pendingIds: [],
    });
    expect(out).toEqual({
      caption: "Your friend hasn't added any games yet.",
      sections: [],
      addable: [],
    });
  });
});
