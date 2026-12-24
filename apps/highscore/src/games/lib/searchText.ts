// One rule for typed searches across HighScore lists (the challenge menu's
// friends, the Find games catalog): case, accents and repeated spaces don't
// count, so "José" is found by "jose".

export function searchFold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}
