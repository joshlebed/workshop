import type { Page } from "@playwright/test";
import { api, expect, mintScratchUser, type ScratchUser, seedSession, test } from "./helpers";

// HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-add-game
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const LISTDLE = "https://listdle.com/";
const WORDLE = "https://www.nytimes.com/games/wordle/index.html";
const MAPTAP = "https://maptap.gg";
const READS = /\/v1\/games\/(catalog|discovery)(\?|$)/;

let viewer: ScratchUser;
test.beforeEach(async ({ page }) => {
  viewer = await mintScratchUser("AddGame", { client: "highscore" });
  await seedSession(page, viewer.token);
});
test.afterEach(async () => {
  await api(viewer, "DELETE", "/v1/users/me");
});

const listdle = (page: Page) => page.getByRole("link", { name: /Listdle/ });
const rows = (page: Page) => page.locator('[data-testid^="catalog-games-row-"]');

/** The list is virtualized: scroll until its end stays put. */
async function scrollToEnd(page: Page) {
  const list = page.getByTestId("catalog-games-list");
  await expect
    .poll(() =>
      list.evaluate((el) => {
        const before = el.scrollHeight;
        el.scrollTop = before;
        return new Promise((done) =>
          setTimeout(
            () =>
              done(
                el.scrollHeight === before && el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
              ),
            300,
          ),
        );
      }),
    )
    .toBe(true);
}

test("Listdle follows the last game, opens in a new tab and says nothing about the player", async ({
  page,
  context,
}) => {
  const visits: { url: string; referer: string | undefined }[] = [];
  await context.route("https://listdle.com/**", async (route) => {
    visits.push({ url: route.request().url(), referer: route.request().headers().referer });
    await route.fulfill({ contentType: "text/html", body: "<title>Listdle</title>" });
  });
  await page.goto(`${highscore}/games/add`);
  await expect(rows(page).first()).toBeVisible();
  await scrollToEnd(page);
  await expect(listdle(page)).toHaveCount(1);
  await expect(listdle(page)).toBeInViewport({ ratio: 1 });
  const last = await rows(page).last().boundingBox();
  const link = await listdle(page).boundingBox();
  expect(link?.y).toBeGreaterThanOrEqual((last?.y ?? 0) + (last?.height ?? 0));
  expect(link?.height).toBeGreaterThanOrEqual(44);

  // The same link under a search that finds nothing, by keyboard; the search stays here.
  await page.getByTestId("add-game-search").fill("zz private search");
  await expect(page.getByText("No games match “zz private search”")).toBeVisible();
  await expect(listdle(page)).toHaveCount(1);
  await listdle(page).focus();
  const popup = context.waitForEvent("page");
  await page.keyboard.press("Enter");
  await expect(await popup).toHaveURL(LISTDLE);
  expect(visits).toEqual([{ url: LISTDLE, referer: undefined }]);
  await expect(page).toHaveURL(`${highscore}/games/add`);
  await expect(page.getByTestId("add-game-search")).toHaveValue("zz private search");
  const mine = await api<{ games: unknown[] }>(viewer, "GET", "/v1/games");
  expect(mine.games).toEqual([]);
});

test("a search keeps its rows and Add, and a link to add has no Listdle beside it", async ({
  page,
}) => {
  await page.goto(`${highscore}/games/add`);
  const search = page.getByTestId("add-game-search");
  await search.fill("maptap");
  const add = page.getByRole("button", { name: "Add MapTap", exact: true });
  await expect(add).toBeVisible();
  await expect(listdle(page)).toHaveCount(1);
  await add.click();
  await expect(page.locator('[data-testid^="catalog-games-added-"]')).toHaveCount(1);
  await expect(page).toHaveURL(`${highscore}/games/add`);

  await search.fill("https://listdle-e2e.example/daily");
  await expect(page.getByTestId("add-game-link-add")).toBeVisible();
  await expect(listdle(page)).toHaveCount(0);
});

test("a Listdle page is not added as a game; the game's own link still is", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/v1\/games$/.test(new URL(r.url()).pathname)) {
      posts.push(r.postData() ?? "");
    }
  });
  await page.goto(`${highscore}/games/add`);
  await expect(rows(page).first()).toBeVisible();
  const search = page.getByTestId("add-game-search");
  await search.fill("https://listdle.com/games/tradle");
  await expect(page.getByText("That’s a Listdle page")).toBeVisible();
  await expect(page.getByTestId("add-game-link-row")).toHaveCount(0);
  await expect(listdle(page)).toHaveCount(0);
  await search.press("Enter");

  // The next step it gives: the game by name.
  await search.fill("tradle");
  await expect(page.getByRole("button", { name: "Add Tradle", exact: true })).toBeVisible();

  // The box is the only place for a link: there is no "By link" button.
  await expect(page.getByText("By link")).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(posts).toEqual([]);

  await search.fill("https://example.com/listdle-daily");
  await page.getByTestId("add-game-link-add").click();
  await expect(page.locator('[data-testid^="catalog-games-added-"]')).toHaveCount(1);
  const mine = await api<{ games: unknown[] }>(viewer, "GET", "/v1/games");
  expect(posts).toHaveLength(1);
  expect(mine.games).toHaveLength(1);
});

