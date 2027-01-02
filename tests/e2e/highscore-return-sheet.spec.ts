import type { Page } from "@playwright/test";
import {
  api,
  expect,
  mintScratchUser,
  type ScratchUser,
  seedSession,
  test,
  toast,
} from "./helpers";

// HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-return-sheet
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const WON = "Wordle 1,646 3/6\n\n⬛🟨⬛⬛⬛\n🟩🟩⬛🟩⬛\n🟩🟩🟩🟩🟩";
const LONG =
  "Wordle 1,646 6/6\n\n⬛🟨⬛⬛⬛\n🟩⬛⬛🟩⬛\n🟩🟩⬛🟩⬛\n🟩🟩⬛🟩⬛\n🟩🟩⬛🟩🟩\n🟩🟩🟩🟩🟩";
const LOST =
  "Wordle 1,646 X/6\n\n⬛🟨⬛⬛⬛\n🟩⬛⬛🟩⬛\n🟩🟩⬛🟩⬛\n🟩🟩⬛🟩⬛\n🟩🟩⬛🟩🟩\n🟩🟩⬛🟩🟩";

type Entry = {
  userId: string;
  scoreRaw: string | null;
  scoreValue: number | null;
  note?: string | null;
  noteSpoiler?: boolean;
  pendingInvites?: { displayName: string | null }[];
};

let viewer: ScratchUser;
let friend: ScratchUser;
let gameId: string;

test.beforeEach(async ({ page, context }) => {
  viewer = await mintScratchUser("Return", { client: "highscore", displayName: "Maya" });
  friend = await mintScratchUser("ReturnFriend", { client: "highscore", displayName: "Jordan" });
  await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
  await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
  await api(viewer, "POST", "/v1/games", { url: "https://maptap.gg" });
  await api(viewer, "POST", "/v1/games", { url: "https://www.nytimes.com/games/wordle" });
  const { games } = await api<{ games: { gameId: string; game: { title: string } }[] }>(
    viewer,
    "GET",
    "/v1/games",
  );
  gameId = games.find((g) => g.game.title === "Wordle")?.gameId ?? "";
  await context.route("https://www.nytimes.com/**", (route) => route.fulfill({ body: "Wordle" }));
  await seedSession(page, viewer.token);
  await page.setViewportSize({ width: 390, height: 844 });
});
test.afterEach(async () => {
  await Promise.all([viewer, friend].map((user) => api(user, "DELETE", "/v1/users/me")));
});

/** Play Wordle from the home, then come back to it. */
async function playAndReturn(page: Page) {
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Play Wordle" }).click();
  await (await popup).close();
  // Headless tabs are never hidden, so the return is announced by hand.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByTestId("game-paste-input")).toBeInViewport({ ratio: 1 });
}

const parts = (page: Page) => ({
  input: page.getByTestId("game-paste-input"),
  submit: page.getByTestId("game-paste-submit"),
  note: page.getByTestId("game-paste-note"),
  consent: page.getByTestId("game-paste-consent"),
  together: page.getByTestId("score-choose-teammates"),
  close: page.getByRole("button", { name: "Close without posting" }),
});

async function expectOnlyThePasteTarget(page: Page) {
  const sheet = parts(page);
  await expect(page.getByRole("heading", { name: "Played Wordle?" })).toBeVisible();
  await expect(sheet.input).toBeFocused();
  await expect(sheet.close).toBeVisible();
  for (const later of [sheet.submit, sheet.note, sheet.consent, sheet.together])
    await expect(later).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
}

const myEntry = async () =>
  (
    await api<{ games: { gameId: string; standings: { entries: Entry[] } }[] }>(
      viewer,
      "GET",
      "/v1/games",
    )
  ).games
    .find((g) => g.gameId === gameId)
    ?.standings.entries.find((e) => e.userId === viewer.user.id);

async function drag(page: Page, from: { x: number; y: number }, by: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + by, { steps: 8 });
  await page.mouse.up();
}

