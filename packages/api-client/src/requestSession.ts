// One object per sign-in or change of acting user. Rotating a bearer within
// that session keeps the object. Even A → B → A retires the original object.
export class RequestSession {
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private refreshing: Promise<string | null> | null = null;
  private previous: string | null = null;

  constructor(
    private token: string | null,
    private readonly refresh: () => Promise<string | null>,
  ) {}

  check() {
    if (this.signal.aborted) throw sessionChanged();
  }

  // A request may have been queued with the previous access token just
  // before rotation. Never substitute the current bearer for an unknown one.
  bearer(token: string) {
    this.check();
    if (token !== this.token && token !== this.previous) throw sessionChanged();
    return this.token ?? token;
  }

  rotate(token: string) {
    this.check();
    this.previous = this.token;
    this.token = token;
  }

  async retryToken(failed: string) {
    this.check();
    if (failed !== this.token) return this.token;
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    const next = await this.refreshing;
    this.check();
    return next;
  }

  retire() {
    this.controller.abort();
    if (active === this) active = null;
  }
}

export function sessionChanged() {
  return new SessionChangedError();
}

export class SessionChangedError extends Error {
  constructor() {
    super("Your account changed. Please try again.");
    this.name = "AbortError";
  }
}

let active: RequestSession | null = null;

export function installSession(session: RequestSession) {
  active?.retire();
  active = session;
}

export function currentSession() {
  return active;
}
