import {
  api,
  expect,
  mintScratchUser,
  newLanedContext,
  type ScratchUser,
  seedSession,
  test,
} from "./helpers";

// Sending a poke or challenge never needs the sender's notifications, and the
// one place that offers them is a dismissible card in the inbox
// (apps/highscore/CLAUDE.md → "Pokes and challenges client", "Play reminders").
const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const WORDLE_URL = "https://www.nytimes.com/games/wordle";
const today = () => new Date().toISOString().slice(0, 10);
const share = (n: number) => `Wordle 1,650 ${n}/6`;

interface World {
  viewer: ScratchUser;
  friend: ScratchUser;
  gameId: string;
}

/** Two friends who both posted Wordle today. Neither has a device registered. */
async function makeWorld(): Promise<World> {
  const mk = (name: string) => mintScratchUser(name, { displayName: name, client: "highscore" });
  const viewer = await mk("Poker");
  const friend = await mk("Pokee");
  await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
  await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
  const { game } = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
    url: WORDLE_URL,
  });
  await api(friend, "POST", "/v1/games", { url: WORDLE_URL });
  await api(viewer, "PUT", `/v1/games/${game.id}/scores`, {
    periodKey: today(),
    scoreRaw: share(4),
  });
  await api(friend, "PUT", `/v1/games/${game.id}/scores`, {
    periodKey: today(),
    scoreRaw: share(3),
  });
  return { viewer, friend, gameId: game.id };
}

async function destroy(world: World | null) {
  for (const user of world ? [world.viewer, world.friend] : []) {
    await api(user, "DELETE", "/v1/users/me").catch(() => undefined);
  }
}

test("a sender with no notifications pokes on the first tap", async ({ page }) => {
  let world: World | null = null;
  try {
    world = await makeWorld();
    const { viewer, friend } = world;
    const sends: number[] = [];
    const pushCalls: string[] = [];
    page.on("response", (res) => {
      if (res.request().method() === "POST" && /\/nudges$/.test(res.url()))
        sends.push(res.status());
    });
    page.on("request", (req) => {
      if (/push-token|notification-prefs|push-prompt/.test(req.url())) pushCalls.push(req.url());
    });
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    // The dev push fake stands in for an iPhone that was never asked: the old
    // gate opened its sheet here, and plain web toasted "Download HighScore".
    await page.goto(`${highscore}/?fakePushSupported=1`);
    await page.getByRole("button", { name: "Poke Pokee" }).first().click();
    await expect(page.getByTestId("toast-success")).toHaveText("You poked Pokee");
    await expect.poll(() => sends).toEqual([201]);
    await expect(page.getByTestId("push-for-pokes-message")).toHaveCount(0);
    await expect(page.getByText(/Download HighScore/)).toHaveCount(0);
    const inbox = await api<{ items: { kind: string }[] }>(friend, "GET", "/v1/inbox");
    expect(inbox.items.filter((i) => i.kind === "poke")).toHaveLength(1);
    // Nothing asked for, registered or switched on along the way.
    expect(pushCalls).toEqual([]);
    const prefs = await api<{ playReminderEnabled: boolean }>(
      viewer,
      "GET",
      "/v1/me/notification-prefs",
    );
    expect(prefs.playReminderEnabled).toBe(false);
  } finally {
    await destroy(world);
  }
});

