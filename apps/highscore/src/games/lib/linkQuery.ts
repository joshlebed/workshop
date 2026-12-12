// Is the text in the Add-game search box a link? The box takes a game's name
// or its link; a link is offered as its own row ("Add this link as a game").
// It is only ever text the player typed or pasted there: nothing here, or in
// the screen, reads the clipboard.

import { normalizeGameUrl } from "@workshop/shared/games";

export interface LinkQuery {
  /** What the server stores a game under (`normalizeGameUrl`): matches `Game.normalizedUrl`. */
  key: string;
  /** "nytimes.com": lower case, no "www.". */
  host: string;
  /** The text as written, trimmed: what is sent to the server. */
  url: string;
  /**
   * The link names a page, not just a site ("nytimes.com/games/wordle"). A bare
   * site may be a search by site that is still being typed.
   */
  hasPath: boolean;
}

// Dotted labels and a letters-only ending of two or more: "wordle.com", not
// "v1.2", "3.5" or "host:8080".
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

/** The link in the search text, or null when it is a name ("wordle", "mini crossword"). */
export function linkQuery(query: string): LinkQuery | null {
  const url = query.trim();
  if (!url || /\s/.test(url) || url.includes("@")) return null;
  const key = normalizeGameUrl(url);
  if (key === null) return null;
  const rest = url.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  const cut = rest.search(/[/?#]/);
  const host = (cut === -1 ? rest : rest.slice(0, cut)).toLowerCase();
  if (!HOST.test(host)) return null;
  const after = cut === -1 ? "" : rest.slice(cut);
  return { key, host, url, hasPath: /^\/[^/?#]/.test(after) };
}
