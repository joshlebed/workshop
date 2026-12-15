import type { AuthImpersonation, AuthResponse, Me, User } from "@workshop/shared";
import { authResponseSchema, meSchema } from "@workshop/shared/auth";
import { ApiError, apiRequestParsed } from "./api";
import { resolveBootstrapSession } from "./authBootstrap";
import { installSession, RequestSession, sessionChanged } from "./requestSession";
import {
  clearSessionCredentials,
  persistSessionCredentials,
  readSessionCredentials,
} from "./sessionCredentials";
import { getItem } from "./storage";

export type AuthStatus =
  "loading" | "unavailable" | "signed-out" | "needs-display-name" | "signed-in";

interface AuthState {
  status: AuthStatus;
  user: User | null;
  token: string | null;
  impersonation: AuthImpersonation | null;
  session: RequestSession;
}

interface SessionOptions {
  devOptOutKey: string;
  leaveAccount?: () => Promise<void>;
  pausePush?: (paused: boolean) => void;
}

function requestRefresh(refreshToken: string | null, signal: AbortSignal) {
  return apiRequestParsed({
    schema: authResponseSchema,
    method: "POST",
    path: "/v1/auth/refresh",
    ...(refreshToken ? { body: { refreshToken } } : {}),
    signal,
    authRetry: false,
  });
}

// Other tabs share the HttpOnly refresh cookie. Explicit identity changes
// invalidate their in-memory state. Never put a credential or user ID here.
const CHANGE_KEY = "workshop.session.change.v1";
function notifyTabs() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(CHANGE_KEY, String(Math.random()));
  } catch {
    // Storage can be disabled. The refresh subject check still applies.
  }
}

export class AuthSession {
  private state: AuthState = {
    status: "loading",
    user: null,
    token: null,
    impersonation: null,
    session: new RequestSession(null, async () => null),
  };
  private active = this.state.session;
  private pending = Promise.resolve();
  private notify = () => {};

  constructor(private readonly options: SessionOptions) {}

  snapshot = () => this.state;

  subscribe = (notify: () => void) => {
    this.notify = notify;
    return () => {
      this.notify = () => {};
    };
  };

  private publish(state: AuthState) {
    state.session.check();
    this.state = state;
    this.options.pausePush?.(!!state.impersonation);
    this.notify();
  }

  private replace(token: string | null) {
    const session: RequestSession = new RequestSession(token, () => this.refresh(session));
    this.active.retire();
    this.active = session;
    installSession(session);
    return session;
  }

  // SecureStore writes already in progress cannot be cancelled. Serialize
  // them so an old persist/clear can never finish after the next session's.
  private store(session: RequestSession, operation: () => Promise<void>) {
    const result = this.pending.then(async () => {
      session.check();
      await operation();
      session.check();
    });
    this.pending = result.catch(() => {});
    return result;
  }

  private signedIn(session: RequestSession, me: Me, token: string, needsName: boolean) {
    this.publish({
      session,
      user: me.user,
      token,
      impersonation: me.impersonation,
      status: needsName ? "needs-display-name" : "signed-in",
    });
  }

  async enter(owner: RequestSession, response: AuthResponse, broadcast = true) {
    owner.check();
    const session = this.replace(response.token);
    try {
      // Clear outgoing data even if SecureStore fails and the retry screen
      // subsequently bootstraps without a previous user.
      if (this.state.user && this.state.user.id !== response.user.id) {
        await this.options.leaveAccount?.();
      }
      await this.store(session, () => persistSessionCredentials(response));
      this.signedIn(session, response, response.token, response.needsDisplayName);
      if (broadcast) notifyTabs();
    } catch (error) {
      if (!session.signal.aborted) this.empty(session, "unavailable");
      throw error;
    }
  }

  private empty(session: RequestSession, status: "loading" | "signed-out" | "unavailable") {
    this.publish({ session, status, user: null, token: null, impersonation: null });
  }