async function centre(page: Page, name: string) {
  const box = await page.getByRole("heading", { name }).boundingBox();
  if (!box) throw new Error(`${name} is not on screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("empty asks only for the result; clearing returns to that, and closing posts nothing", async ({
  page,
}) => {
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  await expectOnlyThePasteTarget(page);
  const sheet = parts(page);
  const close = await sheet.close.boundingBox();
  expect(Math.min(close?.width ?? 0, close?.height ?? 0)).toBeGreaterThanOrEqual(44);

  await sheet.input.fill(WON);
  await expect(sheet.submit).toBeEnabled();
  await expect(sheet.submit).toHaveText("Post score");
  await expect(sheet.consent).toBeInViewport({ ratio: 1 });
  await expect(sheet.together).toBeVisible();
  await expect(page.getByTestId("game-paste-check-read")).toHaveText("3");
  await sheet.note.fill("So close");

  await page.getByTestId("game-paste-input-clear").click();
  await expectOnlyThePasteTarget(page);
  // The note is the player's own words: it is there for the next paste.
  await sheet.input.fill(WON);
  await expect(sheet.note).toHaveValue("So close");

  await sheet.close.click();
  await expect(sheet.input).toHaveCount(0);

  await playAndReturn(page);
  await expectOnlyThePasteTarget(page);
  await page.keyboard.press("Escape");
  await expect(sheet.input).toHaveCount(0);
  expect((await myEntry())?.scoreRaw ?? null).toBeNull();
});

test("a swipe down on the sheet closes it, and a drag inside the result does not", async ({
  page,
}) => {
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  const sheet = parts(page);
  await sheet.input.fill(LONG);
  await expect(sheet.submit).toBeVisible();
  const field = await sheet.input.boundingBox();
  if (!field) throw new Error("No field");
  await drag(page, { x: field.x + 40, y: field.y + 20 }, 150);
  await page.waitForTimeout(400);
  await expect(sheet.input).toHaveValue(LONG);
  await expect(sheet.submit).toBeInViewport({ ratio: 1 });

  await drag(page, await centre(page, "Played Wordle?"), 200);
  await expect(sheet.input).toHaveCount(0);
  expect((await myEntry())?.scoreRaw ?? null).toBeNull();
});

for (const [width, height] of [
  [320, 480],
  [375, 480],
  [390, 844],
  [1024, 768],
] as const) {
  test(`everything needed to post is in view at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${highscore}/`);
    await playAndReturn(page);
    const sheet = parts(page);
    await sheet.input.fill(LONG);
    for (const part of [sheet.close, sheet.note, sheet.submit, sheet.together, sheet.consent])
      await expect(part).toBeInViewport({ ratio: 0.99 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}

const LONG_NOTE = "Three greens by guess two, then ten whole minutes over one letter. Proud of it";

/** Whether the note has the row to itself, and how tall it is. */
async function row(page: Page, note: string, submit: string) {
  const [n, s] = await Promise.all([note, submit].map((id) => page.getByTestId(id).boundingBox()));
  if (!n || !s) throw new Error("No note or Post");
  return { stacked: s.y >= n.y + n.height, overlap: n.x + n.width > s.x, noteHeight: n.height };
}

for (const [width, trial, stacked] of [
  [320, true, true],
  [375, true, true],
  [390, true, true],
  [1024, true, false],
  [320, false, true],
  [375, false, false],
  [390, false, false],
] as const) {
  test(`${trial ? "a trial's" : "the"} note hint keeps one line at ${width}, Post ${stacked ? "below" : "beside"}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 667 });
    await page.goto(`${highscore}/`);
    if (trial) {
      await api(viewer, "DELETE", `/v1/games/${gameId}`);
      await page.goto(`${highscore}/games/${gameId}`);
      // The game's own page has the same row.
      await page.getByTestId("game-board-paste-input").fill(WON);
      await expect(page.getByTestId("game-board-paste-submit")).toHaveText(
        "Post score and add game",
      );
      const board = await row(page, "game-board-note-input", "game-board-paste-submit");
      expect(board.noteHeight).toBe(44);
      expect(board.stacked || !board.overlap).toBe(true);
      await page.getByTestId("game-board-paste-input").fill("");
      const popup = page.waitForEvent("popup");
      await page.getByRole("link", { name: /^Play/ }).first().click();
      await (await popup).close();
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    } else await playAndReturn(page);
    const sheet = parts(page);
    await sheet.input.fill(WON);
    await expect(sheet.submit).toHaveText(trial ? "Post score and add game" : "Post score");
    await expect
      .poll(async () => (await row(page, "game-paste-note", "game-paste-submit")).stacked)
      .toBe(stacked);
    expect((await row(page, "game-paste-note", "game-paste-submit")).noteHeight).toBe(44);
  });
}