test("the inbox offers notifications once, quietly, and a dismissal sticks", async ({ page }) => {
  let world: World | null = null;
  try {
    world = await makeWorld();
    const { viewer, friend, gameId } = world;
    await api(friend, "POST", `/v1/games/${gameId}/nudges`, {
      userId: viewer.user.id,
      periodKey: today(),
    });
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    const card = page.getByTestId("poke-alerts-invite");

    // Web cannot receive pushes: no card, even with a new poke.
    await page.goto(`${highscore}/inbox`);
    await expect(page.getByText("poked you in")).toBeVisible();
    await expect(page.getByTestId("inbox-list")).toBeVisible();
    await expect(card).toHaveCount(0);

    // A device that was never asked (dev fake), nothing new since that open: no card.
    await page.goto(`${highscore}/inbox?fakePushSupported=1`);
    await expect(page.getByText("poked you in")).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(card).toHaveCount(0);

    // A new challenge arrives: the card shows on the home's inbox visit, never on the home.
    const second = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: "https://maptap.gg",
    });
    await api(friend, "POST", "/v1/games", { url: "https://maptap.gg" });
    await api(friend, "POST", `/v1/games/${second.game.id}/nudges`, {
      userId: viewer.user.id,
      periodKey: today(),
    });
    await page.goto(`${highscore}/?fakePushSupported=1`);
    await expect(page.getByRole("button", { name: /Inbox/ })).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page.getByTestId("play-reminder-prompt")).toHaveCount(0);
    await page.goto(`${highscore}/inbox?fakePushSupported=1`);
    await expect(card).toBeVisible();
    await expect(card).toContainText("Get notified when friends poke or challenge you");
    await expect(page.getByTestId("poke-alerts-invite-turn-on")).toBeVisible();

    await page.getByTestId("poke-alerts-invite-dismiss").click();
    await expect(card).toHaveCount(0);
    // The card hides before its save reaches the server.
    await expect
      .poll(async () => {
        const { flags } = await api<{ flags: Record<string, { choice?: string }> }>(
          viewer,
          "GET",
          "/v1/users/me/flags",
        );
        return flags["push.poke-alerts-invite"]?.choice;
      })
      .toBe("dismissed");

    // Another new one, a fresh load: it stays gone, and sending still works.
    const third = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/connections",
    });
    await api(friend, "POST", "/v1/games", { url: "https://www.nytimes.com/games/connections" });
    await api(friend, "POST", `/v1/games/${third.game.id}/nudges`, {
      userId: viewer.user.id,
      periodKey: today(),
    });
    await page.goto(`${highscore}/inbox?fakePushSupported=1`);
    await expect(page.getByTestId("inbox-list")).toBeVisible();
    await expect(page.getByText("challenged you to").first()).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(card).toHaveCount(0);
    const sent = await api<{ kind: string }>(viewer, "POST", `/v1/games/${gameId}/nudges`, {
      userId: friend.user.id,
      periodKey: today(),
    });
    expect(sent.kind).toBe("poke");
  } finally {
    await destroy(world);
  }
});

