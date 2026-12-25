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

/** A request held on its way until `release`. */
function held() {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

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
  await expect(page.getByTestId("games-library-bar")).toContainText("Today");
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

// --- Sort and filter ---

const dayKey = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

/** Different counts and last days per game, so every sort gives its own order. */
async function seedScores() {
  const days = [[2, 3], [10, 11, 12], [45], [0]];
  for (const [i, list] of days.entries()) {
    for (const ago of list) {
      await api(viewer, "PUT", `/v1/games/${id(i)}/scores`, {
        periodKey: dayKey(ago),
        scoreRaw: `Test result ${ago}`,
      });
    }
  }
}
const at = (...order: number[]) => order.map(id);
const hint = (page: Page) => page.getByTestId("manage-library-hint");
const line = (page: Page, i: number, text: string) =>
  expect(page.getByTestId(`library-row-${id(i)}`)).toContainText(text);

async function chooseSort(page: Page, key: string) {
  await page.getByTestId("manage-library-sort").click();
  await page.getByTestId(`library-sort-${key}`).click();
  await expect(page.getByTestId("library-sort-manual")).toHaveCount(0);
}

test("each sort and its Reverse is a view with its own line; home keeps the order", async ({
  page,
}) => {
  await seedScores();
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);
  await line(page, 0, "2 scores in 30 days");
  await line(page, 2, "No scores in 30 days");
  await line(page, 3, "1 score in 30 days");

  // Nothing to reverse in my order.
  await page.getByTestId("manage-library-sort").click();
  await expect(page.getByTestId("library-sort-name")).toBeVisible();
  await expect(page.getByTestId("library-sort-reverse")).toHaveCount(0);
  await page.getByTestId("library-sort-plays").click();

  const sorts = [
    { key: "plays", label: "Most played", order: at(1, 0, 3, 2), row: "2 scores in 30 days" },
    { key: "recent", label: "Recently played", order: at(3, 0, 1, 2), row: "Played 2 days ago" },
    { key: "added", label: "Newest added", order: at(3, 2, 1, 0), row: "Added " },
    { key: "name", label: "A to Z", order: at(1, 2, 0, 3), row: "2 scores in 30 days" },
  ];
  const reversed = ["Least played", "Longest unplayed", "Oldest added", "Z to A"];
  for (const [i, sort] of sorts.entries()) {
    await chooseSort(page, sort.key);
    await expect.poll(() => shownOrder(page)).toEqual(sort.order);
    await expect(page.getByTestId("manage-library-sort")).toContainText(sort.label);
    await expect(hint(page)).toContainText("Home keeps your order.");
    await line(page, 0, sort.row);

    await chooseSort(page, "reverse");
    await expect.poll(() => shownOrder(page)).toEqual([...sort.order].reverse());
    await expect(page.getByTestId("manage-library-sort")).toContainText(reversed[i] as string);
  }

  expect(await serverOrder()).toEqual(ids);
  // For this visit only: back on the screen, it is my order again.
  await page.getByTestId("manage-library-back").click();
  await page.getByTestId("games-manage-library").click();
  await expect.poll(() => shownOrder(page)).toEqual(ids);
});

test("Use as my order saves the sort, and Undo puts the earlier order back exactly", async ({
  page,
}) => {
  await seedScores();
  await page.goto(`${highscore}/games/manage`);
  await chooseSort(page, "plays");
  await expect(hint(page)).toHaveText("Sorted by most played. Home keeps your order.");
  await page.getByTestId("manage-library-use-order").click();

  await expect(toast(page, "Your order now follows most played")).toBeVisible();
  await expect(page.getByTestId("manage-library-sort")).toContainText("My order");
  await expect(hint(page)).toHaveText("Drag to reorder. Tap a game for more.");
  expect(await shownOrder(page)).toEqual(at(1, 0, 3, 2));
  expect(await serverOrder()).toEqual(at(1, 0, 3, 2));

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(toast(page, "Your earlier order is back")).toBeVisible();
  expect(await shownOrder(page)).toEqual(ids);
  expect(await serverOrder()).toEqual(ids);
});

