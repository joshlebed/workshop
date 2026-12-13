import type { ScoreFeature, ScoreFeatureRole } from "@workshop/shared/scoreCandidates";

// Match the entire first line. The same patterns run in the stored parser.
// Only the title (as a JSON string) and scale (digits) vary between games.
const fraction =
  /^([a-z][a-z .-]{0,59}?) +#(\d{1,3}(?:,\d{3})+|\d+) +(\d{1,3}|X)\/([1-9]\d{0,2})[ \t]*(?:\r?\n|$)/i;
const clock =
  /^([a-z][a-z .-]{0,59}?) +#(\d{1,3}(?:,\d{3})+|\d+) +\| +(\d{1,3}:[0-5]\d)(?: +\p{Extended_Pictographic}\uFE0F?)?[ \t]*(?:\r?\n|$)/iu;

function headline(raw: string) {
  const line = raw.trimStart();
  const match = fraction.exec(line) ?? clock.exec(line);
  if (!match) return null;
  const [, title, edition, result, scale] = match;
  if (!title || !result || (scale && (/x/i.test(result) || Number(result) > Number(scale)))) {
    return null;
  }
  return { title, edition, scale, text: scale ? `${result}/${scale}` : result };
}

/** Only label literals we can account for completely. Never infer from a lone number in prose. */
export function simpleTargets(raw: string, features: readonly ScoreFeature[]) {
  const literals = features.filter((f) => f.start !== null);
  const [first, second] = literals;
  if (!first) return null;
  const roles: Record<string, ScoreFeatureRole> = {};
  if (literals.length === 1 && first.text === raw.trim() && /\d/.test(raw)) {
    roles[first.id] = "score";
    return { roles, scoreId: first.id };
  }
  if (literals.length !== 2 || first.kind !== "number" || !second) return null;
  const header = headline(raw);
  if (!header || first.text !== header.edition || second.text !== header.text) return null;
  roles[first.id] = "puzzle_number";
  roles[second.id] = "score";
  return { roles, scoreId: second.id };
}

/** A first-parser candidate only. The same sandbox and acceptance gates as generated code apply. */
export function headlineParser(raw: string, picked: ScoreFeature): string | null {
  const header = headline(raw);
  if (!header || picked.text !== header.text || picked.start !== raw.indexOf(header.text)) {
    return null;
  }
  const title = JSON.stringify(header.title.toLowerCase());
  if (picked.kind === "duration" && !header.scale) {
    return `function parse(raw) {
  var m = raw.trimStart().match(${clock});
  if (!m || m[1].toLowerCase() !== ${title}) throw new Error("unknown timed headline");
  var parts = m[3].split(":");
  return Number(parts[0]) * 60 + Number(parts[1]);
}`;
  }
  if (picked.kind !== "fraction" || !header.scale) return null;
  return `function parse(raw) {
  var m = raw.trimStart().match(${fraction});
  if (!m || m[1].toLowerCase() !== ${title} || m[4] !== "${header.scale}") throw new Error("unknown headline");
  if (m[3].toUpperCase() === "X") return null;
  if (Number(m[3]) > Number(m[4])) throw new Error("outside scale");
  return Number(m[3]);
}`;
}
