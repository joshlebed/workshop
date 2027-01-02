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

// HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-trying-a-game
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const TRIAL_KEY = "highscore.device-cache.games.trial";

let viewer: ScratchUser;
/** Listed, and in nobody's My Games here: the scratch player only opens it. */
let framed: { id: string; title: string };
let library: () => Promise<string[]>;

test.beforeEach(async ({ page, context }) => {
  viewer = await mintScratchUser("Trying", { client: "highscore" });
  const { games } = await api<{ games: { game: { id: string; title: string } }[] }>(
    viewer,
    "GET",
    "/v1/games/catalog",
  );
  const found = games.find((g) => g.game.title === "Framed");
  if (!found) throw new Error("Framed is not listed");
  framed = found.game;
  library = async () =>
    (await api<{ games: { gameId: string }[] }>(viewer, "GET", "/v1/games")).games.map(
      (g) => g.gameId,
    );
  await context.route("https://framed.wtf/**", (route) => route.fulfill({ body: "Framed" }));
  await seedSession(page, viewer.token);
  await page.setViewportSize({ width: 390, height: 844 });
});
test.afterEach(async () => {
  await api(viewer, "DELETE", "/v1/users/me");
});

/** Play from the game's page, then come back to it. */
async function playAndReturn(page: Page) {
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Play Framed" }).click();
  const game = await popup;
  await expect(game).toHaveURL("https://framed.wtf/");
  await game.close();
  // Headless tabs are never hidden, so the return is announced by hand.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
}

test("Play on a game you don't have asks for the result, and the home keeps it for today", async ({
  page,
}) => {
  await api(viewer, "POST", "/v1/games", { url: "https://maptap.gg" });

  // The type and the site, on the row and on the page.
  await page.goto(`${highscore}/`);
  await page.getByTestId("games-add-more-browse").click();
  await page.getByTestId("add-game-search").fill("framed");
  const about = "Music & movies · framed.wtf";
  await expect(page.getByTestId(`catalog-games-about-${framed.id}`)).toHaveText(about);
  await page.getByTestId(`catalog-games-row-${framed.id}`).click();
  await expect(page.getByTestId("game-board-about")).toHaveText(about);

  await playAndReturn(page);
  await expect(page.getByText("Played Framed?")).toBeVisible();
  // Nothing to post yet, so nothing about posting.
  await expect(page.getByTestId("game-paste-submit")).toHaveCount(0);
  await page.getByTestId("game-paste-input").fill("Framed #1021 🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛");
  await expect(page.getByTestId("game-paste-submit")).toHaveText("Post score and add game");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("game-paste-input")).toHaveCount(0);

  // The home leads back to it: at once, on the home that was open underneath,
  // and after a reload.
  await page.getByTestId("game-board-back").click();
  await page.getByTestId("add-game-back").click();
  const row = page.getByTestId("games-trial");
  await expect(row).toBeInViewport({ ratio: 1 });
  await page.reload();
  await expect(row).toContainText("Trying today");
  await expect(row).toContainText("Framed");
  for (const id of ["games-trial-open", "games-trial-post", "games-trial-stop"]) {
    expect((await page.getByTestId(id).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByTestId("games-trial-post").click();
  await expect(page).toHaveURL(new RegExp(`/games/${framed.id}`));
  await expect(page.getByTestId("game-board-paste-input")).toBeVisible();

  // Stop showing: gone, and still gone after a reload. Nothing was added.
  await page.goBack();
  await page.getByRole("button", { name: "Stop showing Framed" }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("games-library-bar")).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(await library()).not.toContain(framed.id);
});

test("posting from the sheet adds the game and ends the trial", async ({ page }) => {
  await page.goto(`${highscore}/games/${framed.id}`);
  await playAndReturn(page);
  await page.getByTestId("game-paste-input").fill("Framed #1021 🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛");
  await page.getByTestId("game-paste-submit").click();
  await expect(toast(page, "Score posted and game added")).toBeVisible();
  await expect.poll(library).toEqual([framed.id]);
  await expect(page.getByTestId("game-board-about")).toHaveCount(0);
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), TRIAL_KEY)).toBeNull();
  await page.goto(`${highscore}/`);
  await expect(page.getByTestId(`game-card-${framed.id}`)).toBeVisible();
  await expect(page.getByTestId("games-trial")).toHaveCount(0);

  // Play on a game you have is not a trial.
  await page.goto(`${highscore}/games/${framed.id}`);
  await playAndReturn(page);
  await page.goto(`${highscore}/`);
  await expect(page.getByTestId("games-library-bar")).toBeVisible();
  await expect(page.getByTestId("games-trial")).toHaveCount(0);
});

