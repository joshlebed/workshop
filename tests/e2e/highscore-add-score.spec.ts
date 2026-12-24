import { api, expect, mintScratchUser, seedSession, test } from "./helpers";

const highscore = process.env.HIGHSCORE_E2E_URL;
test.skip(!highscore, "Requires the HighScore dev server");

const WORDLE = "Wordle 1,646 4/6\n\n⬛🟨⬛⬛⬛\n⬛⬛🟩⬛🟨\n🟩🟩🟩⬛🟩\n🟩🟩🟩🟩🟩";

test("a pasted result becomes an entry with a note, and a chosen game is checked before it posts", async ({
  page,
}) => {
  const viewer = await mintScratchUser("Composer", { client: "highscore" });
  try {
    const add = (url: string) =>
      api<{ game: { id: string } }>(viewer, "POST", "/v1/games", { url }).then((r) => r.game.id);
    const wordle = await add("https://www.nytimes.com/games/wordle");
    const maptap = await add("https://maptap.gg");
    await seedSession(page, viewer.token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${highscore}/share`);
    const result = page.getByTestId("share-game-score-input");
    const note = page.getByTestId("share-game-note");
    const post = page.getByTestId("share-game-post-suggestion");
    await expect(result).toBeFocused();
    await expect(note).toHaveCount(0);

    // Nothing recognizes this, so the games are the question; picking one only answers it.
    await result.fill("got 14 out of 20 today");
    await expect(page.getByText("Which game is this?")).toBeVisible();
    await page.getByTestId(`share-game-row-${maptap}`).click();
    await expect(post).toBeEnabled();
    await expect(page).toHaveURL(/\/share/);

    // A Wordle result under MapTap is questioned instead of posted.
    await result.fill(WORDLE);
    await expect(page.getByTestId("share-game-check-wrong-game")).toBeVisible();
    await expect(post).toHaveCount(0);
    await page.getByTestId("share-game-choose").click();
    await page.getByTestId(`share-game-row-${wordle}`).click();
    await expect(page.getByTestId("share-game-check-read")).toHaveText("4");

    // At phone width the note and Post share one row below the result.
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(note).toHaveAttribute("placeholder", "Add a note for friends");
    const noteBox = await note.boundingBox();
    const postBox = await post.boundingBox();
    if (!noteBox || !postBox) throw new Error("Missing score actions");
    expect(noteBox.x + noteBox.width).toBeLessThanOrEqual(postBox.x);
    expect(Math.abs(noteBox.y - postBox.y)).toBeLessThan(4);
    await note.fill("x".repeat(79));
    await expect(page.getByTestId("share-game-note-count")).toHaveText("79/80");
    await expect(post).toBeEnabled();

    // Over the limit says so and holds Post; Return posts once it fits.
    await note.fill("x".repeat(81));
    await expect(page.getByTestId("share-game-note-count")).toHaveText("Too long · 81/80");
    await expect(post).toBeDisabled();
    await note.fill("no hints");
    await expect(post).toBeEnabled();
    await note.press("Enter");
    await expect(page.getByTestId(`game-card-note-${viewer.user.id}`)).toContainText("no hints");
    const day = new Date().toISOString().slice(0, 10);
    await expect
      .poll(async () => {
        const board = await api<{ entries: { note: string | null; scoreValue: number }[] }>(
          viewer,
          "GET",
          `/v1/games/${wordle}/leaderboard?periodKey=${day}`,
        );
        return board.entries.map((e) => [e.scoreValue, e.note]);
      })
      .toEqual([[4, "no hints"]]);

    // My note opens the editor in the note; the pencil opens it with nothing focused.
    await page.goto(`${highscore}/games/${wordle}?date=${day}`);
    const boardNote = page.getByTestId("game-board-note-input");
    await page.getByTestId("game-board-edit-score").click();
    await expect(boardNote).toHaveValue("no hints");
    await expect(boardNote).not.toBeFocused();
    await expect(page.getByTestId("game-board-paste-input")).not.toBeFocused();
    await page.getByTestId("game-board-edit-cancel").click();
    await page.getByTestId(`game-board-note-${viewer.user.id}`).click();
    await expect(boardNote).toBeFocused();
    await boardNote.fill("one hint");
    await page.getByTestId("game-board-paste-submit").click();
    await expect(page.getByTestId(`game-board-note-${viewer.user.id}`)).toContainText("one hint");
  } finally {
    await api(viewer, "DELETE", "/v1/users/me");
  }
});
