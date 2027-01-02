import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The app has no component renderer, so this pins the one prop that decides
// what VoiceOver can reach on a home card. On iOS an accessible Pressable is a
// single element that swallows its children: with the card accessible, the
// pokes v2 poke button and every row's poke hand were unreachable (seen in the
// simulator's element tree as one "Open Wordle board, WORDLE, Poke or
// challenge friends in Wordle, 1, D, …" element).
describe("StandingsCard accessibility", () => {
  const source = readFileSync(join(__dirname, "StandingsCard.tsx"), "utf8");

  it("keeps the card itself out of the native accessibility tree", () => {
    const card = source.slice(source.indexOf("  return (\n    <Pressable"));
    const firstPressable = card.slice(0, card.indexOf(">\n"));
    expect(firstPressable).toContain('accessible={Platform.OS === "web" ? undefined : false}');
    expect(firstPressable).toContain("onPress={onPressBody}");
  });

  it("makes the title its own native element, the way into the leaderboard", () => {
    const title = source.slice(source.indexOf("<View", source.indexOf("styles.titleRow")));
    const tag = title.slice(0, title.indexOf(">"));
    expect(tag).toContain('accessible={Platform.OS === "web" ? undefined : true}');
    expect(tag).toMatch(/accessibilityLabel=\{`Open \$\{title\} board`\}/);
  });

  it("names the controls VoiceOver now reaches one by one", () => {
    expect(source).toMatch(/accessibilityLabel=\{`Open \$\{title\} board`\}/);
    expect(source).toMatch(/accessibilityLabel=\{`Poke or challenge friends in \$\{title\}`\}/);
    // The hand's label says what was sent ("Challenged" / "Poked"): `pokeHandLabel`.
    expect(source).toContain(
      "accessibilityLabel={pokeHandLabel(name, poke.status, !!poke.challenged)}",
    );
  });
});

describe("board row accessibility", () => {
  const board = readFileSync(
    join(__dirname, "..", "screens", "gameDetail", "BoardRow.tsx"),
    "utf8",
  );

  it("keeps a score row out of the native accessibility tree so its hand is reachable", () => {
    const before = board.slice(0, board.indexOf("testID={`game-board-score-row-"));
    const tag = before.slice(before.lastIndexOf("<Pressable"));
    expect(tag).toContain('accessible={Platform.OS === "web" ? undefined : false}');
    expect(tag).toContain("onLongPress={onReport}");
    expect(tag).toContain("onPress={onReplies}");
    const share = board.slice(0, board.indexOf("testID={`game-board-score-$"));
    const button = share.slice(share.lastIndexOf("<Pressable"));
    expect(button).toContain("accessible={!!onReplies}");
    expect(button).toContain("onPress={onReplies}");
  });
});