test("an answer to the inbox card outlives a late or stale seen write", async ({ browser }) => {
  const FLAG = "push.poke-alerts-invite";
  let world: World | null = null;
  try {
    world = await makeWorld();
    const { viewer, friend, gameId } = world;
    const stored = async () =>
      (
        await api<{ flags: Record<string, { choice?: string; shown?: number }> }>(
          viewer,
          "GET",
          "/v1/users/me/flags",
        )
      ).flags[FLAG];
    const open = async () => {
      const context = await newLanedContext(browser, { viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
      await seedSession(page, viewer.token);
      return page;
    };
    await api(friend, "POST", `/v1/games/${gameId}/nudges`, {
      userId: viewer.user.id,
      periodKey: today(),
    });

    // Hold the card's "seen" write so its answer reaches the API first.
    const page = await open();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const arrived: string[] = [];
    await page.route(`**/v1/users/me/flags/${FLAG}`, async (route) => {
      const request = route.request();
      if (request.method() !== "PUT") return route.continue();
      const body = request.postDataJSON() as { value: { choice?: string } };
      const kind = body.value.choice ?? "seen";
      if (kind === "seen") await held;
      const response = await route.fetch();
      arrived.push(kind);
      await route.fulfill({ response });
    });
    await page.goto(`${highscore}/inbox?fakePushSupported=1`);
    const card = page.getByTestId("poke-alerts-invite");
    await expect(card).toBeVisible();
    await page.getByTestId("poke-alerts-invite-dismiss").click();
    // Gone on the tap, with the seen write still out.
    await expect(card).toHaveCount(0);
    await expect.poll(() => arrived).toEqual(["dismissed"]);
    release();
    await expect.poll(() => arrived).toEqual(["dismissed", "seen"]);
    expect(await stored()).toMatchObject({ choice: "dismissed", shown: 1 });

    // What a device that read the flags before the answer would send.
    await api(viewer, "PUT", `/v1/users/me/flags/${FLAG}`, {
      value: { shown: 1, lastShownAt: new Date().toISOString() },
    });
    expect(await stored()).toMatchObject({ choice: "dismissed", shown: 1 });

    // A new challenge on a fresh load: the card stays gone.
    const second = await api<{ game: { id: string } }>(viewer, "POST", "/v1/games", {
      url: "https://maptap.gg",
    });
    await api(friend, "POST", "/v1/games", { url: "https://maptap.gg" });
    await api(friend, "POST", `/v1/games/${second.game.id}/nudges`, {
      userId: viewer.user.id,
      periodKey: today(),
    });
    const later = await open();
    await later.goto(`${highscore}/inbox?fakePushSupported=1`);
    await expect(later.getByText("challenged you to").first()).toBeVisible();
    await later.waitForTimeout(1500);
    await expect(later.getByTestId("poke-alerts-invite")).toHaveCount(0);
  } finally {
    await destroy(world);
  }
});

test("Turn on answers the inbox card on the tap and changes no preference", async ({ page }) => {
  let world: World | null = null;
  try {
    world = await makeWorld();
    const { viewer, friend, gameId } = world;
    await api(friend, "POST", `/v1/games/${gameId}/nudges`, {
      userId: viewer.user.id,
      periodKey: today(),
    });
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, viewer.token);
    await page.goto(`${highscore}/inbox?fakePushSupported=1`);
    const card = page.getByTestId("poke-alerts-invite");
    await expect(card).toBeVisible();
    await page.getByTestId("poke-alerts-invite-turn-on").click();
    await expect(card).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (
            await api<{ flags: Record<string, { choice?: string; shown?: number }> }>(
              viewer,
              "GET",
              "/v1/users/me/flags",
            )
          ).flags["push.poke-alerts-invite"],
      )
      .toMatchObject({ choice: "turn_on", shown: 1 });
    const prefs = await api<{ playReminderEnabled: boolean; pokesEnabled: boolean | null }>(
      viewer,
      "GET",
      "/v1/me/notification-prefs",
    );
    expect(prefs.playReminderEnabled).toBe(false);
  } finally {
    await destroy(world);
  }
});

