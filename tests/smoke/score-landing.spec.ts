import type { Locator, Page } from "@playwright/test";
import {
  api,
  deleteScratchUsers,
  expect,
  mintScratchUser,
  type ScratchUser,
  signIn,
  test,
} from "./support";

// Posting a score ends at that game's leaderboard, from every place a score
// can be posted, with the posted game starting off screen.

const TODAY = "2026-12-14";
const maptap = (score: number) =>
  `www.maptap.gg Dec 14\n100🎯 95🏆 94🏅 52😔 77😂\nFinal score: ${score}`;
// A new game always joins at the end of My Games.
const FILLER = [
  "https://www.nytimes.com/games/wordle",
  "https://www.nytimes.com/games/connections",
  "https://www.nytimes.com/games/strands",
  "https://www.nytimes.com/puzzles/spelling-bee",
  "https://dailytens.com",
  "https://satle.ca",
  "https://travle.earth",
  "https://globle-game.com",
  "https://worldle.teuteuf.fr",
  "https://tradle.net",
  "https://framed.wtf",
  "https://www.heardle.app",
  "https://bandle.app",
  "https://catfishing.net",
];

type Game = { id: string; title: string };
const add = async (user: ScratchUser, url: string) =>
  (await api<{ game: Game }>(user, "POST", "/v1/games", { url })).game;

async function library(user: ScratchUser, ...last: string[]): Promise<Game[]> {
  const games: Game[] = [];
  for (const url of [...FILLER, ...last]) games.push(await add(user, url));
  return games;
}

// Covered screens stay in the DOM, so look at the one being shown.
const list = (page: Page) => page.getByTestId("games-home-list").filter({ visible: true });
const card = (page: Page, game: Game) =>
  page.getByTestId(`game-card-${game.id}`).filter({ visible: true });
const top = (scroller: Locator) => scroller.evaluate((el) => el.scrollTop);

