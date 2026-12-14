import {
  api,
  assertSameDatabase,
  deleteScratchUsers,
  expect,
  mintScratchUser,
  newSignedInContext,
  type ScratchUser,
  signIn,
  snap,
  sql,
  test,
} from "./support";

// HighScore browser smoke: a score post whose first response is lost (the
// server stored it, the browser saw a 503) recovers through the toast's
// Retry and leaves exactly one stored score; and a friend invite link is
// accepted by a second scratch user. `pnpm smoke highscore`.

// MapTap is a catalog game seeded by migrations, with a deterministic parser
// ("Final score: N"), so a fresh database can post to it with no model call.
const GAME_URL = "https://maptap.gg";
const SHARE_TEXT = "www.maptap.gg Dec 14\n100🎯 95🏆 94🏅 52😔 77😂\nFinal score: 770";

test("a lost score response recovers with Retry and stores exactly one score", async ({
  page,
}, testInfo) => {
  const users: ScratchUser[] = [];
  try {
    const player = await mintScratchUser("HS Player", "highscore");
    users.push(player);
    await assertSameDatabase(player);
    const { game } = await api<{ game: { id: string; title: string } }>(
      player,
      "POST",
      "/v1/games",
      { url: GAME_URL },
    );
    // Freeze the device date across the failed write, retry and reload.
    const today = "2026-12-14";
    await page.clock.setFixedTime(new Date(`${today}T12:00:00Z`));

    // The first PUT reaches the server (and is stored), but the browser is
    // told 503: a lost response. Every later PUT passes through untouched.
    const puts: number[] = [];
    await page.route(`**/v1/games/${game.id}/scores`, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      if (puts.length > 0) {
        puts.push(0);
        return route.fallback();
      }
      const real = await route.fetch();
      puts.push(real.status());
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "smoke: response dropped" }),
      });
    });

    await signIn(page, player);
    await page.goto(`/games/${game.id}`);
    await expect(page.getByTestId("game-board-paste-input")).toBeVisible();
    await page.getByTestId("game-board-paste-input").fill(SHARE_TEXT);
    await page.getByTestId("game-board-paste-submit").click();

    const failure = page.getByTestId("toast-danger").filter({ hasText: "Couldn't save" });
    await expect(failure).toBeVisible();
    expect(puts, "the first post reached the server and was stored").toEqual([200]);
    await snap(page, testInfo, "highscore-retry-offered");

    const retried = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" && new URL(r.url()).pathname.endsWith(`/${game.id}/scores`),
    );
    await failure.getByRole("button", { name: "Retry" }).click();
    expect((await retried).status()).toBe(200);
    expect(puts).toHaveLength(2);
    await expect(failure).toHaveCount(0);
    await expect(page.getByTestId(`game-board-value-${player.user.id}`)).toContainText("770");

    // The server agrees: one row on the board, one row in the table.
    const board = await api<{ entries: { userId: string; scoreValue: number | null }[] }>(
      player,
      "GET",
      `/v1/games/${game.id}/leaderboard?period=${today}`,
    );
    const mine = board.entries.filter((e) => e.userId === player.user.id);
    expect(mine.map((e) => e.scoreValue)).toEqual([770]);
    const rows = await sql<{ n: number; period: string }>(
      "select count(*)::int as n, max(period_key) as period from game_scores where user_id = $1 and game_id = $2",
      [player.user.id, game.id],
    );
    expect(rows[0]).toEqual({ n: 1, period: today });

    await page.reload();
    await expect(page.getByTestId(`game-board-value-${player.user.id}`)).toContainText("770");
    await snap(page, testInfo, "highscore-score-persisted");
  } finally {
    await deleteScratchUsers(users);
  }
});

test("a friend invite link is accepted by a signed-in player", async ({
  browser,
  pageErrors,
}, testInfo) => {
  const users: ScratchUser[] = [];
  try {
    const inviter = await mintScratchUser("HS Inviter", "highscore");
    users.push(inviter);
    const invitee = await mintScratchUser("HS Invitee", "highscore");
    users.push(invitee);
    const invite = await api<{ token: string; url: string }>(inviter, "POST", "/v1/friends/invite");
    expect(new URL(invite.url).pathname).toBe(`/friends/accept/${invite.token}`);

    const context = await newSignedInContext(browser, invitee, pageErrors);
    try {
      const page = await context.newPage();
      await page.goto(`/friends/accept/${invite.token}`);
      await expect(page.getByTestId("friend-accept")).toContainText("Smoke HS Inviter invited you");
      await snap(page, testInfo, "highscore-invite-landing");
      await page.getByTestId("friend-accept-button").click();
      await expect(page.getByTestId("friend-accept-picker")).toContainText("You're friends with");
      await snap(page, testInfo, "highscore-invite-accepted");
    } finally {
      await context.close();
    }

    const { friends } = await api<{ friends: { userId: string }[] }>(invitee, "GET", "/v1/friends");
    expect(friends.map((f) => f.userId)).toEqual([inviter.user.id]);
    const rows = await sql<{ n: number }>(
      "select count(*)::int as n from friendships where (user_low = $1 and user_high = $2) or (user_low = $2 and user_high = $1)",
      [inviter.user.id, invitee.user.id],
    );
    expect(rows[0]?.n).toBe(1);
  } finally {
    await deleteScratchUsers(users);
  }
});
