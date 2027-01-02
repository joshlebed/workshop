// Where a home leaderboard row puts a player's recap. A short one (a grid,
// "944 pts") sits between the avatar and the score box. Any other would be
// squeezed into whatever the poke hand and a long score leave, down to one word
// a line, so it goes under the row at full width with the player's name above.
// Pure, so the card knows before it draws and no row jumps after measuring.

/** The share text's size on a row, and the widest a monospace digit is drawn. */
export const RECAP_PX = 12;
const CHAR = RECAP_PX * 0.61;
/** An emoji in that text: ~1.3em on iOS, a little less elsewhere. */
const EMOJI = RECAP_PX * 1.4;
/** The score box's pixel face is square; its padding and bezel do not scale. */
export const SCORE_PX = 10;
const SCORE_FRAME = 20;
const SCORE_MIN = 32;
const FIX_LINK = 104;
/** Rank, avatar and the gap before the recap. */
export const RECAP_INDENT = 60;
export const HAND = 28;
export const ROW_GAP = 8;

// Drawn inside the emoji before them: variation selectors, the joiner, a
// keycap's box, skin tones.
function addsNoWidth(code: number): boolean {
  return (
    code === 0xfe0e ||
    code === 0xfe0f ||
    code === 0x200d ||
    code === 0x20e3 ||
    (code >= 0x1f3fb && code <= 0x1f3ff)
  );
}

/** The widest line of a recap in points, before it wraps. Errs on the wide side. */
export function recapWidth(text: string): number {
  return Math.max(
    ...text.split("\n").map((line) => {
      let width = 0;
      for (const char of line) {
        const code = char.codePointAt(0) ?? 0;
        if (!addsNoWidth(code)) width += code >= 0x2190 ? EMOJI : CHAR;
      }
      return width;
    }),
  );
}

export function recapFitsBesideScore(
  row: { recap: string; score: string | null; hand: boolean; fix: boolean },
  rowWidth: number,
  fontScale: number,
): boolean {
  const controls = [
    row.fix ? FIX_LINK * fontScale : 0,
    row.hand ? HAND : 0,
    row.score ? Math.max(SCORE_MIN, row.score.length * SCORE_PX * fontScale + SCORE_FRAME) : 0,
  ];
  const taken = controls.reduce((sum, width) => sum + (width ? width + ROW_GAP : 0), RECAP_INDENT);
  return recapWidth(row.recap) * fontScale <= rowWidth - taken;
}

const PREVIEW_LINES = 5;
const GRID_LINES = 8;

/**
 * How many lines of a recap the home shows; the game's board has all of it. A
 * grid of up to eight lines is never cut. Anything longer is a raw share, and
 * the first five lines are enough to recognise it.
 */
export function recapPreviewLines(text: string): number {
  const lines = text.split("\n").length;
  return lines > GRID_LINES ? PREVIEW_LINES : Math.max(PREVIEW_LINES, lines);
}