/** Stops moving, then stays there across a poll's worth of re-renders. */
async function settled(scroller: Locator): Promise<number> {
  let last = -1;
  await expect
    .poll(async () => {
      const now = await top(scroller);
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

async function expectLanded(page: Page, user: ScratchUser, game: Game) {
  await expect(card(page, game).getByTestId(`game-card-row-${user.user.id}`)).toBeInViewport({
    ratio: 1,
  });
  await expect(
    page.getByTestId(`game-card-body-${game.id}`).filter({ visible: true }),
  ).toBeInViewport({ ratio: 1 });
  expect(await settled(list(page))).toBeGreaterThan(0);
}

let refetches = 0;
/** Refetches every active query, as coming back to the tab does. */
async function refetch(page: Page) {
  // Past the queries' 30s stale time.
  refetches += 1;
  await page.clock.setFixedTime(new Date(Date.parse(`${TODAY}T12:00:00Z`) + refetches * 60_000));
  const read = page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/games");
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await read;
}

const users: ScratchUser[] = [];
async function player(page: Page, name: string) {
  const user = await mintScratchUser(name, "highscore");
  users.push(user);
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00Z`));
  await page.setViewportSize({ width: 390, height: 700 });
  await signIn(page, user);
  return user;
}
test.afterEach(() => deleteScratchUsers(users.splice(0)));

test("Add score lands on the detected game, then on a hand-picked one, once each", async ({
  page,
}) => {
  const me = await player(page, "Landing share");
  const games = await library(me, "https://maptap.gg", "https://cliffle.net");
  const [mapTap, cliffle] = games.slice(-2) as [Game, Game];
  await page.goto("/");
  await expect(card(page, mapTap)).not.toBeInViewport();

  await page.getByTestId("home-paste-score").click();
  await page.getByTestId("share-game-score-input").fill(maptap(770));
  await page.getByTestId("share-game-post-suggestion").click();
  await expectLanded(page, me, mapTap);

  // Used up: scrolling away sticks through a refetch.
  await list(page).hover();
  await page.mouse.wheel(0, -10_000);
  await refetch(page);
  await expect.poll(() => settled(list(page))).toBe(0);

  // Wide layout, and a game picked from the list.
  await page.setViewportSize({ width: 1100, height: 600 });
  await expect(card(page, cliffle)).not.toBeInViewport();
  await page.getByTestId("games-post").filter({ visible: true }).click();
  await page.getByTestId("share-game-score-input").filter({ visible: true }).fill("Solved in 4");
  await page.getByTestId(`share-game-row-${cliffle.id}`).filter({ visible: true }).click();
  await page.getByTestId("share-game-post-suggestion").filter({ visible: true }).click();
  await expectLanded(page, me, cliffle);
});

test("a game posted for the first time is followed to the end of the list", async ({ page }) => {
  const me = await player(page, "Landing new");
  await library(me);
  await page.goto("/");
  await expect(list(page)).toBeVisible();
  // Hold the save so the provisional card shows first.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/games/*/scores", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.fallback();
  });
  await page.getByTestId("home-paste-score").click();
  await page.getByTestId("share-game-score-input").fill(maptap(640));
  await page.getByTestId("share-game-post-suggestion").click();
  await expect(page.getByText("Final score: 640").filter({ visible: true })).toBeInViewport();
  release();
  const mine = async () =>
    (await api<{ games: { game: Game }[] }>(me, "GET", `/v1/games?period=${TODAY}`)).games.at(-1)
      ?.game;
  await expect.poll(async () => (await mine())?.title).toBe("MapTap");
  await expectLanded(page, me, (await mine()) as Game);
});

test("the return-from-play sheet lands on the played game, or the one it redirects to", async ({
  page,
}) => {
  const me = await player(page, "Landing play");
  const games = await library(me, "https://maptap.gg", "https://cliffle.net");
  const [mapTap, cliffle] = games.slice(-2) as [Game, Game];
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.goto("/");
  const play = async (game: Game) => {
    await page.getByTestId(`game-card-play-${game.id}`).click();
    await list(page).evaluate((el) => el.scrollTo({ top: 0 }));
    await refetch(page);
    await expect(page.getByTestId("game-paste-input")).toBeVisible();
  };
  await play(cliffle);
  await page.getByTestId("game-paste-input").fill("Solved in 4");
  await page.getByTestId("game-paste-submit").click();
  await expectLanded(page, me, cliffle);

  await play(games[0] as Game);
  await page.getByTestId("game-paste-input").fill(maptap(710));
  await page.getByTestId("game-paste-check-post-there").click();
  await expectLanded(page, me, mapTap);
});

test("the board scrolls to my new row, not for a note, and follows a redirect", async ({
  page,
}) => {
  const me = await player(page, "Landing board");
  const mapTap = await add(me, "https://maptap.gg");
  const cliffle = await add(me, "https://cliffle.net");
  const { token } = await api<{ token: string }>(me, "POST", "/v1/friends/invite");
  const friendScores = (friend: ScratchUser, score: number) =>
    api(friend, "PUT", `/v1/games/${mapTap.id}/scores`, {
      periodKey: TODAY,
      scoreRaw: maptap(score),
    });
  for (let i = 0; i < 6; i++) {
    const friend = await mintScratchUser(`Landing friend ${i}`, "highscore");
    users.push(friend);
    await api(friend, "POST", `/v1/friends/requests/${token}/accept`);
    await add(friend, "https://maptap.gg");
    if (i < 4) await friendScores(friend, 900 - i);
  }
  await page.setViewportSize({ width: 390, height: 440 });
  await page.goto(`/games/${mapTap.id}?date=${TODAY}`);
  const board = page.getByTestId("game-board-scroll").filter({ visible: true });
  const row = page.getByTestId(`game-board-row-${me.user.id}`).filter({ visible: true });
  const input = page.getByTestId("game-board-paste-input").filter({ visible: true });
  await input.fill(maptap(100));
  await page.getByTestId("game-board-paste-submit").click();
  await expect(row).toBeInViewport({ ratio: 1 });
  expect(await settled(board)).toBeGreaterThan(0);

  // A note is not a post.
  await page.getByTestId("game-board-edit-score").click();
  await page.getByTestId("game-board-note-input").fill("no hints");
  await board.evaluate((el) => el.scrollTo({ top: 0 }));
  await page.getByTestId("game-board-note-input").press("Enter");
  await expect(row.getByText("no hints")).toBeAttached();
  const before = await settled(board);
  await refetch(page);
  expect(await settled(board)).toBe(before);

  // Pasted on the wrong board: the right one opens at my row, and keeps it in
  // view when its refresh adds scores posted since it was last read.
  await page.getByTestId("game-board-back").filter({ visible: true }).click();
  await page.getByTestId(`game-card-body-${cliffle.id}`).filter({ visible: true }).click();
  await input.fill(maptap(120));
  for (const [i, friend] of users.slice(-2).entries()) await friendScores(friend, 850 - i);
  // Slow enough that the board first shows the standings it already had.
  await page.route("**/v1/games/*/{scores,leaderboard?**}", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fallback();
  });
  // As Safari and the iOS app: no help from Chrome's scroll anchoring.
  await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
  await page.getByTestId("game-board-check-post-there").click();
  await expect(page).toHaveURL(new RegExp(mapTap.id));
  await expect(page.getByText("Final score: 849").filter({ visible: true })).toBeAttached();
  await settled(board);
  await expect(row).toBeInViewport({ ratio: 1 });
});
