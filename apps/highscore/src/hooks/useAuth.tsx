// HighScore's auth context. Slimmed clone of apps/workshop's — same managed
// session machinery (it all lives in @workshop/api-client), minus the
// Workshop-only surfaces (Letterboxd). Both apps talk to the same backend and
// the same `user_identities` rows, so signing in here with the Apple ID used
// on Workshop resolves to one account.

import { useQueryClient } from "@tanstack/react-query";
import { apiRequest, apiRequestParsed } from "@workshop/api-client/api";
import { AuthSession, type AuthStatus } from "@workshop/api-client/authSession";
import {
  clearSignupLanding,
  collectSignupAcquisition,
  type PendingLinkKeys,
} from "@workshop/api-client/signupAcquisition";
import { removeItem } from "@workshop/api-client/storage";
import type {
  AuthImpersonation,
  DeleteAccountResponse,
  DevSignInRequest,
  UpdateMeRequest,
  User,
} from "@workshop/shared";
import { authResponseSchema, userResponseSchema } from "@workshop/shared/auth";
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
import { clearExperiment } from "../clipboard/preferences";
import {
  PENDING_CHALLENGE_LINK_TOKEN_KEY,
  PENDING_FRIEND_INVITE_TOKEN_KEY,
  PENDING_GAME_SHARE_TOKEN_KEY,
} from "../games/lib/inviteStash";
import { forgetPendingPlay } from "../games/lib/pendingPlay";
import { POKES_NOTICE_DISMISSED_KEY } from "../games/lib/pokesNotice";
import { clearStoredRecognizers } from "../games/lib/useGameRecognizers";
import { forgetTrialGame } from "../games/state/trialGame";
import { type AccountDeviceState, forgetAccountData } from "../lib/accountData";
import { runAccountDeletion } from "../lib/accountDeletion";
import { deviceCacheRemove } from "../lib/deviceCache";
import { setPushRegistrationPaused, unregisterPushToken } from "../lib/pushRegistration";

// What an account leaves on this device besides the query cache. Cleared on
// every way out of an account (`leaveAccount` below).
const ACCOUNT_DEVICE_STATE: AccountDeviceState = {
  clearDeviceCaches: () => {
    clearStoredRecognizers();
    clearExperiment();
    deviceCacheRemove(POKES_NOTICE_DISMISSED_KEY);
    forgetTrialGame();
  },
  forgetPendingPlay,
  removeItem,
};

// Pending-link stashes read at sign-in for signup attribution.
const PENDING_LINK_KEYS: PendingLinkKeys = {
  friendInvite: PENDING_FRIEND_INVITE_TOKEN_KEY,
  gameShare: PENDING_GAME_SHARE_TOKEN_KEY,
  challengeLink: PENDING_CHALLENGE_LINK_TOKEN_KEY,
};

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
  signInWithApple: (req: {
    identityToken: string;
    nonce?: string;
    email?: string;
    fullName?: string;
    authorizationCode?: string;
  }) => Promise<void>;
  signInWithGoogle: (req: { idToken: string }) => Promise<void>;
  signInDev: (req: DevSignInRequest) => Promise<void>;
  impersonateUser: (target: string) => Promise<User>;
  stopImpersonating: () => Promise<User>;
  signOut: () => Promise<void>;
  /**
   * Permanently delete the signed-in account, then drop to signed-out in
   * place — no app restart. Rejects without touching stored credentials if the
   * server call fails, so an offline tap can never look like a success.
   */
  deleteAccount: () => Promise<DeleteAccountResponse>;
  setDisplayName: (name: string) => Promise<void>;
  /** Patch the signed-in user's profile (display name and/or avatar). */
  updateProfile: (patch: UpdateMeRequest) => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [auth] = useState(
    () =>
      new AuthSession({
        devOptOutKey: "highscore.disable-auto-dev",
        leaveAccount: () => forgetAccountData(queryClient, ACCOUNT_DEVICE_STATE),
        pausePush: setPushRegistrationPaused,
      }),
  );
  const state = useSyncExternalStore(auth.subscribe, auth.snapshot, auth.snapshot);
  const { session } = state;
  useEffect(() => auth.start(), [auth]);

  const signInWithApple = useCallback<AuthContextValue["signInWithApple"]>(
    async (req) => {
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
    // Best-effort, while the session still authenticates: this device stops
    // getting reminders for the account it's leaving. Bounded + never throws.
    await unregisterPushToken(token);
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
  }, [auth, session, state.token]);

  const deleteAccount = useCallback<AuthContextValue["deleteAccount"]>(async () => {
    session.check();
    const response = await runAccountDeletion({
      token: state.token,
      impersonation: state.impersonation,
      requestDelete: requestAccountDeletion,
      clearSession: () => auth.leave(session),
    });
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

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      user: state.user,
      token: state.status === "needs-display-name" ? null : state.token,
      impersonation: state.impersonation,
      signInWithApple,
      signInWithGoogle,
      signInDev,
      impersonateUser,
      stopImpersonating,
      signOut,
      deleteAccount,
      setDisplayName,
      updateProfile,
      refresh: auth.bootstrap,
    }),
    [
      state,
      signInWithApple,
      signInWithGoogle,
      signInDev,
      impersonateUser,
      stopImpersonating,
      signOut,
      deleteAccount,
      setDisplayName,
      updateProfile,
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
