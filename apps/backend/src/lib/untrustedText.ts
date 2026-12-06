// Text that app users wrote and that an operator, or an agent reading the
// operator's channel, will later read. Characters a person does not see can
// carry instructions a model does see, so they are removed before such text
// is quoted anywhere outside the app.

// Code points a reader does not see but a model does. Listed as ranges, not a
// regex class: several are combining characters, which a class would misread.
const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0x00ad, 0x00ad], // soft hyphen
  [0x034f, 0x034f], // combining grapheme joiner
  [0x061c, 0x061c], // Arabic letter mark
  [0x115f, 0x1160], // Hangul fillers
  [0x17b4, 0x17b5], // Khmer inherent vowels (invisible)
  [0x180b, 0x180f], // Mongolian variation selectors
  [0x200b, 0x200f], // zero-width space and joiners, direction marks
  [0x202a, 0x202e], // direction embeddings and overrides
  [0x2060, 0x206f], // word joiner, invisible operators, direction isolates
  [0x3164, 0x3164], // Hangul filler
  [0xfeff, 0xfeff], // byte-order mark
  [0xffa0, 0xffa0], // halfwidth Hangul filler
  [0xfff9, 0xfffb], // interlinear annotation marks
  [0xe0000, 0xe0fff], // "tag" characters (invisible ASCII) and their selectors
];

function isHidden(codePoint: number): boolean {
  // Control characters, except tab and newline.
  if (codePoint < 0x20) return codePoint !== 0x09 && codePoint !== 0x0a;
  if (codePoint >= 0x7f && codePoint <= 0x9f) return true;
  return INVISIBLE_RANGES.some(([first, last]) => codePoint >= first && codePoint <= last);
}

/**
 * The text with invisible, direction-control and control characters removed
 * (tab and newline stay). What is left is what a person would see.
 */
export function withoutHidden(text: string): string {
  let out = "";
  for (const char of text) {
    if (!isHidden(char.codePointAt(0) ?? 0)) out += char;
  }
  return out;
}
