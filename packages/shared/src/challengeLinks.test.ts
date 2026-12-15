import { describe, expect, it } from "vitest";
import { joinChallengeLinkResponseSchema } from "./challengeLinks";

// Replies `POST /v1/challenge-links/:token/join` actually sent, recorded from
// the local backend on 2026-12-15 with scratch users (ids replaced). They are
// plain literals on purpose: never derive them from the schema or its type,
// so a schema change that would reject what servers send fails here.
const CHALLENGER = "2bca2361-7b7b-4ee0-8df8-cdfc0d2ee91b";
const recorded = {
  /** 201: inside the limits, the friendship formed through the link. */
  acceptedInstant: {
    status: "accepted",
    friend: {
      userId: CHALLENGER,
      displayName: "E2E challenger",
      friendsSince: "2026-12-15T03:27:12.898Z",
    },
    instant: true,
  },
  /** 200: the same tap again (a retry, or already friends). Nothing written. */
  acceptedReplay: {
    status: "accepted",
    friend: {
      userId: CHALLENGER,
      displayName: "E2E challenger",
      friendsSince: "2026-12-15T03:27:12.898Z",
    },
    instant: false,
  },
  /** 201: past the limits or used up: an ordinary friend request. */
  pending: { status: "pending", friend: null, instant: false },
} as const;

// Shapes the contract allows that the recording could not produce.
const compatible = {
  /** A challenger with no display name (accounts from before the name step). */
  namelessChallenger: {
    status: "accepted",
    friend: { userId: CHALLENGER, displayName: null, friendsSince: "2026-12-15T03:27:12.898Z" },
    instant: false,
  },
  /** A future server that adds the picture version every other friend shape carries. */
  withAvatar: {
    status: "accepted",
    friend: {
      userId: CHALLENGER,
      displayName: "E2E challenger",
      avatarVersion: "a1b2c3",
      friendsSince: "2026-12-15T03:27:12.898Z",
    },
    instant: true,
  },
  withNullAvatar: {
    status: "accepted",
    friend: {
      userId: CHALLENGER,
      displayName: "E2E challenger",
      avatarVersion: null,
      friendsSince: "2026-12-15T03:27:12.898Z",
    },
    instant: true,
  },
} as const;

describe("joinChallengeLinkResponseSchema", () => {
  it.each(Object.entries({ ...recorded, ...compatible }))("accepts %s unchanged", (_, body) => {
    expect(joinChallengeLinkResponseSchema.parse(structuredClone(body))).toEqual(body);
  });

  it("keeps friendsSince and the replay's instant=false", () => {
    const parsed = joinChallengeLinkResponseSchema.parse(recorded.acceptedReplay);
    expect(parsed.status).toBe("accepted");
    expect(parsed.instant).toBe(false);
    expect(parsed.friend?.friendsSince).toBe("2026-12-15T03:27:12.898Z");
  });

  it("reads pending with friend=null", () => {
    expect(joinChallengeLinkResponseSchema.parse(recorded.pending)).toEqual({
      status: "pending",
      friend: null,
      instant: false,
    });
  });

  it("drops fields it doesn't know instead of failing", () => {
    const parsed = joinChallengeLinkResponseSchema.parse({
      ...recorded.acceptedInstant,
      friend: { ...recorded.acceptedInstant.friend, futureField: 1 },
      futureTopLevel: true,
    });
    expect(parsed).toEqual(recorded.acceptedInstant);
  });

  it.each([
    ["null body", null],
    ["an empty object", {}],
    ["an array", [recorded.pending]],
    ["unknown status", { ...recorded.pending, status: "queued" }],
    ["accepted without a friend", { ...recorded.acceptedInstant, friend: null }],
    ["pending with a friend", { ...recorded.pending, friend: recorded.acceptedInstant.friend }],
    ["missing instant", { status: "pending", friend: null }],
    ["string instant", { ...recorded.pending, instant: "false" }],
    [
      "friend without friendsSince",
      { ...recorded.acceptedInstant, friend: { userId: CHALLENGER, displayName: "E2E" } },
    ],
    [
      "friend with an empty id",
      { ...recorded.acceptedInstant, friend: { ...recorded.acceptedInstant.friend, userId: "" } },
    ],
    [
      "friend with a numeric name",
      {
        ...recorded.acceptedInstant,
        friend: { ...recorded.acceptedInstant.friend, displayName: 7 },
      },
    ],
  ])("rejects %s", (_, body) => {
    expect(joinChallengeLinkResponseSchema.safeParse(body).success).toBe(false);
  });
});
