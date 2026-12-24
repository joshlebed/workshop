import {
  type GameRecognizer,
  linksOutside,
  looksLikeResult,
} from "@workshop/shared/gameRecognition";
import { formatShareBodyFallback } from "@workshop/shared/gameRegistry";
import { localScoreRead, recognizeLocally } from "../games/lib/localRecognition";
import { loadScoreEngine, parseOnDevice } from "../games/lib/scoreEngine";

export function canExperiment(
  ios: boolean,
  admin: boolean,
  impersonating: boolean,
  signedIn: boolean,
) {
  return ios && admin && !impersonating && signedIn;
}

// Keep the complete Wordle grid shortcut even when the current parser hasn't
// been reviewed for device use. Never guess its score from the puzzle number.
const WORDLE = "nytimes.com/games/wordle";
const wordleGrid =
  /^Wordle ([\d,]+) [1-6X]\/6\*?\n{1,2}[🟩🟨⬜⬛🟧🟦]{5}(?:\n[🟩🟨⬜⬛🟧🟦]{5}){0,5}$/u;

// Only this exact, dated share is eligible for posting without opening review.
// A date found somewhere in arbitrary text doesn't establish what will upload.
const MINI = "nytimes.com/crosswords/game/mini";
const miniShare =
  /^I solved the (\d{1,2}\/\d{1,2}\/\d{4}) New York Times Mini Crossword in \d+:[0-5]\d!$/;

export function canRead(game: GameRecognizer) {
  return !!game.parser || game.normalizedUrl === WORDLE;
}

function looksLikeSingleResult(raw: string, game: GameRecognizer) {
  // A parser can read one line of a longer message. Reject obvious combined
  // shares, trailing prose and unrelated links before running it locally.
  const body = formatShareBodyFallback(raw);
  if (!body || !looksLikeResult(body)) return false;
  const first = raw.split("\n", 1)[0];
  if (raw.includes(`\n${game.title}\n`)) return false;
  const last = raw.slice(raw.lastIndexOf("\n") + 1);
  if (!first || (first.length > 3 && raw.indexOf(first, first.length) !== -1)) return false;
  if (!looksLikeResult(last) && !/(?:^#|[a-z0-9]\.[a-z]{2,})/i.test(last)) return false;
  const [host = ""] = game.normalizedUrl.split("/");
  const knownHosts = [host, ...game.hosts];
  return !raw.split(/\s+/).some((part) => linksOutside(part, knownHosts));
}

export async function suggestionFor(
  text: string,
  recognizers: readonly GameRecognizer[],
  today: string,
) {
  if (text.length > 2048) return null;
  const raw = text.trim().replace(/\r\n/g, "\n");
  const [first = "", second] = raw.split("\n", 2);
  const miniDate = miniShare.exec(first)?.[1];
  // A first Mini can lack the historical examples needed for a fingerprint.
  const match = recognizeLocally(raw, recognizers, null);
  const candidates = recognizers.filter((r) =>
    miniDate ? r.normalizedUrl === MINI : r.id === match?.game.id,
  );
  const game = candidates[0];
  if (!game || candidates.length !== 1 || !canRead(game)) return null;

  const { normalizedUrl, parser } = game;
  const wordle = normalizedUrl === WORDLE ? wordleGrid.exec(raw)?.[1] : null;
  if (normalizedUrl === WORDLE && !wordle) return null;
  if (normalizedUrl === MINI && !miniDate) return null;
  if (miniDate) {
    if (raw !== first && raw !== `${first}\nhttps://www.${MINI}`) return null;
    const [m, d, y] = miniDate.split("/");
    if (`${y}-${m?.padStart(2, "0")}-${d?.padStart(2, "0")}` !== today) return null;
  }

  if (!looksLikeSingleResult(raw, game)) return null;
  if (
    match?.method === "label" &&
    !miniDate &&
    !/[\n#\p{Extended_Pictographic}]|\b(?:score|time):/iu.test(raw)
  )
    return null;
  const dates = raw.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  if (dates?.some((date) => date !== today)) return null;

  const engine = parser && (await loadScoreEngine());
  const parsed = engine && parseOnDevice(engine, parser.code, raw);
  const read = parsed && localScoreRead(parsed, game.scoreUnit);
  if (parser && !read) return null;

  // Don't put arbitrary digits from the clipboard on the card or in history.
  // Only accept a puzzle ID immediately following the game's title.
  const header =
    first === game.title
      ? second
      : first.startsWith(game.title)
        ? first.slice(game.title.length)
        : null;
  const number = (
    wordle ?? /^\s*(?:· No\. |(?:Puzzle )?#)(\d[\d,]{0,8})$/.exec(header ?? "")?.[1]
  )?.replaceAll(",", "");
  const detail = miniDate ?? dates?.[0] ?? (number ? `Puzzle #${number}` : null);
  const key = `${game.id}/${miniDate ?? number ?? today}`;
  return { raw, game, read, detail, canPostDirectly: !!miniDate && raw === first, key };
}

export type Suggestion = NonNullable<Awaited<ReturnType<typeof suggestionFor>>>;
