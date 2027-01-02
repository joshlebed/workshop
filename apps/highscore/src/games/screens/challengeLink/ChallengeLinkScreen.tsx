import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { fetchFriendProfile } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { removeItem, setItem } from "@workshop/api-client/storage";
import type { ChallengeLinkPreview } from "@workshop/shared/challengeLinks";
import { haptics } from "@workshop/ui";
import { type Href, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator } from "react-native";
import { Button, Text, tokens, useToast } from "../../../theme";
import { joinChallengeLink } from "../../api/challengeLinkJoin";
import { challengeLinkQueryKey, fetchChallengeLink } from "../../api/challengeLinkLanding";
import { OpenInAppCard } from "../../components/OpenInAppCard";
import { useInAppBrowserPrompt } from "../../hooks/useInAppBrowserPrompt";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import {
  challengeAddAction,
  challengeForToday,
  challengeGamePath,
  challengeHeadline,
  challengeJoinOutcome,
  challengerName,
  challengeStashSpent,
  currentChallengeLanding,
  type DecidedChallengeLanding,
  decidedChallengeLanding,
  profileSummaryLine,
} from "../../lib/challengeLanding";
import { localDateKey } from "../../lib/gameDate";
import { OTHER_LINK_STASH_KEYS, PENDING_CHALLENGE_LINK_TOKEN_KEY } from "../../lib/inviteStash";
import { useGamesRuntime } from "../../runtime";
import { FriendsOfFriendStep } from "./FriendsOfFriendStep";
import { Centered, CenteredPage, ChallengeGameRow, LinkMessage, PersonHead } from "./parts";

/**
 * `/c/:token` — a challenge link. A link
 * anyone mints works for whoever opens it, an account or not.
 *
 *   - no account → a public preview, one button to sign-in (the token is
 *     stashed so sign-in and the display-name step come back here)
 *   - each landing is one centred block (`CenteredPage`): picture, headline,
 *     game row, buttons
 *   - the challenger, or a friend → straight to the game detail
 *   - an account that is not a friend → the challenger, the game, the score:
 *     Add / View profile / Go to {game}. `?new=1` (set by AuthGate for an
 *     account made within the hour) is the new-account form: Add, or Not now.
 *   - Add that made the friendship → the friend's friends, then the game
 *   - a dead link or a block either way → one message and a way home
 *
 * Rules live in `lib/challengeLanding.ts`; apps/highscore/CLAUDE.md →
 * "Share flow".
 */
