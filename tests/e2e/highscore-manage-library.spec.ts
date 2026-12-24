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

// HIGHSCORE_E2E_URL=http://localhost:8082 pnpm exec playwright test highscore-manage-library
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

interface Mine {
  games: { gameId: string; addedAt: string; game: { title: string } }[];
}

const URLS = [
  "https://www.nytimes.com/games/wordle/index.html",
  "https://www.nytimes.com/games/connections",
  "https://www.nytimes.com/puzzles/spelling-bee",
  "https://worldle.teuteuf.fr/",
];

let viewer: ScratchUser;
let ids: string[];
test.beforeEach(async ({ page }) => {
  viewer = await mintScratchUser("ManageLibrary", { client: "highscore" });
  ids = [];
  for (const url of URLS) {
    const added = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", { url });
    ids.push(added.game.id);
  }
  await seedSession(page, viewer.token);
});
test.afterEach(async () => {
  await api(viewer, "DELETE", "/v1/users/me");
});

const serverOrder = async () =>
  (await api<Mine>(viewer, "GET", "/v1/games")).games.map((g) => g.gameId);
const rows = (page: Page) => page.locator('[data-testid^="library-row-press-"]');
const shownOrder = (page: Page) =>
  rows(page).evaluateAll((els) =>
    els.map((el) => (el.getAttribute("data-testid") ?? "").replace("library-row-press-", "")),
  );
const id = (i: number) => ids[i] as string;

test("the home's library row opens Manage library, and a hold on a card opens it at that game", async ({
  page,
}) => {
  await page.goto(`${highscore}/`);
  await expect(page.getByTestId("games-library-count")).toHaveText("4");
  // The home list no longer reorders: no grip on a card.
  await expect(page.getByTestId(`game-card-${id(0)}`)).toBeVisible();
  await expect(page.locator('[data-testid^="game-card-grip-"]')).toHaveCount(0);

  await page.getByTestId("games-manage-library").click();
  await expect(page).toHaveURL(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);
  expect(await shownOrder(page)).toEqual(ids);

  await page.getByTestId("manage-library-back").click();
  await expect(page).toHaveURL(`${highscore}/`);
  const card = page.getByTestId(`game-card-body-${id(2)}`);
  await card.hover();
  await page.mouse.down();
  await page.waitForURL(`${highscore}/games/manage?game=${id(2)}`);
  await page.mouse.up();
  await expect(rows(page)).toHaveCount(4);
});

test("a drag reorders, and the order holds on the server and the home", async ({ page }) => {
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);
  const from = await page.getByTestId(`library-grip-${id(3)}`).boundingBox();
  const to = await page.getByTestId(`library-row-press-${id(0)}`).boundingBox();
  if (!from || !to) throw new Error("rows not laid out");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y - 20, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 12 });
  await page.mouse.up();

  const moved = [id(3), id(0), id(1), id(2)];
  await expect.poll(() => shownOrder(page)).toEqual(moved);
  await expect.poll(serverOrder).toEqual(moved);
  // The drag did not open the row's actions.
  await expect(page.getByTestId("library-action-remove")).toHaveCount(0);
});

test("a tap opens the actions: move to an end, open the board, remove with Undo", async ({
  page,
}) => {
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);

  await page.getByTestId(`library-row-press-${id(2)}`).click();
  await page.getByTestId("library-action-top").click();
  await expect.poll(serverOrder).toEqual([id(2), id(0), id(1), id(3)]);
  await expect.poll(() => shownOrder(page)).toEqual([id(2), id(0), id(1), id(3)]);

  // Already first: Move to top is off, Move to bottom works.
  await page.getByTestId(`library-row-press-${id(2)}`).click();
  await expect(page.getByTestId("library-action-top")).toBeDisabled();
  await page.getByTestId("library-action-bottom").click();
  await expect.poll(serverOrder).toEqual([id(0), id(1), id(3), id(2)]);

  // Remove: gone at once, and Undo puts it back in its place with its date added.
  const before = await api<Mine>(viewer, "GET", "/v1/games");
  const target = before.games[1];
  if (!target) throw new Error("no second game");
  await page.getByTestId(`library-row-press-${target.gameId}`).click();
  await page.getByTestId("library-action-remove").click();
  await expect(rows(page)).toHaveCount(3);
  await expect(toast(page, `Removed ${target.game.title}`)).toBeVisible();
  await expect.poll(serverOrder).toEqual([id(0), id(3), id(2)]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(toast(page, `${target.game.title} is back at number 2`)).toBeVisible();
  await expect.poll(() => shownOrder(page)).toEqual([id(0), id(1), id(3), id(2)]);
  const after = await api<Mine>(viewer, "GET", "/v1/games");
  expect(after.games.map((g) => g.gameId)).toEqual([id(0), id(1), id(3), id(2)]);
  expect(after.games[1]?.addedAt).toBe(target.addedAt);

  await page.getByTestId(`library-row-press-${id(0)}`).click();
  await page.getByTestId("library-action-open").click();
  await expect(page).toHaveURL(`${highscore}/games/${id(0)}`);
});

