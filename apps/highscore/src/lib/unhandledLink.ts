// A link the app was opened with but has no screen for.
//
// The app claims every path on highscore.live (see the AASA in
// `functions/.well-known/`), and the website is always the newest build, so an
// installed binary can be handed a path that only the website knows yet.
// `app/+not-found.tsx` stashes the link here and goes home; `AuthGate` shows
// the "Open in browser" offer once the player is on the home screen, which can
// be after a sign-in. In memory only: the offer is about the link just tapped.

import { HIGHSCORE_WEB_URL } from "@workshop/shared/constants";

let inbound: URL | null = null;
let pending: string | null = null;
const listeners = new Set<() => void>();

function parse(link: string): URL | null {
  try {
    return new URL(link, HIGHSCORE_WEB_URL);
  } catch {
    return null;
  }
}

/** Remember the link iOS just handed the app (`+native-intent.tsx`); it still has its query. */
export function noteInboundLink(link: string | null | undefined): void {
  inbound = link ? parse(link) : null;
}

/**
 * The website address for an in-app path. Uses the query of the link the app
 * was opened with when that link is for this path (the router's pathname
 * carries none); never a host other than highscore.live.
 */
export function unhandledLinkWebUrl(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const query = inbound && inbound.pathname === path ? inbound.search : "";
  return `${HIGHSCORE_WEB_URL}${path}${query}`;
}

export function stashUnhandledLink(pathname: string): void {
  pending = unhandledLinkWebUrl(pathname);
  for (const listener of listeners) listener();
}

export function peekUnhandledLink(): string | null {
  return pending;
}

/** Returns the stashed link and forgets it, so the offer shows once. */
export function takeUnhandledLink(): string | null {
  const link = pending;
  pending = null;
  return link;
}

export function subscribeUnhandledLink(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