test("an Undo of a removal lands in the order saved since", async ({ page }) => {
  await page.goto(`${highscore}/games/manage`);
  await page.getByTestId(`library-row-press-${id(1)}`).click();
  await page.getByTestId("library-action-remove").click();
  await expect(rows(page)).toHaveCount(3);
  await chooseSort(page, "added");
  await page.getByTestId("manage-library-use-order").click();
  await expect.poll(serverOrder).toEqual(at(3, 2, 0));

  // It was second, so it is second: on the screen and on the server alike.
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => shownOrder(page)).toEqual(at(3, 1, 2, 0));
  await expect.poll(serverOrder).toEqual(at(3, 1, 2, 0));
});

const ORDER = "**/v1/games/order";
const LIST = "**/v1/games?period=*";
const failOrder = (page: Page) =>
  page.route(ORDER, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "Something broke", code: "INTERNAL" }),
    }),
  );

test("an edit made while an order is still saving keeps its place", async ({ page }) => {
  const save = held();
  const move = held();
  await page.route(ORDER, async (route) => {
    await save.gate;
    await route.continue();
  });
  await page.route(`**/v1/games/${id(3)}/move`, async (route) => {
    await move.gate;
    await route.continue();
  });
  await page.goto(`${highscore}/games/manage`);
  await chooseSort(page, "added");
  await page.getByTestId("manage-library-use-order").click();
  await expect.poll(() => shownOrder(page)).toEqual(at(3, 2, 1, 0));
  await page.getByTestId(`library-row-press-${id(3)}`).click();
  await page.getByTestId("library-action-bottom").click();
  const edited = at(2, 1, 0, 3);
  await expect.poll(() => shownOrder(page)).toEqual(edited);

  // The save lands while the move waits: a read now would undo the move.
  const saved = page.waitForResponse((r) => r.url().endsWith("/v1/games/order"));
  save.release();
  await saved;
  await page.waitForTimeout(750);
  expect(await shownOrder(page)).toEqual(edited);

  move.release();
  await expect.poll(serverOrder).toEqual(edited);
  await expect.poll(() => shownOrder(page)).toEqual(edited);
});

test("an Undo of a removal keeps its place when an order is saving or just saved", async ({
  page,
}) => {
  const save = held();
  await page.route(ORDER, async (route) => {
    await save.gate;
    await route.continue();
  });
  const titles = (await api<Mine>(viewer, "GET", "/v1/games")).games.map((g) => g.game.title);
  await page.goto(`${highscore}/games/manage`);
  await page.getByTestId(`library-row-press-${id(1)}`).click();
  await page.getByTestId("library-action-remove").click();
  await expect(rows(page)).toHaveCount(3);
  await chooseSort(page, "added");
  await page.getByTestId("manage-library-use-order").click();
  await expect.poll(() => shownOrder(page)).toEqual(at(3, 2, 0));

  // Undone while the save is out: second in the list on screen, so second.
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => shownOrder(page)).toEqual(at(3, 1, 2, 0));
  const list = held();
  await page.route(LIST, async (route) => {
    await list.gate;
    await route.continue();
  });
  save.release();
  await expect.poll(serverOrder).toEqual(at(3, 1, 2, 0));

  // Removed and undone before the new positions are read.
  await page.getByTestId(`library-row-press-${id(2)}`).click();
  await page.getByTestId("library-action-remove").click();
  await expect.poll(serverOrder).toEqual(at(3, 1, 0));
  await expect(toast(page, `Removed ${titles[2]}`)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(serverOrder).toEqual(at(3, 1, 2, 0));
  list.release();
  await expect.poll(() => shownOrder(page)).toEqual(at(3, 1, 2, 0));
});

