import {
  api,
  expect,
  mintScratchUser,
  newLanedContext,
  type ScratchUser,
  seedSession,
  test,
} from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

test("one tap copies a friend invite that resumes through sign-in", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const users: ScratchUser[] = [];
  const recipient = await newLanedContext(browser);
  try {
    const sender = await mintScratchUser("Inviter");
    users.push(sender);
    const receiver = await mintScratchUser("Recipient");
    users.push(receiver);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await seedSession(page, sender.token);
    await page.goto(`${highscore}/friends`);
    await page.getByTestId("friends-invite-button").click();
    await expect(page.getByTestId("toast-success")).toContainText("Invite link copied");
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(link).pathname).toMatch(/^\/friends\/accept\//);
    await expect(page.getByRole("button", { name: "WhatsApp", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("invite-without-game")).toHaveCount(0);
    await expect(page.getByTestId("friends-invite-url")).toHaveCount(0);

    const received = await recipient.newPage();
    await received.addInitScript(() => localStorage.setItem("highscore.disable-auto-dev", "1"));
    await received.goto(`${highscore}${new URL(link).pathname}`);
    await expect(received.getByTestId("friend-accept")).toContainText("E2E Inviter invited you");
    await received.getByTestId("friend-accept-button").click();
    await expect(received.getByTestId("sign-in-invitation")).toContainText("E2E Inviter");
    // Simulate the provider returning a session; AuthGate performs the real resumption.
    await seedSession(received, receiver.token);
    await received.reload();
    await received.route("**/accept?pending=1", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: '{"error":"Try again"}',
      }),
    );
    await received.getByTestId("friend-accept-button").click();
    await expect(received.getByTestId("friend-accept-error")).toBeVisible();
    await received.unroute("**/accept?pending=1");
    await received.getByTestId("friend-accept-retry").click();
    await received.getByTestId("friend-accept-button").click();
    await expect(received.getByTestId("friend-accept-picker")).toContainText("You're friends with");
    const friends = await api<{ friends: { userId: string }[] }>(receiver, "GET", "/v1/friends");
    expect(friends.friends.map((friend) => friend.userId)).toEqual([sender.user.id]);
    await received.getByTestId("friend-accept-picker-done").click();
    await expect(received).toHaveURL(`${highscore}/`);
  } finally {
    await recipient.close();
    for (const user of users) await api(user, "DELETE", "/v1/users/me");
  }
});