test("no Listdle while the games load or when they fail to", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(READS, async (route) => {
    await held;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"error":"Try again"}',
    });
  });
  await page.goto(`${highscore}/games/add`);
  // The list's own spinner; the app shows another while it starts.
  await expect(page.getByTestId("catalog-games-list").getByRole("progressbar")).toBeVisible();
  await expect(listdle(page)).toHaveCount(0);
  release();
  await expect(page.getByText("Couldn't load games")).toBeVisible({ timeout: 30_000 });
  await expect(listdle(page)).toHaveCount(0);
  await page.unroute(READS);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(rows(page).first()).toBeVisible();
});

test.describe("switching between Add games and Manage library", () => {
  test("each header names the other, and Back leaves both at once", async ({ page }) => {
    await api(viewer, "POST", "/v1/games", { url: WORDLE });
    await page.goto(`${highscore}/`);
    await page.getByTestId("games-manage-library").click();
    await page.getByTestId("manage-library-add").click();
    await expect(page).toHaveURL(`${highscore}/games/add`);
    await expect(page.getByRole("heading", { name: "Add games" })).toBeVisible();
    await page.getByTestId("add-game-manage-library").click();
    await expect(page).toHaveURL(`${highscore}/games/manage`);
    // The last row goes the same way as the header.
    await page.getByRole("button", { name: "Add more games" }).click();
    await expect(page).toHaveURL(`${highscore}/games/add`);
    await page.getByTestId("add-game-back").click();
    await expect(page).toHaveURL(`${highscore}/`);
    await expect(page.getByTestId("games-library-bar")).toBeVisible();
  });

  test("the home plus opens paste with Add games one tap away", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await api(viewer, "POST", "/v1/games", { url: WORDLE });
    await page.goto(`${highscore}/`);
    await page.getByTestId("home-paste-score").click();
    await expect(page.getByTestId("share-game-score-input")).toBeFocused();
    await page.getByRole("button", { name: "Add games", exact: true }).click();
    await expect(page).toHaveURL(`${highscore}/games/add`);
    await expect(page.getByRole("heading", { name: "Add games" })).toBeVisible();
  });

  test("Back from Add games keeps the score draft", async ({ page }) => {
    await page.goto(`${highscore}/share`);
    const draft = page.getByTestId("share-game-score-input");
    await draft.fill("Half a result");
    await page.getByTestId("share-game-find-games").click();
    await expect(page).toHaveURL(`${highscore}/games/add`);
    await page.getByTestId("add-game-back").click();
    await expect(draft).toHaveValue("Half a result");
  });
});