test("Undo against a server without the restore call adds the game back in its place", async ({
  page,
}) => {
  // What the app meets if its update lands before the server's.
  await page.route("**/v1/games/*/restore", (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "Not Found" }),
    }),
  );
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);

  await page.getByTestId(`library-row-press-${id(1)}`).click();
  await page.getByTestId("library-action-remove").click();
  await expect.poll(serverOrder).toEqual([id(0), id(2), id(3)]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(serverOrder).toEqual(ids);
  await expect.poll(() => shownOrder(page)).toEqual(ids);
});

test("an edit made while an earlier one is still saving keeps its place", async ({ page }) => {
  // Hold the move on its way to the server, then the removal behind it.
  const held = () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { gate, release };
  };
  const move = held();
  const removal = held();
  await page.route(`**/v1/games/${id(3)}/move`, async (route) => {
    await move.gate;
    await route.continue();
  });
  await page.route(`**/v1/games/${id(1)}`, async (route) => {
    if (route.request().method() === "DELETE") await removal.gate;
    await route.continue();
  });
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);

  await page.getByTestId(`library-row-press-${id(3)}`).click();
  await page.getByTestId("library-action-top").click();
  await page.getByTestId(`library-row-press-${id(1)}`).click();
  await page.getByTestId("library-action-remove").click();
  const edited = [id(3), id(0), id(2)];
  await expect.poll(() => shownOrder(page)).toEqual(edited);

  // The move lands while the removal waits. Reading the list now would bring
  // the removed game back, so give a read time to arrive.
  const moved = page.waitForResponse((r) => r.url().endsWith(`/v1/games/${id(3)}/move`));
  move.release();
  await moved;
  await page.waitForTimeout(750);
  expect(await shownOrder(page)).toEqual(edited);

  removal.release();
  await expect.poll(serverOrder).toEqual(edited);
  await expect.poll(() => shownOrder(page)).toEqual(edited);
});

test("Undo tapped while its removal is still out puts the game back in its place", async ({
  page,
}) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/v1/games/${id(1)}`, async (route) => {
    if (route.request().method() === "DELETE") await gate;
    await route.continue();
  });
  const title = (await api<Mine>(viewer, "GET", "/v1/games")).games[1]?.game.title;
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);

  await page.getByTestId(`library-row-press-${id(1)}`).click();
  await page.getByTestId("library-action-remove").click();
  await expect(rows(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shownOrder(page)).toEqual(ids);

  release();
  await expect(toast(page, `${title} is back at number 2`)).toBeVisible();
  await expect.poll(serverOrder).toEqual(ids);
  expect(await shownOrder(page)).toEqual(ids);
});

test("the board has no remove button; its Manage button opens the library at that game", async ({
  page,
}) => {
  await page.goto(`${highscore}/games/${id(1)}`);
  await expect(page.getByTestId("game-board-manage")).toBeVisible();
  await expect(page.getByTestId("game-board-remove")).toHaveCount(0);
  await page.getByTestId("game-board-manage").click();
  await expect(page).toHaveURL(`${highscore}/games/manage?game=${id(1)}`);
  await expect(rows(page)).toHaveCount(4);
});
