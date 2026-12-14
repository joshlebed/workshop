import { apiRequest, apiRequestParsed } from "@workshop/api-client/api";
import { AuthSession, type AuthStatus } from "@workshop/api-client/authSession";
import {
  clearSignupLanding,
  collectSignupAcquisition,
  type PendingLinkKeys,
} from "@workshop/api-client/signupAcquisition";
import type {
  AuthImpersonation,
  DeleteAccountResponse,
  UpdateMeRequest,
  User,
} from "@workshop/shared";
import {
  authResponseSchema,
  letterboxdConnectResponseSchema,
  userResponseSchema,
} from "@workshop/shared/auth";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { requestAccountDeletion } from "../api/users";
import { rememberDeletion, runAccountDeletion } from "../lib/accountDeletion";
import { cleanSuggestedName, nameFromIdToken } from "../lib/displayNameSuggestion";
import { PENDING_INVITE_TOKEN_KEY } from "../lib/inviteStash";

// Pending-link stashes read at sign-in for signup attribution. (Friend invites
// hand off to HighScore and stash nothing here.)
const PENDING_LINK_KEYS: PendingLinkKeys = {
  listInvite: PENDING_INVITE_TOKEN_KEY,
};

export type { AuthStatus };

export interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  /**
   * Bearer for API calls. Null until signed in **and while
   * `needs-display-name`**: the server refuses a nameless account everywhere
   * but a short allow-list (403 `DISPLAY_NAME_REQUIRED`), and the screen at a
   * cold-launch URL mounts before AuthGate redirects to onboarding, so every
   * `enabled: !!token` query would fire and fail. The actions here (set the
   * name, sign out, stop impersonating) use the real token internally.
   */
  token: string | null;
  impersonation: AuthImpersonation | null;
  /**
   * The name the provider handed the client at the last sign-in (Apple's
   * full name, Google's `name` claim), for the display-name step (4.1).
   */
  suggestedDisplayName: string | null;
  signInWithApple: (req: {
    identityToken: string;
    nonce?: string;
    email?: string;
    fullName?: string;
    authorizationCode?: string;
  }) => Promise<void>;
  signInWithGoogle: (req: { idToken: string }) => Promise<void>;
  signInDev: (req: { email: string; displayName?: string | null }) => Promise<void>;
  impersonateUser: (target: string) => Promise<User>;
  stopImpersonating: () => Promise<User>;
  signOut: () => Promise<void>;
  /** `DELETE /v1/users/me`, then signed out. Rejects (session intact) on failure. */
  deleteAccount: () => Promise<DeleteAccountResponse>;
  setDisplayName: (name: string) => Promise<void>;
  /** Patch the signed-in user's profile (display name and/or avatar). */
  updateProfile: (patch: UpdateMeRequest) => Promise<void>;
  /** Connect/change the account-level Letterboxd username. Resolves with the synced watchlist size. */
  connectLetterboxd: (username: string) => Promise<number>;
  disconnectLetterboxd: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [auth] = useState(() => new AuthSession({ devOptOutKey: "workshop.disable-auto-dev" }));
  const [suggestedDisplayName, setSuggestedDisplayName] = useState<string | null>(null);
  const state = useSyncExternalStore(auth.subscribe, auth.snapshot, auth.snapshot);
  const { session } = state;
  useEffect(() => auth.start(), [auth]);

  const signInWithApple = useCallback<AuthContextValue["signInWithApple"]>(
    async (req) => {
      setSuggestedDisplayName(cleanSuggestedName(req.fullName));
      const res = await apiRequestParsed({
        schema: authResponseSchema,
        method: "POST",
        path: "/v1/auth/apple",
        signal: session.signal,
        body: { ...req, acquisition: await collectSignupAcquisition(PENDING_LINK_KEYS) },
      });
      await auth.enter(session, res);
      await clearSignupLanding();
    },
    [auth, session],
  );

  const signInWithGoogle = useCallback<AuthContextValue["signInWithGoogle"]>(
    async (req) => {
      setSuggestedDisplayName(cleanSuggestedName(nameFromIdToken(req.idToken)));
      const res = await apiRequestParsed({
        schema: authResponseSchema,
        method: "POST",
        path: "/v1/auth/google",
        signal: session.signal,
        body: { ...req, acquisition: await collectSignupAcquisition(PENDING_LINK_KEYS) },
      });
      await auth.enter(session, res);
      await clearSignupLanding();
    },
    [auth, session],
  );

  const signInDev = useCallback<AuthContextValue["signInDev"]>(
    async (req) => {
      const res = await apiRequestParsed({
        schema: authResponseSchema,
        method: "POST",
        path: "/v1/auth/dev",
        signal: session.signal,
        body: req,
      });
      await auth.enter(session, res);
    },
    [auth, session],
  );

  const impersonateUser = useCallback<AuthContextValue["impersonateUser"]>(
    async (target) => {
      session.check();
      const token = state.token;
      if (!token) throw new Error("not signed in");
      const res = await apiRequestParsed({
        schema: authResponseSchema,
        method: "POST",
        path: "/v1/auth/impersonate",
        body: { target },
        token,
      });
      await auth.enter(session, res);
      return res.user;
    },
    [auth, session, state.token],
  );

  const stopImpersonating = useCallback<AuthContextValue["stopImpersonating"]>(async () => {
    session.check();
    const token = state.token;
    if (!token) throw new Error("not signed in");
    const res = await apiRequestParsed({
      schema: authResponseSchema,
      method: "POST",
      path: "/v1/auth/impersonation/stop",
      token,
    });
    await auth.enter(session, res);
    return res.user;
  }, [auth, session, state.token]);

  const signOut = useCallback(async () => {
    session.check();
    const token = state.token;
    try {
      if (token) {
        await apiRequest({ method: "POST", path: "/v1/auth/signout", token });
      }
    } catch {
      // Preserve the product action even when offline. Web records an explicit
      // signed-out marker so an uncleared HttpOnly cookie cannot sign back in.
    }
    if (session.signal.aborted) return;
    await auth.leave(session);
    setSuggestedDisplayName(null);
  }, [auth, session, state.token]);

  const deleteAccount = useCallback<AuthContextValue["deleteAccount"]>(async () => {
    session.check();
    const response = await runAccountDeletion({
      token: state.token,
      impersonation: state.impersonation,
      requestDelete: async (token) => {
        const result = await requestAccountDeletion(token);
        session.check();
        rememberDeletion(result);
        return result;
      },
      clearSession: () => auth.leave(session),
    });
    setSuggestedDisplayName(null);
    return response;
  }, [auth, session, state.token, state.impersonation]);

  const updateProfile = useCallback<AuthContextValue["updateProfile"]>(
    async (patch) => {
      session.check();
      const token = state.token;
      if (!token) throw new Error("not signed in");
      const res = await apiRequestParsed({
        schema: userResponseSchema,
        method: "PATCH",
        path: "/v1/users/me",
        body: patch,
        token,
      });
      auth.applyProfile(session, res.user);
    },
    [auth, session, state.token],
  );

  const setDisplayName = useCallback<AuthContextValue["setDisplayName"]>(
    (name) => updateProfile({ displayName: name }),
    [updateProfile],
  );

  const connectLetterboxd = useCallback<AuthContextValue["connectLetterboxd"]>(
    async (username) => {
      session.check();
      const token = state.token;
      if (!token) throw new Error("not signed in");
      const res = await apiRequestParsed({
        schema: letterboxdConnectResponseSchema,
        method: "PUT",
        path: "/v1/users/me/letterboxd",
        body: { username },
        token,
      });
      auth.applyProfile(session, res.user);
      return res.filmCount;
    },
    [auth, session, state.token],
  );

  const disconnectLetterboxd = useCallback<AuthContextValue["disconnectLetterboxd"]>(async () => {
    session.check();
    const token = state.token;
    if (!token) throw new Error("not signed in");
    const res = await apiRequestParsed({
      schema: userResponseSchema,
      method: "DELETE",
      path: "/v1/users/me/letterboxd",
      token,
    });
    auth.applyProfile(session, res.user);
  }, [auth, session, state.token]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      user: state.user,
      token: state.status === "needs-display-name" ? null : state.token,
      impersonation: state.impersonation,
      suggestedDisplayName,
      signInWithApple,
      signInWithGoogle,
      signInDev,
      impersonateUser,
      stopImpersonating,
      signOut,
      deleteAccount,
      setDisplayName,
      updateProfile,
      connectLetterboxd,
      disconnectLetterboxd,
      refresh: auth.bootstrap,
    }),
    [
      state,
      suggestedDisplayName,
      signInWithApple,
      signInWithGoogle,
      signInDev,
      impersonateUser,
      stopImpersonating,
      signOut,
      deleteAccount,
      setDisplayName,
      updateProfile,
      connectLetterboxd,
      disconnectLetterboxd,
      auth,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
