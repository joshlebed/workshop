// Listdle is a directory of daily games. The Add-game screen links to it, so
// players come back with the address of a Listdle page about a game, not the
// game's own. That address is a different key from the game's, so adding it
// makes a second game called "listdle.com". The screen refuses it instead and
// says what to do. It goes by the site alone: no page is fetched or read.

import { normalizeGameUrl } from "@workshop/shared/games";

export const LISTDLE_URL = "https://listdle.com/";

/** The text is a link to Listdle itself, however it is written. */
export function isListdleLink(text: string): boolean {
  const host = normalizeGameUrl(text)?.split(/[/:]/)[0] ?? "";
  return host === "listdle.com" || host.endsWith(".listdle.com");
}

export const LISTDLE_PAGE_TITLE = "That’s a Listdle page";
export const LISTDLE_PAGE_HELP = "Open the game and paste its own link, or search for it by name.";