test("a failed Undo of a saved order can be tried again", async ({ page }) => {
  await page.goto(`${highscore}/games/manage`);
  await chooseSort(page, "added");
  await page.getByTestId("manage-library-use-order").click();
  await expect(toast(page, "Your order now follows newest added")).toBeVisible();
  await failOrder(page);
  await page.getByRole("button", { name: "Undo" }).click();
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible();
  await expect.poll(() => shownOrder(page)).toEqual(at(3, 2, 1, 0));

  // It fails once more, and is still offered.
  await again.click();
  await expect(again).toBeVisible();
  await page.unroute(ORDER);
  await again.click();
  await expect(toast(page, "Your earlier order is back")).toBeVisible();
  await expect(again).toHaveCount(0);
  expect(await shownOrder(page)).toEqual(ids);
  expect(await serverOrder()).toEqual(ids);
});

test("a save that fails puts the sorted view back at once", async ({ page }) => {
  await page.goto(`${highscore}/games/manage`);
  await chooseSort(page, "added");
  // No list can be read until the end, so nothing here waited for one.
  const list = held();
  await page.route(LIST, async (route) => {
    await list.gate;
    await route.continue();
  });
  await failOrder(page);
  await page.getByTestId("manage-library-use-order").click();
  await expect(toast(page, "Something broke")).toBeVisible();
  await expect(hint(page)).toHaveText("Sorted by newest added. Home keeps your order.");
  await expect(page.locator('[data-testid^="library-grip-"]')).toHaveCount(0);
  expect(await shownOrder(page)).toEqual(at(3, 2, 1, 0));
  list.release();
  expect(await serverOrder()).toEqual(ids);
});

test("search and chips narrow the list; nothing matching says so", async ({ page }) => {
  const friend = await mintScratchUser("ManageLibraryFriend", { client: "highscore" });
  try {
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await api(friend, "POST", "/v1/games", { url: URLS[1] });
    await page.goto(`${highscore}/games/manage`);
    await expect(rows(page)).toHaveCount(4);

    const search = page.getByTestId("manage-library-search");
    await search.fill("WORDLE");
    await expect.poll(() => shownOrder(page)).toEqual(at(0));
    await expect(hint(page)).toHaveText("Showing 1 of 4. Clear the filter to reorder.");
    // By site, in my order.
    await search.fill("nytimes");
    await expect.poll(() => shownOrder(page)).toEqual(at(0, 1, 2));
    await search.fill("zzz");
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByText("No games match “zzz”")).toBeVisible();
    await page.getByTestId("manage-library-search-clear").click();
    await expect(rows(page)).toHaveCount(4);

    await page.getByTestId("manage-library-chip-friends").click();
    await expect.poll(() => shownOrder(page)).toEqual(at(1));
    await page.getByTestId("manage-library-chip-geography").click();
    await expect.poll(() => shownOrder(page)).toEqual(at(3));
    await page.getByTestId("manage-library-chip-all").click();
    await expect.poll(() => shownOrder(page)).toEqual(ids);
  } finally {
    await api(friend, "DELETE", "/v1/users/me");
  }
});

test("the rows under the last game stay when sorted and go while a search or chip is on", async ({
  page,
}) => {
  await seedScores();
  await api(viewer, "DELETE", `/v1/games/${id(1)}`);
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(3);
  const past = page.getByTestId("manage-library-played-before");
  const more = page.getByTestId("games-add-more-row");
  const expectFooter = async (count: 0 | 1) => {
    await expect(past).toHaveCount(count);
    await expect(more).toHaveCount(count);
  };
  await expect(past).toContainText("1 game you played before");
  await expectFooter(1);

  await chooseSort(page, "name");
  await expect.poll(() => shownOrder(page)).toEqual(at(2, 0, 3));
  await expectFooter(1);
  const last = await rows(page).last().boundingBox();
  const footer = await past.boundingBox();
  expect(footer?.y).toBeGreaterThan(last?.y ?? Number.POSITIVE_INFINITY);

  await page.getByTestId("manage-library-search").fill("nytimes");
  await expect(rows(page)).toHaveCount(2);
  await expectFooter(0);
  await page.getByTestId("manage-library-search-clear").click();
  await expectFooter(1);
  await page.getByTestId("manage-library-chip-geography").click();
  await expect(rows(page)).toHaveCount(1);
  await expectFooter(0);
  // Add games is still one tap away, in the header.
  await page.getByTestId("manage-library-add").click();
  await expect(page).toHaveURL(`${highscore}/games/add`);
});