test("Popular orders by players; the usual order puts a friend's game first", async ({ page }) => {
  // Fixed reads: the order must not depend on who else is in the database.
  const listed = await api<{ games: { game: { title: string } }[] }>(
    viewer,
    "GET",
    "/v1/games/catalog",
  );
  const pick = (title: string) => {
    const found = listed.games.find((g) => g.game.title === title);
    if (!found) throw new Error(`${title} is not listed`);
    return found.game;
  };
  const json = (body: unknown) => ({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route(/\/v1\/games\/catalog(\?|$)/, (route) =>
    route.fulfill(
      json({
        games: [
          { game: pick("Wordle"), playerCount: 30, inMyGames: false },
          { game: pick("Globle"), playerCount: 20, inMyGames: false },
          { game: pick("MapTap"), playerCount: 10, inMyGames: false },
        ],
      }),
    ),
  );
  await page.route(/\/v1\/games\/discovery(\?|$)/, (route) =>
    route.fulfill(
      json({
        games: [
          {
            game: pick("MapTap"),
            friends: [{ userId: viewer.user.id, displayName: "Sam Sample" }],
            inMyGames: false,
          },
        ],
      }),
    ),
  );
  await page.goto(`${highscore}/games/add`);
  const names = () =>
    rows(page).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  await expect.poll(names).toEqual(["MapTap", "Wordle", "Globle"]);
  // An older server sends no past games: the chip is absent.
  await expect(page.getByTestId("add-game-type-past")).toHaveCount(0);

  await page.getByTestId("add-game-type-popular").click();
  await expect.poll(names).toEqual(["Wordle", "Globle", "MapTap"]);
  await expect(page.getByText("10 players")).toBeVisible();
  await page.getByTestId("add-game-type-popular").click();
  await expect.poll(names).toEqual(["MapTap", "Wordle", "Globle"]);
  await expect(page.getByText("1 friend · Sam Sample")).toBeVisible();
});

test("a removed game is Played before: from Manage library's last line, back to the end of the list", async ({
  page,
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const ids: string[] = [];
  // Wordle is listed; the other is in no catalog.
  for (const url of [WORDLE, `https://played-before-${Date.now()}.example/daily`, MAPTAP]) {
    ids.push((await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", { url })).game.id);
  }
  const [wordle, unlisted, maptap] = ids as [string, string, string];
  for (const id of [wordle, unlisted]) {
    await api(viewer, "PUT", `/v1/games/${id}/scores`, { periodKey: today, scoreRaw: "Score: 7" });
  }
  await page.goto(`${highscore}/games/manage`);
  const lastLine = page.getByTestId("manage-library-played-before");
  await expect(page.getByTestId(`library-row-press-${wordle}`)).toBeVisible();
  await expect(lastLine).toHaveCount(0);
  for (const id of [wordle, unlisted]) {
    await page.getByTestId(`library-row-press-${id}`).click();
    await page.getByTestId("library-action-remove").click();
    await expect(page.getByTestId(`library-row-press-${id}`)).toHaveCount(0);
  }
  await expect(lastLine).toContainText("2 games you played before");

  await lastLine.click();
  const chip = page.getByTestId("add-game-type-past");
  await expect(chip).toHaveText("Played before 2");
  await expect(chip).toBeInViewport({ ratio: 1 });
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText("Your 1 score comes back")).toHaveCount(2);

  // A plain add: the row stays as "Added", the count drops, the game goes last.
  await page.getByTestId(`catalog-games-add-${unlisted}`).click();
  await expect(page.getByTestId(`catalog-games-added-${unlisted}`)).toBeVisible();
  await expect(chip).toHaveText("Played before 1");
  await expect(rows(page)).toHaveCount(2);
  const mine = await api<{ games: { gameId: string }[] }>(viewer, "GET", "/v1/games");
  expect(mine.games.map((g) => g.gameId)).toEqual([maptap, unlisted]);

  await page.getByTestId("add-game-type-all").click();
  await expect.poll(() => rows(page).count()).toBeGreaterThan(2);
  await page.getByTestId("add-game-manage-library").click();
  await expect(lastLine).toContainText("1 game you played before");
});

test("under a chip, a link's game stays in view and a chip row scrolled away stays put", async ({
  page,
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const host = `played-before-${Date.now()}.example`;
  const ids: string[] = [];
  for (const path of ["daily", "weekly"]) {
    const { game } = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: `https://${host}/${path}`,
    });
    await api(viewer, "PUT", `/v1/games/${game.id}/scores`, {
      periodKey: today,
      scoreRaw: "Score: 7",
    });
    await api(viewer, "DELETE", `/v1/games/${game.id}`);
    ids.push(game.id);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${highscore}/games/add?chip=past`);
  const chip = page.getByTestId("add-game-type-past");
  await expect(chip).toHaveText("Played before 2");
  await expect(rows(page)).toHaveCount(2);
  const scrolled = () => page.getByTestId("add-game-types").evaluate((el) => el.scrollLeft);
  await expect.poll(scrolled).toBeGreaterThan(0);

  // The player scrolls back to the first chip. An add renames "Played before",
  // which must not pull the row back to it.
  await page.getByTestId("add-game-types").evaluate((el) => {
    el.scrollLeft = 0;
  });
  await page.getByTestId(`catalog-games-add-${ids[0]}`).click();
  await expect(chip).toHaveText("Played before 1");
  await page.waitForTimeout(300);
  expect(await scrolled()).toBe(0);

  // Another game on that site, by its link: not one played before, and still listed.
  await page.getByTestId("add-game-search").fill(`https://${host}/hourly`);
  await page.getByTestId("add-game-link-add").click();
  await expect.poll(() => rows(page).count()).toBe(3);
  await expect(page.locator('[data-testid^="catalog-games-added-"]')).toHaveCount(2);
  await page.getByTestId("add-game-search").fill("");
  await expect(rows(page)).toHaveCount(3);
});
