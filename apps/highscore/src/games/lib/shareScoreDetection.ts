// Share-score detection — thin adapter over the shared game registry
// (@workshop/shared/gameRegistry), which owns the per-game patterns. This
// module keeps the Games-surface helpers (suggested My Games target picking)
// that only make sense on the client.

import {
  type GameKey,
  gameDefinitionForKey,
  gameLabelFor,
  identifyGame,
  isResultlessShare,
  matchShareText,
} from "@workshop/shared/gameRegistry";
import type { MyGame } from "@workshop/shared/games";

export type DetectedSharedScoreKind = GameKey;

export interface DetectedSharedScore {
  kind: DetectedSharedScoreKind;
  gameLabel: string;
  scoreRaw: string;
  source: "regex";
}

/**
 * A Games-surface destination for a detected score. `gameId` is set when the
 * game is already in My Games; when null, post by find-or-creating the game
 * from `url` (`POST /v1/games` — the score upsert auto-adds it to My Games).
 */
export interface ShareGameTarget {
  gameId: string | null;
  title: string;
  url: string;
}

export { isResultlessShare };

export function detectSharedScore(raw: string | null | undefined): DetectedSharedScore | null {
  const scoreRaw = raw?.trim() ?? "";
  if (!scoreRaw) return null;
  const def = matchShareText(scoreRaw);
  if (!def) return null;
  return {
    kind: def.key,
    gameLabel: gameLabelFor(def),
    scoreRaw,
    source: "regex",
  };
}

/**
 * Infer which game a caller-assembled blob of identifying text (title + URL)
 * names. Used by the Games surface, whose catalog rows carry no game key.
 */
export function detectGameKindForText(text: string): DetectedSharedScoreKind | null {
  return identifyGame([text])?.key ?? null;
}

/**
 * Pick the Games-surface target for a detected score: the matching My Games
 * entry when the user already plays the game there, otherwise the registry's
 * canonical URL (so the post can find-or-create the catalog row). Non-null
 * whenever `detection` is non-null — every detection comes from the registry.
 */
export function pickSuggestedGameTarget(
  detection: DetectedSharedScore | null,
  myGames: readonly MyGame[],
): ShareGameTarget | null {
  if (!detection) return null;
  const mine = myGames.find((mg) => myGameKind(mg) === detection.kind);
  if (mine) return { gameId: mine.gameId, title: mine.game.title, url: mine.game.url };
  const def = gameDefinitionForKey(detection.kind);
  if (!def) return null;
  return { gameId: null, title: def.title, url: def.canonicalUrl };
}

function myGameKind(mg: MyGame): GameKey | null {
  if (mg.game.gameKey) return gameDefinitionForKey(mg.game.gameKey)?.key ?? null;
  return identifyGame([mg.game.title, mg.game.url])?.key ?? null;
}
