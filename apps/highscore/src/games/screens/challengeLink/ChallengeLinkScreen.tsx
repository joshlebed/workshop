import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { fetchFriendProfile } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { removeItem, setItem } from "@workshop/api-client/storage";
import { haptics } from "@workshop/ui";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet } from "react-native";
import { Button, Text, tokens, useToast } from "../../../theme";
import {
  type ChallengeLinkLanding,
  challengeLinkQueryKey,
  fetchChallengeLink,
  joinChallengeLink,
} from "../../api/challengeLinkLanding";
import { OpenInAppCard } from "../../components/OpenInAppCard";
import { useInAppBrowserPrompt } from "../../hooks/useInAppBrowserPrompt";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import {
  challengeAddAction,
  challengeGamePath,
  challengeHeadline,
  challengeJoinOutcome,
  challengeLandingKind,
  challengerName,
  profileSummaryLine,
} from "../../lib/challengeLanding";
import { localDateKey } from "../../lib/gameDate";
import { OTHER_LINK_STASH_KEYS, PENDING_CHALLENGE_LINK_TOKEN_KEY } from "../../lib/inviteStash";
import { useGamesRuntime } from "../../runtime";
import { FriendsOfFriendStep } from "./FriendsOfFriendStep";
import { Centered, ChallengeGameRow, LinkMessage, PersonHead, PinnedPage } from "./parts";

/**
 * `/c/:token` — a challenge link (pokes v2). Not gated by the viewer: a link
 * an admin mints works for whoever opens it, an account or not.
 *
 *   - no account → a public preview, one button to sign-in (the token is
 *     stashed so sign-in and the display-name step come back here)
 *   - the challenger, or a friend → straight to the game detail
 *   - an account that is not a friend → the challenger, the game, the score:
 *     Add / View profile / Go to {game}. `?new=1` (set by AuthGate for an
 *     account made within the hour) is the new-account form: Add, or Not now.
 *   - Add that made the friendship → the friend's friends, then the game
 *   - a dead link or a block either way → one message and a way home
 *
 * Rules live in `lib/challengeLanding.ts`; docs/highscore-pokes-v2.md →
 * "Challenge links".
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

  const resolveQuery = useQuery({
    queryKey: challengeLinkQueryKey(linkToken ?? "", signedIn),
    queryFn: () => fetchChallengeLink(linkToken ?? "", signedIn ? authToken : null, "landing"),
    enabled: !!linkToken && !showAppPrompt && (signedIn || status === "signed-out"),
    // Drives a one-shot redirect: always the current relationship, never a cached one.
    staleTime: 0,
    gcTime: 0,
    retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 2,
  });
  const dead = resolveQuery.error instanceof ApiError && resolveQuery.error.status === 404;

  // Signed in, the link is used once its landing is decided. A dead link is
  // dropped too, so sign-in never bounces back to it.
  const decidedRef = useRef(false);
  useEffect(() => {
    if (dead) {
      removeItem(PENDING_CHALLENGE_LINK_TOKEN_KEY).catch(() => {});
      return;
    }
    if (!signedIn || !resolveQuery.isSuccess || decidedRef.current) return;
    decidedRef.current = true;
    removeItem(PENDING_CHALLENGE_LINK_TOKEN_KEY).catch(() => {});
    const preview = resolveQuery.data;
    if (challengeLandingKind(preview, true) === "game") {
      router.replace(challengeGamePath(preview, localDateKey()) as Href);
    }
  }, [dead, signedIn, resolveQuery.isSuccess, resolveQuery.data, router]);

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
        body="Ask your friend to send it again."
        actionLabel="Go home"
        onAction={goHome}
        testID="challenge-missing"
      />
    );
  }

  if (dead) {
    return (
      <LinkMessage
        title="Link not found"
        body="This challenge link doesn't work. Ask your friend to send it again."
        actionLabel="Go home"
        onAction={goHome}
        testID="challenge-dead"
      />
    );
  }

  if (resolveQuery.isError) {
    return (
      <LinkMessage
        title="Couldn't open the challenge"
        body="Check your connection and try again."
        actionLabel="Try again"
        onAction={() => void resolveQuery.refetch()}
        secondary={{ label: "Go home", onPress: goHome, testID: "challenge-error-home" }}
        testID="challenge-error"
      />
    );
  }

  const preview = resolveQuery.data;
  if (!preview) return <Loading />;

  const kind = challengeLandingKind(preview, signedIn);
  if (kind === "preview") {
    return (
      <PublicPreview preview={preview} onSignIn={() => router.replace(routes.signIn as Href)} />
    );
  }
  if (kind === "game") return <Loading />;
  return (
    <StrangerLanding
      preview={preview}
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
  preview: ChallengeLinkLanding;
  onSignIn: () => void;
}) {
  const { title } = challengeHeadline(preview);
  return (
    <PinnedPage
      testID="challenge-preview"
      footer={
        <Button label="Sign in to play" size="lg" onPress={onSignIn} testID="challenge-sign-in" />
      }
    >
      <PersonHead person={preview.challenger} title={title} testID="challenge-preview-head" />
      <ChallengeGameRow
        game={preview.game}
        score={preview.score?.display ?? null}
        testID="challenge-preview-game"
      />
      <Text tone="secondary">
        HighScore is where friends compare their scores on daily games. Sign in to play and see how
        you do.
      </Text>
    </PinnedPage>
  );
}

/**
 * An account that is not the challenger's friend. Full form: Add / Go to
 * {game} / View profile. New-account form: Add, or a quiet Not now.
 */
function StrangerLanding({
  preview,
  linkToken,
  authToken,
  newAccount,
}: {
  preview: ChallengeLinkLanding;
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
  const gamePath = challengeGamePath(preview, localDateKey());
  const goToGame = useCallback(() => router.replace(gamePath as Href), [router, gamePath]);

  // The vouched profile read (the link token lets a stranger see it): a line
  // of who they are. Best effort; the landing never waits on it.
  const today = localDateKey();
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

  const footer = newAccount ? (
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
    <PinnedPage testID={newAccount ? "challenge-welcome" : "challenge-landing"} footer={footer}>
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
      {action.note ? (
        <Text tone="secondary" style={styles.note} testID="challenge-add-note">
          {action.note}
        </Text>
      ) : null}
    </PinnedPage>
  );
}

const styles = StyleSheet.create({
  note: { lineHeight: 21 },
});