test("sorted or narrowed, a drag and the Move rows are off; Remove and Undo still work", async ({
  page,
}) => {
  await seedScores();
  await page.goto(`${highscore}/games/manage`);
  await expect(page.locator('[data-testid^="library-grip-"]')).toHaveCount(4);

  const tryDrag = async (from: number, to: number) => {
    const a = await page.getByTestId(`library-row-press-${id(from)}`).boundingBox();
    const b = await page.getByTestId(`library-row-press-${id(to)}`).boundingBox();
    if (!a || !b) throw new Error("rows not laid out");
    await page.mouse.move(a.x + 80, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 80, b.y + b.height / 2, { steps: 12 });
    await page.mouse.up();
  };

  await page.getByTestId("manage-library-search").fill("nytimes");
  await expect(rows(page)).toHaveCount(3);
  await expect(page.locator('[data-testid^="library-grip-"]')).toHaveCount(0);
  await tryDrag(2, 0);
  expect(await shownOrder(page)).toEqual(at(0, 1, 2));
  await page.getByTestId("manage-library-search").fill("");

  await chooseSort(page, "plays");
  await expect.poll(() => shownOrder(page)).toEqual(at(1, 0, 3, 2));
  await expect(page.locator('[data-testid^="library-grip-"]')).toHaveCount(0);
  await tryDrag(2, 1);
  expect(await shownOrder(page)).toEqual(at(1, 0, 3, 2));
  expect(await serverOrder()).toEqual(ids);

  await page.getByTestId(`library-row-press-${id(1)}`).click();
  await expect(page.getByTestId("library-action-open")).toBeVisible();
  await expect(page.getByTestId("library-action-top")).toHaveCount(0);
  await expect(page.getByTestId("library-action-bottom")).toHaveCount(0);
  await page.getByTestId("library-action-remove").click();
  await expect.poll(() => shownOrder(page)).toEqual(at(0, 3, 2));
  await expect.poll(serverOrder).toEqual(at(0, 2, 3));

  // Back to its place in my order (second), and to the top of this sort: no
  // number to say.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(toast(page, / is back$/)).toBeVisible();
  await expect.poll(serverOrder).toEqual(ids);
  await expect.poll(() => shownOrder(page)).toEqual(at(1, 0, 3, 2));
});

test("against a server without the order call, nothing claims to be saved", async ({ page }) => {
  await seedScores();
  // What the app meets if its update lands before the server's: no order
  // call, and no play counts on the list.
  await page.route("**/v1/games/order", (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "not found", code: "NOT_FOUND" }),
    }),
  );
  await page.route("**/v1/games?period=*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const g of body.games) {
      delete g.recentScoreCount;
      delete g.lastPlayedOn;
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto(`${highscore}/games/manage`);
  await expect(rows(page)).toHaveCount(4);
  await line(page, 0, "Added ");

  // The sorts that need the counts are not offered.
  await page.getByTestId("manage-library-sort").click();
  await expect(page.getByTestId("library-sort-name")).toBeVisible();
  await expect(page.getByTestId("library-sort-plays")).toHaveCount(0);
  await page.getByTestId("library-sort-name").click();
  await expect.poll(() => shownOrder(page)).toEqual(at(1, 2, 0, 3));

  await page.getByTestId("manage-library-use-order").click();
  await expect(
    toast(page, "Couldn't save that order yet. Try again in a few minutes."),
  ).toBeVisible();
  await expect(page.getByText("Your order now follows")).toHaveCount(0);
  // The sorted view is back to try again from, and my order is as it was.
  await expect(hint(page)).toHaveText("Sorted by A to Z. Home keeps your order.");
  expect(await serverOrder()).toEqual(ids);
  await chooseSort(page, "manual");
  await expect.poll(() => shownOrder(page)).toEqual(ids);
});