// About the room a keyboard leaves on a small iPhone.
test("a long note on a short screen leaves the disclosure and Post in reach", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  const sheet = parts(page);
  await sheet.input.fill(LONG);
  await sheet.note.fill(LONG_NOTE);
  await expect(sheet.note).toBeFocused();
  for (const part of [sheet.close, sheet.consent, sheet.note])
    await expect(part).toBeInViewport({ ratio: 1 });
  // Dragging the note or the footer never closes the sheet.
  const note = await sheet.note.boundingBox();
  if (!note) throw new Error("No note");
  await drag(page, { x: note.x + 60, y: note.y + 10 }, 150);
  await page.waitForTimeout(400);
  await expect(sheet.note).toHaveValue(LONG_NOTE);
  await sheet.submit.scrollIntoViewIfNeeded();
  await expect(sheet.submit).toBeInViewport({ ratio: 1 });
  await sheet.submit.click();
  await expect.poll(async () => (await myEntry())?.note).toBe(LONG_NOTE);
});

// About the room a keyboard leaves on a small iPhone.
test("what needs an answer stays in view beside a long result", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 480 });
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  const sheet = parts(page);
  await sheet.input.fill(LOST);
  await expect(page.getByTestId("game-paste-check-read")).toBeInViewport({ ratio: 1 });
  await expect(sheet.submit).toBeInViewport({ ratio: 1 });

  await sheet.input.fill(
    "MapTap Jan 2\n95🏅 90👑 88🎓 70🎉 91👑\nFinal score: 868\n\n1\n2\n3\n4\n5\n6\n7",
  );
  await expect(page.getByTestId("game-paste-check-post-there")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("game-paste-check-post-here")).toBeInViewport({ ratio: 1 });

  await sheet.input.fill(LONG);
  await sheet.note.fill("Phew");
  await page.getByTestId("game-paste-check-not-right").click();
  await expect(page.locator('[data-testid^="game-paste-check-candidate-"]').first()).toBeInViewport(
    { ratio: 1 },
  );
  await expect(sheet.note).toHaveValue("Phew");
  await sheet.submit.click();
  await expect.poll(async () => (await myEntry())?.note).toBe("Phew");
});

test("on a phone on its side, where the score goes is read before Post", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  const sheet = parts(page);
  await sheet.input.fill(LONG);
  await sheet.submit.scrollIntoViewIfNeeded();
  for (const part of [sheet.close, sheet.consent, sheet.submit])
    await expect(part).toBeInViewport({ ratio: 1 });
});

test("posts the note, the spoiler and the invitation with the result", async ({ page }) => {
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  const sheet = parts(page);
  await sheet.input.fill(WON);
  await sheet.note.fill("Third time lucky");
  await page.getByRole("checkbox", { name: "Spoiler" }).click();
  await sheet.together.click();
  await page.getByRole("button", { name: "Add Jordan" }).click();
  await page.getByRole("button", { name: "Close picker" }).click();
  await expect(sheet.input).toHaveValue(WON);
  await expect(sheet.note).toHaveValue("Third time lucky");
  await expect(sheet.submit).toHaveText("Post & invite");
  await sheet.submit.click();
  await expect(sheet.input).toHaveCount(0);
  await expect(page.getByTestId(`game-card-${gameId}`)).toBeInViewport();
  await expect.poll(async () => (await myEntry())?.scoreValue).toBe(3);
  const mine = await myEntry();
  expect(mine).toMatchObject({ note: "Third time lucky", noteSpoiler: true });
  expect(mine?.pendingInvites?.map((p) => p.displayName)).toEqual(["Jordan"]);
});

test("a loss posts, and another game's result goes to that game", async ({ page }) => {
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  const sheet = parts(page);
  await sheet.input.fill("MapTap Jan 2\n95🏅 90👑 88🎓 70🎉 91👑\nFinal score: 868");
  await expect(page.getByTestId("game-paste-check-wrong-game")).toBeVisible();
  // The warning has its own posting choices, and posting there uploads too.
  await expect(sheet.submit).toHaveCount(0);
  await expect(sheet.consent).toBeVisible();
  await page.getByTestId("game-paste-check-post-here").click();
  await expect(sheet.submit).toBeEnabled();

  await sheet.input.fill(LOST);
  await expect(page.getByTestId("game-paste-check-wrong-game")).toHaveCount(0);
  await sheet.submit.click();
  await expect(toast(page, "Score added")).toBeVisible();
  await expect.poll(async () => (await myEntry())?.scoreRaw).toBe(LOST);
  expect((await myEntry())?.scoreValue).toBeNull();
});

test("a link with no result asks for the result instead of offering to post", async ({ page }) => {
  await page.goto(`${highscore}/`);
  await playAndReturn(page);
  const sheet = parts(page);
  await sheet.input.fill("https://www.nytimes.com/games/wordle");
  await expect(page.getByTestId("game-paste-check-no-result-text")).toBeVisible();
  await expect(sheet.submit).toHaveCount(0);
  await expect(sheet.consent).toHaveCount(0);
});