export default function ChallengeLinkScreen() {
  const params = useLocalSearchParams<{ token?: string; new?: string }>();
  const linkToken = Array.isArray(params.token) ? params.token[0] : params.token;
  const newAccount = (Array.isArray(params.new) ? params.new[0] : params.new) === "1";
  const { status, token: authToken, appName, appScheme, routes } = useGamesRuntime();
  const router = useRouter();
  const signedIn = status === "signed-in";
  const { showAppPrompt, continueOnWeb } = useInAppBrowserPrompt(
    linkToken ? `/c/${encodeURIComponent(linkToken)}` : null,
  );

  // Stash first, so a trip through sign-in and the display-name step comes
  // back here. The link opened last wins: older link stashes go.
  useEffect(() => {
    if (!linkToken) return;
    setItem(PENDING_CHALLENGE_LINK_TOKEN_KEY, linkToken).catch(() => {});
    for (const key of OTHER_LINK_STASH_KEYS.challenge) removeItem(key).catch(() => {});
  }, [linkToken]);

  // Leaving an account clears every link stash (a refused refresh included),
  // so a link still on screen when that happens stashes itself again and
  // sign-in comes back to it. Only the screen in front: one left lower in the
  // stack must not bring an old link back after a plain sign-out.
  const focused = useIsFocused();
  useEffect(() => {
    if (linkToken && focused && status === "signed-out")
      setItem(PENDING_CHALLENGE_LINK_TOKEN_KEY, linkToken).catch(() => {});
  }, [linkToken, focused, status]);

  // The viewer's local date, fixed for the life of the screen: the server
  // decides `current` (and sends the score) by it, and the landing reads it.
  const [today] = useState(localDateKey);
  const resolveQuery = useQuery({
    queryKey: challengeLinkQueryKey(linkToken ?? "", signedIn, today),
    queryFn: () =>
      fetchChallengeLink(linkToken ?? "", signedIn ? authToken : null, "landing", today),
    // Signed in, the read always carries the session (an expired one is a 401
    // that `apiRequest` refreshes), so the answer knows the viewer.
    enabled:
      !!linkToken && !showAppPrompt && ((signedIn && !!authToken) || status === "signed-out"),
    // Drives a one-shot redirect: always the current relationship, never a cached one.
    staleTime: 0,
    gcTime: 0,
    // A decided landing is frozen anyway; no reads behind it on focus.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 2,
  });
  const dead = resolveQuery.error instanceof ApiError && resolveQuery.error.status === 404;

  // Once a signed-in landing is decided it holds (`currentChallengeLanding`):
  // a later read that says "friends now" must not swap the stranger landing
  // (and its friends step after Add) for the friend redirect.
  const [decided, setDecided] = useState<DecidedChallengeLanding<ChallengeLinkPreview> | null>(
    null,
  );
  const data = resolveQuery.data;
  const resolved = useMemo(
    () => (data ? challengeForToday(data, today) : undefined),
    [data, today],
  );
  const landing = currentChallengeLanding(decided, resolved, signedIn);
  const kind = landing?.kind ?? null;

  // The stash is used up once a signed-in landing is decided, or the link is
  // dead (so sign-in never bounces back to it). Not on the preview, and not on
  // a read that came back without the viewer.
  useEffect(() => {
    if (challengeStashSpent(kind, dead))
      removeItem(PENDING_CHALLENGE_LINK_TOKEN_KEY).catch(() => {});
  }, [kind, dead]);

  useEffect(() => {
    if (decided || !signedIn) return;
    const next = decidedChallengeLanding(landing);
    if (!next) return;
    setDecided(next);
    if (next.kind === "game") router.replace(challengeGamePath(next.preview, today) as Href);
  }, [decided, signedIn, landing, router, today]);

  // Signed in but the answer did not know the viewer: read again once, then
  // offer Try again. Never the signed-out preview.
  const [viewerReread, setViewerReread] = useState(false);
  const refetchResolve = resolveQuery.refetch;
  const fetching = resolveQuery.isFetching;
  useEffect(() => {
    if (kind !== "no-viewer" || viewerReread || fetching) return;
    setViewerReread(true);
    void refetchResolve();
  }, [kind, viewerReread, fetching, refetchResolve]);

  const goHome = () => router.replace(routes.root as Href);

  if (showAppPrompt) {
    return (
      <Centered testID="challenge-open-in-app">
        <OpenInAppCard
          appName={appName}
          url={`${appScheme}:///c/${encodeURIComponent(linkToken ?? "")}`}
          onContinue={continueOnWeb}
        />
      </Centered>
    );
  }

  if (!linkToken) {
    return (
      <LinkMessage
        title="This link is incomplete"
        body="Ask your friend for a new link."
        actionLabel="Go home"
        onAction={goHome}
        testID="challenge-missing"
      />
    );
  }

  const resolveError = (
    <LinkMessage
      title="Couldn't open the challenge"
      body="Check your connection and try again."
      actionLabel="Try again"
      onAction={() => void resolveQuery.refetch()}
      secondary={{ label: "Go home", onPress: goHome, testID: "challenge-error-home" }}
      testID="challenge-error"
    />
  );

  // A decided landing outlives any later read, failed ones included.
  if (!decided) {
    if (dead) {
      return (
        <LinkMessage
          title="Challenge not found"
          body="Ask your friend for a new link."
          actionLabel="Go home"
          onAction={goHome}
          testID="challenge-dead"
        />
      );
    }
    if (resolveQuery.isError) return resolveError;
  }

  if (!landing) return <Loading />;
  if (landing.kind === "preview") {
    return (
      <PublicPreview
        preview={landing.preview}
        onSignIn={() => router.replace(routes.signIn as Href)}
      />
    );
  }
  if (landing.kind === "game") return <Loading />;
  if (landing.kind === "no-viewer") {
    return viewerReread && !fetching ? resolveError : <Loading />;
  }
  return (
    <StrangerLanding
      preview={landing.preview}
      today={today}
      linkToken={linkToken}
      authToken={authToken}
      newAccount={newAccount}
    />
  );
}

function Loading() {
  return (
    <Centered testID="challenge-loading">
      <ActivityIndicator color={tokens.accent.default} />
    </Centered>
  );
}

/** No account: who challenged you, to what, the score to beat, and one way in. */
function PublicPreview({
  preview,
  onSignIn,
}: {
  preview: ChallengeLinkPreview;
  onSignIn: () => void;
}) {
  const { title } = challengeHeadline(preview);
  return (
    <CenteredPage
      testID="challenge-preview"
      actions={
        <Button label="Sign in to play" size="lg" onPress={onSignIn} testID="challenge-sign-in" />
      }
    >
      <PersonHead person={preview.challenger} title={title} testID="challenge-preview-head" />
      <ChallengeGameRow
        game={preview.game}
        score={preview.score?.display ?? null}
        testID="challenge-preview-game"
      />
    </CenteredPage>
  );
}

