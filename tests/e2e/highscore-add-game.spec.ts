import type { Page } from "@playwright/test";
import { api, expect, mintScratchUser, type ScratchUser, seedSession, test } from "./helpers";

// HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-add-game
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const LISTDLE = "https://listdle.com/";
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
  await search.fill("https://listdle.com/games/krillion");
  await expect(page.getByText("That’s a Listdle page")).toBeVisible();
  await expect(page.getByTestId("add-game-link-row")).toHaveCount(0);
  await expect(listdle(page)).toHaveCount(0);
  await search.press("Enter");

  // The next step it gives: the game by name.
  await search.fill("krillion");
  await expect(page.getByRole("button", { name: "Add Krillion", exact: true })).toBeVisible();

  await page.getByTestId("add-game-open-link-sheet").click();
  const url = page.getByTestId("add-game-url-input");
  await url.fill("https://listdle.com/games/krillion");
  await expect(page.getByTestId("add-game-url-listdle")).toBeVisible();
  await expect(page.getByTestId("add-game-submit")).toBeDisabled();
  await url.press("Enter");
  await page.waitForTimeout(500);
  expect(posts).toEqual([]);

  await url.fill("https://example.com/listdle-daily");
  await expect(page.getByTestId("add-game-url-listdle")).toHaveCount(0);
  await page.getByTestId("add-game-submit").click();
  await expect(page.getByTestId("add-game-link-sheet")).toHaveCount(0);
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
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(listdle(page)).toHaveCount(0);
  release();
  await expect(page.getByText("Couldn't load games")).toBeVisible({ timeout: 30_000 });
  await expect(listdle(page)).toHaveCount(0);
  await page.unroute(READS);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(rows(page).first()).toBeVisible();
});