  async leave(owner: RequestSession, broadcast = true) {
    owner.check();
    const session = this.replace(null);
    try {
      await this.options.leaveAccount?.();
      await this.store(session, clearSessionCredentials);
      this.empty(session, "signed-out");
      if (broadcast) notifyTabs();
    } catch (error) {
      if (!session.signal.aborted) this.empty(session, "unavailable");
      throw error;
    }
  }

  applyProfile(owner: RequestSession, user: User) {
    owner.check();
    if (user.id !== this.state.user?.id) throw sessionChanged();
    this.publish({
      ...this.state,
      user,
      status: user.displayName ? "signed-in" : "needs-display-name",
    });
  }

  private async refresh(session: RequestSession) {
    session.check();
    const { canRefresh, refreshToken } = await readSessionCredentials();
    session.check();
    if (!canRefresh) return null;
    let response: AuthResponse;
    try {
      response = await requestRefresh(refreshToken, session.signal);
    } catch (error) {
      session.check();
      if (error instanceof ApiError && error.status === 401) {
        await this.leave(session, false);
        return null;
      }
      throw error;
    }
    session.check();
    // A refresh cookie could now belong to a different account in another
    // tab. Don't replay this request or clear the other tab's credentials.
    if (
      response.user.id !== this.state.user?.id ||
      response.impersonation?.adminUserId !== this.state.impersonation?.adminUserId
    ) {
      const fresh = this.replace(null);
      await this.options.leaveAccount?.();
      this.empty(fresh, "unavailable");
      throw sessionChanged();
    }
    await this.store(session, () => persistSessionCredentials(response));
    session.rotate(response.token);
    this.signedIn(session, response, response.token, response.needsDisplayName);
    return response.token;
  }

  bootstrap = async () => {
    const session = this.replace(null);
    this.empty(session, "loading");
    const { signal } = session;
    try {
      await this.pending;
      session.check();
      const credentials = await readSessionCredentials();
      session.check();
      const resolved = await resolveBootstrapSession(credentials, {
        refresh: (token) => requestRefresh(token, signal),
        upgrade: (token) =>
          apiRequestParsed({
            schema: authResponseSchema,
            method: "POST",
            path: "/v1/auth/session",
            token,
            signal,
            authRetry: false,
          }),
        readLegacyMe: (token) =>
          apiRequestParsed({
            schema: meSchema,
            method: "GET",
            path: "/v1/auth/me",
            token,
            signal,
            authRetry: false,
          }),
      });
      session.check();
      if (resolved.kind === "authenticated") {
        await this.enter(session, resolved.response, false);
        return;
      }
      if (resolved.kind === "legacy") {
        const { me, accessToken } = resolved;
        this.signedIn(this.replace(accessToken), me, accessToken, !me.user.displayName);
        return;
      }
      await this.store(session, clearSessionCredentials);
      if (
        process.env.EXPO_PUBLIC_DEV_AUTH === "1" &&
        (await getItem(this.options.devOptOutKey)) !== "1"
      ) {
        session.check();
        const dev = await apiRequestParsed({
          schema: authResponseSchema,
          method: "POST",
          path: "/v1/auth/dev",
          body: { email: "joshlebed@gmail.com", displayName: "Josh" },
          signal,
        }).catch(() => null);
        if (dev) {
          await this.enter(session, dev, false);
          return;
        }
      }
      this.empty(session, "signed-out");
    } catch {
      // A network or schema failure must preserve credentials for Try again.
      if (!signal.aborted) this.empty(session, "unavailable");
    }
  };

  start = () => {
    const changed = (event: StorageEvent) => {
      if (event.key !== CHANGE_KEY) return;
      this.active.retire();
      window.location.reload();
    };
    if (typeof window !== "undefined") window.addEventListener?.("storage", changed);
    void this.bootstrap();
    return () => {
      if (typeof window !== "undefined") window.removeEventListener?.("storage", changed);
      this.active.retire();
    };
  };
}