test("the empty home shows a trial; adding the game or a new day ends it", async ({ page }) => {
  await page.goto(`${highscore}/games/${framed.id}`);
  await playAndReturn(page);
  await page.goto(`${highscore}/`);
  await expect(page.getByTestId("games-add-more-hero")).toBeVisible();
  await expect(page.getByTestId("games-trial")).toBeVisible();
  // Beside the card in the middle: an announcement closed at the top (up to
  // about 100pt tall, its X at the same edge) must not bring this X under the finger.
  const top = (await page.getByTestId("games-empty-home").boundingBox())?.y ?? 0;
  const stop = (await page.getByTestId("games-trial-stop").boundingBox())?.y ?? 0;
  expect(stop - top).toBeGreaterThan(100);

  // Yesterday's trial is not shown.
  const stored = await page.evaluate((k) => localStorage.getItem(k), TRIAL_KEY);
  await page.evaluate(
    ([k, v]) => localStorage.setItem(k as string, v as string),
    [TRIAL_KEY, JSON.stringify({ ...JSON.parse(stored ?? "{}"), day: "2026-01-01" })],
  );
  await page.reload();
  await expect(page.getByTestId("games-add-more-hero")).toBeVisible();
  await expect(page.getByTestId("games-trial")).toHaveCount(0);

  // Adding it without posting takes it off the home too.
  await page.evaluate(
    ([k, v]) => localStorage.setItem(k as string, v as string),
    [TRIAL_KEY, stored],
  );
  await page.reload();
  await page.getByTestId("games-trial-open").click();
  await page.getByTestId("game-board-add").click();
  await expect.poll(library).toEqual([framed.id]);
  await page.getByTestId("game-board-back").click();
  await expect(page.getByTestId(`game-card-${framed.id}`)).toBeVisible();
  await expect(page.getByTestId("games-trial")).toHaveCount(0);
});

test("a trial stays with its account", async ({ page }) => {
  await page.goto(`${highscore}/games/${framed.id}`);
  await playAndReturn(page);
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), TRIAL_KEY)).not.toBeNull();
  await page.goto(`${highscore}/`);
  await page.getByTestId("profile-menu-trigger").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), TRIAL_KEY)).toBeNull();
});

test("with two of a game's pages open, only the one in front asks", async ({ page }) => {
  const friend = await mintScratchUser("Friend", { client: "highscore" });
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await api(friend, "PUT", `/v1/games/${framed.id}/scores`, {
      periodKey: new Date().toISOString().slice(0, 10),
      scoreRaw: "Framed #1021 🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛",
    });
    await page.goto(`${highscore}/games/${framed.id}`);
    await page.getByTestId(`game-board-player-${friend.user.id}`).click();
    await page.getByTestId(`friend-profile-game-${framed.id}`).click();
    const play = page.getByRole("link", { name: "Play Framed" });
    await expect(play).toHaveCount(1);
    await playAndReturn(page);
    await expect(page.getByText("Played Framed?").first()).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByText("Played Framed?")).toHaveCount(1);
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
  }
});

test("a return after midnight asks nothing about yesterday's play", async ({ page }) => {
  const lateTonight = new Date();
  lateTonight.setHours(23, 50, 0, 0);
  await page.clock.setSystemTime(lateTonight);
  await page.goto(`${highscore}/games/${framed.id}`);
  const pending = () => page.evaluate(() => sessionStorage.getItem("workshop:pendingPlay"));
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Play Framed" }).click();
  await (await popup).close();
  await expect.poll(pending).toContain(framed.id);
  await page.clock.setSystemTime(new Date(lateTonight.getTime() + 20 * 60_000));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(pending).toBeNull();
  await expect(page.getByText("Played Framed?")).toHaveCount(0);
});

test("the return sheet keeps the pasted result while choosing friends", async ({ page }) => {
  const friend = await mintScratchUser("ReturnFriend", {
    client: "highscore",
    displayName: "Jordan",
  });
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await page.goto(`${highscore}/games/${framed.id}`);
    await playAndReturn(page);
    const result = "Framed #1021 🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛";
    await page.getByTestId("game-paste-input").fill(result);
    await page.getByTestId("score-choose-teammates").click();
    await page.getByRole("button", { name: "Add Jordan" }).click();
    await page.getByRole("button", { name: "Close picker" }).click();
    await expect(page.getByTestId("game-paste-input")).toHaveValue(result);
    await expect(page.getByTestId("game-paste-submit")).toContainText("invite");
    await page.getByTestId("game-paste-submit").click();
    await expect(toast(page, "Score posted and invite sent")).toBeVisible();
    await expect.poll(library).toEqual([framed.id]);
    const home = await api<{ invitedGames?: { gameId: string }[] }>(friend, "GET", "/v1/games");
    expect(home.invitedGames?.[0]?.gameId).toBe(framed.id);
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
  }
});
