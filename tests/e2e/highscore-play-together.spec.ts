import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { api, expect, mintScratchUser, newLanedContext, seedSession, test, toast } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("a friend can accept on the score in one tap from an empty home", async ({
  page,
  browser,
}) => {
  const maya = await mintScratchUser("Sender", { client: "highscore", displayName: "Maya" });
  const alex = await mintScratchUser("Recipient", { client: "highscore", displayName: "Alex" });
  const viewer = await mintScratchUser("Viewer", { client: "highscore", displayName: "Quinn" });
  const audience = await newLanedContext(browser);
  const second = await newLanedContext(browser);
  try {
    await api(maya, "POST", "/v1/friends/requests", { userId: alex.user.id });
    await api(alex, "POST", "/v1/friends/requests", { userId: maya.user.id });
    await api(maya, "POST", "/v1/games", { url: "https://www.nytimes.com/games/wordle" });
    await api(viewer, "POST", "/v1/games", { url: "https://www.nytimes.com/games/wordle" });
    await api(viewer, "POST", "/v1/friends/requests", { userId: alex.user.id });
    await api(alex, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await seedSession(page, maya.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/share`);
    await page
      .getByTestId("share-game-score-input")
      .fill("Wordle 1,646 3/6\n\n⬛🟨⬛⬛⬛\n🟩🟩⬛🟩⬛\n🟩🟩🟩🟩🟩");
    await page.getByTestId("share-game-note").fill("Teamwork!");
    await page.getByTestId("score-choose-teammates").click();
    await page.getByRole("button", { name: "Add Alex" }).click();
    await page.getByRole("button", { name: "Close picker" }).click();
    await page.getByRole("button", { name: "Post & invite" }).click();
    await expect(page.getByTestId("pending-invites")).toHaveText("Waiting for Alex");
    await expect(page.getByTestId("crosspost-names")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Played together|Invite another/ })).toHaveCount(
      0,
    );

    await seedSession(second, alex.token);
    const friend = await second.newPage();
    await friend.setViewportSize({ width: 375, height: 667 });
    await friend.goto(`${highscore}/`);
    const solo = friend.getByTestId(`game-card-row-${maya.user.id}`);
    await expect(solo.getByTestId(`game-card-value-${maya.user.id}`)).toHaveText("3");
    await expect(solo.getByText("Teamwork!")).toBeVisible();
    await expect(friend.getByTestId("crosspost-names")).toHaveCount(0);
    const invitation = solo.getByTestId("score-invite");
    await expect(invitation).toContainText("Maya invited you to post together");
    await expect(invitation.getByRole("button")).toHaveCount(2);
    const accept = invitation.getByRole("button", { name: "Accept invitation to post with Maya" });
    await expect(accept).toBeInViewport();
    await expect(
      invitation.getByRole("button", { name: "Decline invitation from Maya" }),
    ).toBeInViewport();
    await accept.click();
    await expect(friend.getByTestId("score-invite")).toHaveCount(0);
    await expect(friend.getByTestId(`game-card-row-${maya.user.id}`)).toContainText("Maya & Alex");
    await expect(page.getByTestId(`game-card-row-${maya.user.id}`)).toContainText("Maya & Alex", {
      timeout: 15000,
    });
    await expect(page.getByTestId("pending-invites")).toHaveCount(0);
    await friend.getByRole("button", { name: "Open Wordle board" }).click();
    await expect(friend.getByTestId(`game-board-value-${maya.user.id}`)).toHaveText("3");
    await expect(friend.getByTestId(`game-board-note-${alex.user.id}`)).toHaveCount(0);
    await expect(friend.getByTestId(`game-board-note-${maya.user.id}`)).toContainText("Teamwork!");
    await friend.getByTestId(`game-board-note-${maya.user.id}`).click();
    await expect(friend.getByRole("heading", { name: "Maya & Alex" })).toBeVisible();
    await expect(friend.getByText("Visible to friends of every player")).toBeVisible();
    await friend.getByTestId("reply-input").fill("That was close!");
    await friend.getByRole("button", { name: "Send reply" }).click();
    await expect(friend.getByText("That was close!")).toBeVisible();
    await friend.getByRole("button", { name: "Close replies" }).click();
    await expect(friend.getByTestId("game-board-paste-slot")).toHaveCount(0);
    await expect(friend.getByTestId("game-board-edit-score")).toHaveCount(0);

    // A new paste from the share sheet cannot replace a teammate's score.
    await friend.goto(`${highscore}/share`);
    await friend.getByTestId("share-game-score-input").fill(wordleResult);
    await expect(friend.getByRole("button", { name: "Open shared score" })).toBeVisible();
    await expect(friend.getByTestId("score-choose-teammates")).toHaveCount(0);
    await expect(friend.getByTestId("share-game-post-suggestion")).toHaveCount(0);
    await friend.getByRole("button", { name: "Open shared score" }).click();
    await expect(friend.getByTestId("shared-score-actions")).toBeVisible();

    // Quinn only knows Alex. The byline and photo follow their friendship,
    // while the original score still opens Maya's conversation.
    const avatarUrl = `data:image/png;base64,${readFileSync("apps/highscore/assets/icon.png", "base64")}`;
    await api(alex, "PATCH", "/v1/users/me", { avatarUrl });
    await seedSession(audience, viewer.token);
    const observer = await audience.newPage();
    const picture = observer.waitForResponse(
      (response) => response.url().includes(`/users/${alex.user.id}/avatar?v=`) && response.ok(),
    );
    await observer.goto(`${highscore}/`);
    await expect(observer.getByTestId("crosspost-names")).toHaveText("Alex & Maya");
    await picture;
    await expect(observer.getByTestId(`game-card-avatar-${maya.user.id}`)).toHaveAttribute(
      "aria-label",
      "Alex's profile picture",
    );
    await expect(observer.getByText("Teamwork!")).toBeVisible();
    await observer.getByTestId(`game-card-replies-${maya.user.id}`).click();
    await expect(observer.getByRole("heading", { name: "Alex & Maya" })).toBeVisible();
    await expect(observer.getByText("That was close!")).toBeVisible();
    await observer.getByRole("button", { name: "Close replies" }).click();
    await observer.getByRole("button", { name: "Open Wordle board" }).click();
    // The home stays mounted under the board, so look in the board's own row.
    await expect(
      observer.getByTestId(`game-board-row-${maya.user.id}`).getByTestId("crosspost-names"),
    ).toHaveText("Alex & Maya");
    await expect(observer.getByTestId("game-board-edit-score")).toHaveCount(0);
    await observer.getByRole("button", { name: "View Alex's profile" }).click();
    await expect(observer).toHaveURL(`${highscore}/friends/${alex.user.id}`);

    // Now Quinn knows both players. The single result and note must both survive.
    await api(viewer, "POST", "/v1/friends/requests", { userId: maya.user.id });
    await api(maya, "POST", "/v1/friends/requests", { userId: viewer.user.id });
    await observer.goto(`${highscore}/`);
    await expect(observer.getByTestId("crosspost-names")).toHaveText("Maya & Alex");
    await expect(observer.getByTestId(`game-card-avatar-${maya.user.id}`)).toHaveText("M");
    await expect(observer.locator('[data-testid^="game-card-row-"]')).toHaveCount(1);
    await observer.getByRole("button", { name: "Open Wordle board" }).click();
    await expect(observer.getByTestId(`game-board-note-${maya.user.id}`)).toContainText(
      "Teamwork!",
    );
    await expect(observer.locator('[data-testid^="game-board-value-"]')).toHaveCount(1);
    await expect(observer.getByTestId("shared-score-actions")).toHaveCount(0);
    await page.getByRole("button", { name: "Open Wordle board" }).click();
    await page.getByRole("button", { name: "Manage players" }).click();
    await page.getByRole("button", { name: "Remove Alex from score" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByTestId("game-board-edit-score").click();
    await expect(page.getByText("Changes apply to all players")).toBeVisible();
    await page
      .getByTestId("game-board-paste-input")
      .fill("Wordle 1,646 2/6\n\n⬛🟨⬛⬛⬛\n🟩🟩🟩🟩🟩");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId(`game-board-value-${maya.user.id}`)).toHaveText("2");
    await friend.reload();
    await expect(friend.getByTestId(`game-board-value-${maya.user.id}`)).toHaveText("2");
    await friend.getByRole("button", { name: "Leave shared score" }).click();
    await friend.getByRole("button", { name: "Leave score", exact: true }).click();
    await expect(friend.getByTestId("crosspost-names")).toHaveCount(0);
    await expect(friend.getByTestId("game-board-paste-slot")).toBeVisible();
    await observer.reload();
    await expect(observer.getByTestId(`game-board-value-${maya.user.id}`)).toHaveText("2");
    await expect(observer.getByTestId("crosspost-names")).toHaveCount(0);
  } finally {
    await audience.close();
    await api(viewer, "DELETE", "/v1/users/me");
    await second.close();
    await api(alex, "DELETE", "/v1/users/me");
    await api(maya, "DELETE", "/v1/users/me");
  }
});

async function pullDown(page: Page, target: Locator) {
  await target.hover();
  const box = await target.boundingBox();
  if (!box) throw new Error("Nothing to pull");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 120, { steps: 10 });
  await page.mouse.up();
}

const wordleResult = "Wordle 1,646 3/6\n\n⬛🟨⬛⬛⬛\n🟩🟩⬛🟩⬛\n🟩🟩🟩🟩🟩";

test("preselecting friends is reversible and both invitations travel with one score", async ({
  page,
}) => {
  const sender = await mintScratchUser("Draft", { client: "highscore" });
  const alex = await mintScratchUser("DraftAlex", { client: "highscore", displayName: "Alex" });
  const sam = await mintScratchUser("DraftSam", { client: "highscore", displayName: "Sam" });
  let posts = 0;
  try {
    for (const person of [alex, sam]) {
      await api(sender, "POST", "/v1/friends/requests", { userId: person.user.id });
      await api(person, "POST", "/v1/friends/requests", { userId: sender.user.id });
    }
    const { game } = await api<{ game: { id: string } }>(sender, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    await seedSession(page, sender.token);
    await page.setViewportSize({ width: 375, height: 667 });
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().endsWith("/scores")) posts++;
    });
    await page.goto(`${highscore}/share`);
    const choose = page.getByTestId("score-choose-teammates");
    const input = page.getByTestId("share-game-score-input");
    await expect(input).toBeVisible();
    await expect(choose).toHaveCount(0);
    // The first open and a quick reopen should both use the preloaded list.
    let candidateReads = 0;
    page.on("request", (request) => {
      if (request.url().includes("/score-invite-candidates?")) candidateReads++;
    });
    const preload = page.waitForResponse("**/score-invite-candidates?*");
    await input.fill(wordleResult);
    await expect(choose).toBeInViewport();
    expect((await preload).ok()).toBe(true);
    const picker = page.getByRole("heading", { name: "Played together?" });
    const add = (name: string) => page.getByRole("button", { name: `Add ${name}`, exact: true });
    const added = (name: string) =>
      page.getByRole("button", { name: `Added. Remove ${name}`, exact: true });
    await choose.click();
    await expect(page.getByRole("button", { name: "Done" })).toHaveCount(0);
    await expect(page.getByTestId("invite-confirm")).toHaveCount(0);
    await add("Alex").click();
    await expect(added("Alex")).toHaveText("Added");
    await added("Alex").click();
    await expect(add("Alex")).toBeVisible();
    await page.getByRole("button", { name: "Close picker" }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByTestId("share-game-post-suggestion")).toHaveText("Post score");

    // X keeps the selection, and reopening shows it.
    await choose.click();
    await add("Sam").click();
    await page.getByRole("button", { name: "Close picker" }).click();
    await expect(picker).toBeHidden();
    await expect(choose).toContainText("Invite Sam");
    await expect(page.getByTestId("share-game-post-suggestion")).toHaveText("Post & invite");
    await choose.click();
    await expect(added("Sam")).toBeVisible();

    // So does a downward swipe, including one that starts on an Added button.
    await add("Alex").click();
    await pullDown(page, added("Sam"));
    await expect(picker).toBeHidden();
    await expect(choose).toContainText("Sam, Alex");
    await choose.click();
    await expect(added("Sam")).toBeVisible();
    await expect(added("Alex")).toBeVisible();
    await pullDown(page, picker);
    await expect(picker).toBeHidden();
    await expect(choose).toContainText("Sam, Alex");
    expect(candidateReads).toBe(1);
    expect(posts).toBe(0);
    for (const person of [alex, sam])
      expect(await api(person, "GET", "/v1/games")).not.toHaveProperty("invitedGames");
    await page.getByRole("button", { name: "Post & invite" }).click();
    await expect(page.getByTestId("pending-invites")).toHaveText("Waiting for Alex, Sam");
    expect(posts).toBe(1);
    for (const friend of [alex, sam]) {
      const home = await api<{ invitedGames?: { gameId: string }[] }>(friend, "GET", "/v1/games");
      expect(home.invitedGames?.[0]?.gameId).toBe(game.id);
    }
  } finally {
    for (const person of [sender, alex, sam]) await api(person, "DELETE", "/v1/users/me");
  }
});

test("the board only offers invitations today and sends nothing on a failed save", async ({
  page,
}) => {
  const sender = await mintScratchUser("BoardSender", { client: "highscore" });
  const friend = await mintScratchUser("BoardFriend", {
    client: "highscore",
    displayName: "Riley",
  });
  try {
    await api(sender, "POST", "/v1/friends/requests", { userId: friend.user.id });
    await api(friend, "POST", "/v1/friends/requests", { userId: sender.user.id });
    const { game } = await api<{ game: { id: string } }>(sender, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    await seedSession(page, sender.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/games/${game.id}`);
    const choose = page.getByTestId("score-choose-teammates");
    const input = page.getByTestId("game-board-paste-input");
    await page.getByTestId("game-board-day-picker").click();
    await page.getByRole("button", { name: "Yesterday", exact: true }).click();
    await input.fill(wordleResult);
    await expect(choose).toHaveCount(0);
    await page.getByTestId("game-board-day-picker").click();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await input.fill(wordleResult);
    await choose.click();
    await page.getByRole("button", { name: "Add Riley" }).click();
    await page.getByRole("button", { name: "Close picker" }).click();
    await page.route("**/scores", (route) => route.abort(), { times: 1 });
    await page.getByRole("button", { name: "Post & invite" }).click();
    const retry = page.getByText("Retry", { exact: true });
    await expect(retry).toBeVisible();
    expect(await api(friend, "GET", "/v1/games")).not.toHaveProperty("invitedGames");
    await retry.click();
    await expect(toast(page, "Score posted and invite sent")).toBeVisible();
    await expect(page.getByTestId("pending-invites")).toHaveText("Waiting for Riley");
    await expect(choose).toHaveCount(0);
    await expect(page.getByTestId("invite-on-score")).toContainText("Invite more friends");
    expect(await api(friend, "GET", "/v1/games")).toHaveProperty("invitedGames");
    await page.getByTestId("game-board-edit-score").click();
    await expect(choose).toHaveCount(0);
    await expect(page.getByTestId("invite-on-score")).toBeVisible();
    await input.fill("A different score");
    await expect(page.getByTestId("invite-on-score")).toHaveCount(0);
  } finally {
    await api(sender, "DELETE", "/v1/users/me");
    await api(friend, "DELETE", "/v1/users/me");
  }
});

test("an owner can invite from a saved solo score with a long list and no second post", async ({
  page,
}) => {
  const maya = await mintScratchUser("Solo", { client: "highscore", displayName: "Maya" });
  const alex = await mintScratchUser("Late", { client: "highscore", displayName: "Alex" });
  try {
    await api(maya, "POST", "/v1/friends/requests", { userId: alex.user.id });
    await api(alex, "POST", "/v1/friends/requests", { userId: maya.user.id });
    const { game } = await api<{ game: { id: string } }>(maya, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    await api(maya, "PUT", `/v1/games/${game.id}/scores`, {
      periodKey: new Date().toISOString().slice(0, 10),
      scoreRaw: wordleResult,
      note: "Still here",
    });
    await seedSession(page, maya.token);
    await page.setViewportSize({ width: 375, height: 667 });
    let writes = 0;
    page.on("request", (req) => {
      if (req.method() === "PUT" && req.url().endsWith("/scores")) writes++;
    });
    // Pad the real friend list to force overflow without creating dozens of accounts.
    await page.route("**/score-invite-candidates?*", async (route) => {
      const response = await route.fetch();
      const result = await response.json();
      for (let i = 0; i < 26; i++)
        result.push({
          id: crypto.randomUUID(),
          displayName: `Friend ${i}`,
          avatarVersion: null,
        });
      await route.fulfill({ response, json: result });
    });
    const preload = page.waitForResponse("**/score-invite-candidates?*");
    await page.goto(`${highscore}/games/${game.id}`);
    const choose = page.getByTestId("invite-on-score");
    expect((await preload).ok()).toBe(true);
    await expect(choose).toContainText("Played together?");
    await choose.click();
    const confirm = page.getByTestId("invite-confirm");
    await expect(confirm).toBeDisabled();
    const last = page.getByRole("button", { name: "Add Friend 25" });
    await expect(last).toBeAttached();
    await expect(last).not.toBeInViewport();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(confirm).toBeInViewport();
    // A pull inside a scrolled list belongs to the list. One on the header closes
    // the sheet, and an unsent selection on a posted score is dropped.
    await last.click();
    await pullDown(page, page.getByRole("button", { name: "Added. Remove Friend 25" }));
    await expect(confirm).toBeEnabled();
    await pullDown(page, page.getByRole("heading", { name: "Played together?" }));
    await expect(confirm).toBeHidden();
    await choose.click();
    await expect(confirm).toBeDisabled();
    await page.getByRole("button", { name: "Cancel invitations" }).click();
    await expect(confirm).toBeHidden();
    await choose.click();
    await page.getByTestId("teammate-search").fill("Alex");
    await page.getByRole("button", { name: "Add Alex" }).click();
    await expect(confirm).toBeInViewport();
    await confirm.click();
    await expect(page.getByTestId("pending-invites")).toHaveText("Waiting for Alex");
    await expect(page.getByText("Still here")).toBeVisible();
    expect(writes).toBe(0);
    expect(await api(alex, "GET", "/v1/games")).toHaveProperty("invitedGames");
    await choose.click();
    await expect(page.getByRole("button", { name: "Add Friend 25" })).toBeAttached();
    await expect(page.getByRole("button", { name: "Add Alex" })).toHaveCount(0);
  } finally {
    for (const person of [maya, alex]) await api(person, "DELETE", "/v1/users/me");
  }
});

test("one tap declines an invitation on the board and leaves the solo score intact", async ({
  page,
}) => {
  const maya = await mintScratchUser("Ranked", { client: "highscore", displayName: "Maya" });
  const alex = await mintScratchUser("Decline", { client: "highscore", displayName: "Alex" });
  try {
    await api(maya, "POST", "/v1/friends/requests", { userId: alex.user.id });
    await api(alex, "POST", "/v1/friends/requests", { userId: maya.user.id });
    const { game } = await api<{ game: { id: string } }>(alex, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    await api(maya, "PUT", `/v1/games/${game.id}/scores`, {
      periodKey: new Date().toISOString().slice(0, 10),
      scoreRaw: wordleResult,
      invitations: { recipientIds: [alex.user.id], offsetMinutes: 0 },
    });
    await seedSession(page, alex.token);
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(`${highscore}/`);
    const card = page.getByTestId(`game-card-${game.id}`);
    await expect(card).toHaveCount(1);
    await expect(card.getByTestId("score-invite")).toHaveCount(1);
    await page.getByRole("button", { name: "Open Wordle board" }).click();
    const row = page.getByTestId(`game-board-row-${maya.user.id}`);
    const invitation = row.getByTestId("score-invite");
    await expect(
      invitation.getByRole("button", { name: "Accept invitation to post with Maya" }),
    ).toBeVisible();
    await expect(invitation.getByRole("button")).toHaveCount(2);
    await page.getByTestId("game-board-day-picker").click();
    await page.getByRole("button", { name: "Yesterday", exact: true }).click();
    await expect(page.getByTestId("score-invite")).toHaveCount(0);
    await page.getByTestId("game-board-day-picker").click();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await invitation.getByRole("button", { name: "Decline invitation from Maya" }).click();
    await expect(row.getByTestId("score-invite")).toHaveCount(0);
    await expect(row.getByTestId(`game-board-value-${maya.user.id}`)).toHaveText("3");
    await page.goto(`${highscore}/`);
    await expect(card.getByTestId(`game-card-value-${maya.user.id}`)).toHaveText("3");
    await expect(card.getByTestId("score-invite")).toHaveCount(0);
    await expect(card.getByTestId("crosspost-names")).toHaveCount(0);
  } finally {
    for (const person of [maya, alex]) await api(person, "DELETE", "/v1/users/me");
  }
});

test("the poster can remove one player and clear the shared result for everyone else", async ({
  page,
}) => {
  const users = await Promise.all(
    ["Maya", "Alex", "Sam"].map((displayName) =>
      mintScratchUser(`Shared${displayName}`, { client: "highscore", displayName }),
    ),
  );
  const [owner, alex, sam] = users;
  if (!owner || !alex || !sam) throw Error("Missing scratch players");
  try {
    const periodKey = new Date().toISOString().slice(0, 10);
    for (const friend of [alex, sam]) {
      await api(owner, "POST", "/v1/friends/requests", { userId: friend.user.id });
      await api(friend, "POST", "/v1/friends/requests", { userId: owner.user.id });
    }
    const { game } = await api<{ game: { id: string } }>(owner, "POST", "/v1/games", {
      url: "https://www.nytimes.com/games/wordle",
    });
    await api(owner, "PUT", `/v1/games/${game.id}/scores`, {
      periodKey,
      scoreRaw: wordleResult,
      invitations: { recipientIds: [alex.user.id, sam.user.id], offsetMinutes: 0 },
    });
    const path = `/v1/games/${game.id}/leaderboard?period=${periodKey}`;
    for (const friend of [alex, sam]) {
      const { entries } = await api<{ entries: { inviteId: string; scoreValue: number }[] }>(
        friend,
        "GET",
        path,
      );
      const entry = entries[0];
      if (!entry?.inviteId) throw Error("Missing invite");
      await api(friend, "POST", `/v1/games/score-invites/${entry.inviteId}/answer`, {
        accept: true,
        scoreValue: entry.scoreValue,
        periodKey,
        offsetMinutes: 0,
      });
    }
    await seedSession(page, owner.token);
    await page.setViewportSize({ width: 375, height: 740 });
    await page.goto(`${highscore}/games/${game.id}?date=${periodKey}`);
    await page.getByRole("button", { name: "Manage players" }).click();
    await page.getByRole("button", { name: "Remove Alex from score" }).click();
    await page.getByRole("button", { name: "Remove player", exact: true }).click();
    await expect(page.getByTestId("crosspost-names")).toHaveText("Maya & Sam");
    await page.getByTestId("game-board-edit-score").click();
    const dialog = page.waitForEvent("dialog");
    const click = page.getByTestId("game-board-clear-score").click();
    const confirm = await dialog;
    const message = confirm.message();
    await confirm.accept();
    await click;
    expect(message).toContain("Everyone loses credit");
    await expect(page.getByTestId("game-board-paste-slot")).toBeVisible();
    await expect.poll(async () => await api(sam, "GET", path)).toMatchObject({ entries: [] });
  } finally {
    for (const user of users) await api(user, "DELETE", "/v1/users/me");
  }
});
