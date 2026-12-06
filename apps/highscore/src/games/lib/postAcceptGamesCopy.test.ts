import { describe, expect, it } from "vitest";
import { postAcceptGamesCopy } from "./postAcceptGamesCopy";

const will = { userId: "will", displayName: "Will Granath" };
const rahul = { userId: "rahul", displayName: "Rahul Batra" };
const sam = { userId: "sam", displayName: "Sam" };

describe("postAcceptGamesCopy", () => {
  it("names the new friend when only they play the games", () => {
    expect(postAcceptGamesCopy({ friend: will, games: [{ friends: [will] }] })).toEqual({
      caption: "Will Granath plays these — add any to your home.",
      singlePlayer: true,
    });
  });

  it("names the person who plays them when the new friend plays none", () => {
    const copy = postAcceptGamesCopy({
      friend: will,
      games: [{ friends: [rahul] }, { friends: [rahul] }],
    });
    expect(copy.caption).toBe("Rahul Batra plays these — add any to your home.");
    expect(copy.singlePlayer).toBe(true);
  });

  it("covers the friend plus added people", () => {
    const copy = postAcceptGamesCopy({
      friend: will,
      games: [{ friends: [will] }, { friends: [rahul] }],
    });
    expect(copy.caption).toBe(
      "What Will Granath and the people you added play — add any to your home.",
    );
    expect(copy.singlePlayer).toBe(false);
  });

  it("leaves the friend out when several added people supply every game", () => {
    const copy = postAcceptGamesCopy({
      friend: will,
      games: [{ friends: [rahul] }, { friends: [sam, rahul] }],
    });
    expect(copy.caption).toBe("What the people you added play — add any to your home.");
  });

  it("falls back for a nameless friend and rows that name nobody", () => {
    expect(
      postAcceptGamesCopy({
        friend: { userId: "x", displayName: " " },
        games: [{ friends: [] }],
      }).caption,
    ).toBe("Your friend plays these — add any to your home.");
  });
});