/**
 * An account that is not the challenger's friend. Full form: Add / Go to
 * {game} / View profile. New-account form: Add, or a quiet Not now.
 */
function StrangerLanding({
  preview,
  today,
  linkToken,
  authToken,
  newAccount,
}: {
  preview: ChallengeLinkPreview;
  today: string;
  linkToken: string;
  authToken: string | null;
  newAccount: boolean;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const openProfile = useOpenProfile();
  const { showToast } = useToast();
  const [phase, setPhase] = useState<"landing" | "friends" | "requested">("landing");
  const name = challengerName(preview);
  const gamePath = challengeGamePath(preview, today);
  const goToGame = useCallback(() => router.replace(gamePath as Href), [router, gamePath]);

  // The vouched profile read (the link token lets a stranger see it): a line
  // of who they are. Best effort; the landing never waits on it.
  const profileQuery = useQuery({
    queryKey: [...queryKeys.friends.profile(preview.challenger.userId, today), "via-challenge"],
    queryFn: () => fetchFriendProfile(preview.challenger.userId, today, authToken, linkToken),
    enabled: !newAccount,
    retry: false,
  });
  const summary = profileQuery.data ? profileSummaryLine(profileQuery.data) : null;

  const join = useMutation({
    mutationFn: () => joinChallengeLink(linkToken, authToken),
    onSuccess: (data) => {
      haptics.medium();
      void queryClient.invalidateQueries({ queryKey: queryKeys.friends.all });
      void queryClient.invalidateQueries({ queryKey: ["games"] });
      setPhase(challengeJoinOutcome(data.status) === "friends" ? "friends" : "requested");
    },
    onError: (e) => showToast({ message: errorMessage(e, `Couldn't add ${name}`), tone: "danger" }),
  });

  if (phase === "friends") {
    return <FriendsOfFriendStep friend={preview.challenger} token={authToken} onDone={goToGame} />;
  }

  const { title } = challengeHeadline(preview);
  const action = challengeAddAction({
    ...preview,
    viewer: {
      isSelf: false,
      isFriend: false,
      requestPending: phase === "requested" || !!preview.viewer?.requestPending,
    },
  });
  const sent = action.kind === "sent";

  const actions = newAccount ? (
    <>
      {sent ? (
        <Button
          label={`Go to ${preview.game.title}`}
          size="lg"
          onPress={goToGame}
          testID="challenge-go"
        />
      ) : (
        <Button
          label={action.label}
          size="lg"
          onPress={() => join.mutate()}
          loading={join.isPending}
          disabled={join.isPending}
          testID="challenge-add"
        />
      )}
      {sent ? null : (
        <Button
          label="Not now"
          variant="ghost"
          onPress={goToGame}
          disabled={join.isPending}
          testID="challenge-not-now"
        />
      )}
    </>
  ) : (
    <>
      {sent ? null : (
        <Button
          label={action.label}
          onPress={() => join.mutate()}
          loading={join.isPending}
          disabled={join.isPending}
          testID="challenge-add"
        />
      )}
      <Button
        label={`Go to ${preview.game.title}`}
        variant={sent ? "primary" : "secondary"}
        onPress={goToGame}
        disabled={join.isPending}
        testID="challenge-go"
      />
      <Button
        label="View profile"
        variant="ghost"
        onPress={() => openProfile(preview.challenger.userId, linkToken)}
        disabled={join.isPending}
        testID="challenge-view-profile"
      />
    </>
  );

  return (
    <CenteredPage testID={newAccount ? "challenge-welcome" : "challenge-landing"} actions={actions}>
      <PersonHead
        person={preview.challenger}
        title={newAccount ? title : name}
        line={newAccount ? null : summary}
        onPress={newAccount ? undefined : () => openProfile(preview.challenger.userId, linkToken)}
        testID="challenge-landing-head"
      />
      {newAccount ? null : (
        <Text variant="heading" testID="challenge-landing-title">
          {title}
        </Text>
      )}
      <ChallengeGameRow
        game={preview.game}
        score={preview.score?.display ?? null}
        testID="challenge-landing-game"
      />
      {sent ? (
        <Text variant="heading" testID="challenge-sent-title">
          Request sent
        </Text>
      ) : null}
    </CenteredPage>
  );
}