test("the daily-reminder sheet never follows the inbox card", async ({ browser }) => {
  const mk = (name: string) => mintScratchUser(name, { displayName: name, client: "highscore" });
  const users: ScratchUser[] = [];
  const fermi = (score: string) =>
    `Fermi · No. 107\n01 ↓ 2.43×\n02 ↑ 2.00×\n03 ↑ 1.07×\n─────────\n${score}× score · top 5%\n<https://fermi.gg/s/daily>`;
  /** Post Fermi from its board, on a device that was never asked (dev fake). */
  const postFermi = async (page: import("@playwright/test").Page, score: string) => {
    await page.getByTestId("game-board-paste-input").fill(fermi(score));
    await page.getByRole("button", { name: "Post score", exact: true }).click();
    await expect(page.getByTestId("game-board-paste-input")).toHaveCount(0);
  };
  try {
    const control = await mk("Control");
    const viewer = await mk("Invited");
    const friend = await mk("Sender");
    users.push(control, viewer, friend);
    await api(viewer, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    const { game } = await api<{ game: { id: string } }>(control, "POST", "/v1/games", {
      url: "https://fermi.gg",
    });
    await api(viewer, "POST", "/v1/games", { url: "https://fermi.gg" });
    await api(friend, "POST", "/v1/games", { url: "https://fermi.gg" });
    await api(friend, "POST", `/v1/games/${game.id}/nudges`, {
      userId: viewer.user.id,
      periodKey: today(),
    });
    const board = `${highscore}/games/${game.id}?date=${today()}&fakePushSupported=1`;
    const open = async (user: ScratchUser) => {
      const context = await newLanedContext(browser, { viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
      await seedSession(page, user.token);
      return { context, page };
    };

    // Someone who has seen no ask: the sheet follows their first post, as before.
    const a = await open(control);
    await a.page.goto(board);
    await postFermi(a.page, "1.73");
    await expect(a.page.getByTestId("play-reminder-turn-on")).toBeVisible();
    await a.context.close();

    // Someone who just saw the inbox card: no sheet after a post in that session.
    const b = await open(viewer);
    await b.page.goto(`${highscore}/inbox?fakePushSupported=1`);
    await expect(b.page.getByTestId("poke-alerts-invite")).toBeVisible();
    await b.page.getByText("challenged you to").click();
    await postFermi(b.page, "2.10");
    await b.page.waitForTimeout(3000);
    await expect(b.page.getByTestId("play-reminder-turn-on")).toHaveCount(0);
    await b.context.close();

    // The card is still unanswered (only seen) and the reminder was never offered.
    const { flags } = await api<{ flags: Record<string, { shown?: number; choice?: string }> }>(
      viewer,
      "GET",
      "/v1/users/me/flags",
    );
    expect(flags["push.poke-alerts-invite"]).toMatchObject({ shown: 1 });
    expect(flags["push.poke-alerts-invite"]?.choice).toBeUndefined();
    expect(flags["games.play-reminder-prompted"]).toBeUndefined();
  } finally {
    for (const user of users) await api(user, "DELETE", "/v1/users/me").catch(() => undefined);
  }
});

// The Games home notice for players the old rule stopped (apps/highscore/CLAUDE.md →
// "Play reminders"). Who is in the audience is a server rule over activity days
// from before the change, which a browser test cannot backdate; that rule is
// covered against real SQL in apps/backend/src/routes/v1/pokes-notice.test.ts.
// Here the answer for one account is supplied and everything else is real.
test("the home notice is never on the website or for a new account, and a close sticks", async ({
  browser,
}) => {
  const NOTICE_FLAG = "games.pokes-without-notifications-notice";
  let world: World | null = null;
  try {
    world = await makeWorld();
    const { viewer, friend } = world;
    // A second game to post to, and the post-score reminder sheet already
    // answered so it does not open over the home.
    await api(viewer, "POST", "/v1/games", { url: "https://maptap.gg" });
    await api(viewer, "PUT", "/v1/users/me/flags/games.play-reminder-prompted", {
      value: { choice: "not_now", at: new Date().toISOString() },
    });
    const day = new Date().toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    const mapTapShare = `www.maptap.gg ${day}\n100🎯 95🏆 94🏅 52😔 77😂\nFinal score: 770`;
    const open = async (inAudience: boolean) => {
      const context = await newLanedContext(browser, { viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
      await seedSession(page, viewer.token);
      const asked: string[] = [];
      page.on("request", (req) => {
        if (/\/v1\/me\/pokes-notice/.test(req.url())) asked.push(req.method());
      });
      if (inAudience) {
        await page.route("**/v1/me/pokes-notice", (route) =>
          route.fulfill({ json: { show: true } }),
        );
        // The update nudge is the operator's setting, so supply one here too.
        await page.route("**/v1/client/release?*", (route) =>
          route.fulfill({
            json: {
              latestVersion: "1.3.0",
              minimumVersion: null,
              storeUrl: "https://apps.apple.com/app/id1",
              message: null,
            },
          }),
        );
      }
      const visit = async (path: string) => {
        asked.length = 0;
        await page.goto(`${highscore}${path}`);
        // The friend's poke hand, whatever it reads once a poke has gone out.
        await expect(page.getByRole("button", { name: /Pokee/ }).first()).toBeVisible();
        await page.waitForTimeout(1500);
      };
      return { page, asked, visit, context };
    };

    // The website has no notifications to be off: nothing shown, nothing asked.
    const web = await open(true);
    await web.visit("/");
    await expect(web.page.getByTestId("pokes-notice")).toHaveCount(0);
    expect(web.asked).toEqual([]);
    await web.context.close();

    // A new account on a build with push asks, and the real server says no.
    const fresh = await open(false);
    await fresh.visit("/?fakePushSupported=1");
    expect(fresh.asked).toEqual(["GET"]);
    await expect(fresh.page.getByTestId("pokes-notice")).toHaveCount(0);
    expect(await api(viewer, "GET", "/v1/me/pokes-notice")).toEqual({ show: false });
    await fresh.context.close();

    // An account the server names, on a phone that was never asked.
    const { page, asked, visit } = await open(true);
    const pushCalls: string[] = [];
    page.on("request", (req) => {
      if (/push-token|notification-prefs|push-prompt/.test(req.url())) pushCalls.push(req.url());
    });
    // An older binary too, so the update banner is also due: one at a time.
    const phone = "/?fakePushSupported=1&fakeInstalledVersion=1.2.0";
    const updateBanner = page.getByTestId("app-update-banner");
    await visit(phone);
    const notice = page.getByTestId("pokes-notice");
    await expect(notice).toHaveText(
      "You can now send pokes and challenges without turning on notifications.",
    );
    await expect(updateBanner).toHaveCount(0);
    // One control, and it is a full-size target.
    await expect(notice.getByRole("button")).toHaveCount(1);
    const close = page.getByTestId("pokes-notice-dismiss");
    const box = await close.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);

    // It is not in the way of a send, and a send does not close it.
    await page.getByRole("button", { name: "Poke Pokee" }).first().click();
    await expect(page.getByTestId("toast-success")).toHaveText("You poked Pokee");
    const inbox = await api<{ items: { kind: string }[] }>(friend, "GET", "/v1/inbox");
    expect(inbox.items.filter((i) => i.kind === "poke")).toHaveLength(1);
    await expect(notice).toBeVisible();

    // A post from the home lands on a second home, with the first still
    // mounted under it on the website. The notice stays where it was, the
    // post lands on its game, and a close in front clears both homes.
    const mine = page.getByTestId(`game-card-row-${viewer.user.id}`).filter({ visible: true });
    await page.getByTestId("home-paste-score").click();
    await page.getByTestId("share-game-score-input").fill(mapTapShare);
    await page.getByTestId("share-game-post-suggestion").click();
    await expect(mine.filter({ hasText: "Final score: 770" })).toBeInViewport();
    const inFront = page.getByTestId("pokes-notice-dismiss").filter({ visible: true });
    await expect(inFront).toBeVisible();

    await inFront.click();
    await expect(notice).toHaveCount(0);
    // Nothing takes its place under the same finger.
    await page.waitForTimeout(1000);
    await expect(updateBanner).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await api<{ flags: Record<string, unknown> }>(viewer, "GET", "/v1/users/me/flags"))
            .flags[NOTICE_FLAG],
      )
      .toMatchObject({ dismissedAt: expect.any(String) });
    // It informed and nothing else: no ask, no device, no preference.
    expect(pushCalls).toEqual([]);

    // A reload does not even ask again, whatever the server would say, and
    // the announcement that waited is back.
    await visit(phone);
    await expect(notice).toHaveCount(0);
    expect(asked).toEqual([]);
    await expect(updateBanner).toBeVisible();
  } finally {
    await destroy(world);
  }
});
