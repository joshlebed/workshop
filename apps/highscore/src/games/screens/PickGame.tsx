import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { type GamesResponse, hasScoreCredit, type MyGame } from "@workshop/shared/games";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import {
  Button,
  bodyType,
  Columns,
  EmptyState,
  PixelIcon,
  Screen,
  Text,
  tokens,
  useScreenLayout,
} from "../../theme";
import { fetchMyGames } from "../api/games";
import { ComposerNotice } from "../components/ComposerNotice";
import { GameIcon } from "../components/GameIcon";
import { HeaderLink } from "../components/HeaderLink";
import { ResultField } from "../components/ResultField";
import { ScoreActions, useScoreActionsClearance } from "../components/ScoreActions";
import { ScoreCheckPanel } from "../components/ScoreCheckPanel";
import { useDraftInvites } from "../components/ScoreInvites";
import { ScoreReading } from "../components/ScoreReading";
import { useScoreWrite } from "../hooks/useScoreWrite";
import { recognizeLocally } from "../lib/localRecognition";
import { recognizedGameLabel, recognizedGameTarget } from "../lib/recognition";
import { rejectedView } from "../lib/scoreCheck";
import { draftScoreNote, scoreNoteFits } from "../lib/scoreNotes";
import {
  detectSharedScore,
  isResultlessShare,
  pickSuggestedGameTarget,
  type ShareGameTarget,
} from "../lib/shareScoreDetection";
import { useGameRecognizers } from "../lib/useGameRecognizers";
import { useLocalScoreRead } from "../lib/useLocalScoreRead";
import { useRecognizedGame } from "../lib/useRecognizedGame";
import { type ScorePostExtras, useScoreCheck, useTeachAvailable } from "../lib/useScoreCheck";
import { useSharePreview } from "../lib/useSharePreview";
import { useGamesRuntime } from "../runtime";
import { useViewDay } from "../state/viewDay";

// Add score: one thing at a time. An empty screen asks for a paste. A pasted
// result becomes the player's entry (the game, the score, their text, a note
// beside Post). The games list is
// only the answer to "which game is this?": it opens by itself when nothing
// recognized the text, and behind "Choose a game" when something did. Wide
// windows keep it beside the entry. When the game isn't in My Games yet,
// posting find-or-creates the catalog game and the upsert auto-adds it.
export default function PickGame() {
  const { wide } = useScreenLayout();
  const { bottomOffset, onSpaceBelowCaret } = useScoreActionsClearance();
  const params = useLocalSearchParams<{ url?: string; text?: string; via?: string }>();
  const sharedPayload = readSharedPayload(params);
  // Provenance for the score write: only the share-intent redirect in
  // _layout.tsx sets `via=share-extension`, so its presence means the payload
  // arrived through the iOS share sheet (vs. a manual visit / in-app paste).
  const entrySource = firstParam(params.via) === "share-extension" ? "share_extension" : "paste";
  const [scoreDraft, setScoreDraft] = useState(sharedPayload);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSpoiler, setNoteSpoiler] = useState(false);
  // The game picked from the list, which beats whatever the text looks like.
  const [chosen, setChosen] = useState<ShareGameTarget | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const router = useRouter();
  const { token, routes, user } = useGamesRuntime();
  const submitScore = useScoreWrite();

  // Detect against the live draft, not the frozen share payload: the paste box
  // lives on this screen, so filling in a result the iOS share sheet dropped
  // should light up the Post button without a trip through another surface.
  const detectedScore = useMemo(() => detectSharedScore(scoreDraft), [scoreDraft]);
  // A game share whose grid was dropped at the share-sheet boundary arrives as
  // just the game's referral URL (e.g. `dailytens.com/?ref=<id>`). It still
  // matches the game's text pattern, so `detectedScore` is non-null, but there
  // is no result to post — one-tap posting would store a bare link.
  const resultlessDraft = isResultlessShare(scoreDraft);
  const { today, setViewDate } = useViewDay();

  const myGamesQuery = useQuery({
    queryKey: queryKeys.games.mine(today),
    queryFn: () => fetchMyGames(today, token),
    enabled: !!token,
  });
  const myGames = myGamesQuery.data?.games ?? [];

  // The device recognizes the game itself, from recognizers it keeps (see
  // `localRecognition.ts`): no request, so the card is up with the text even
  // on a share that cold-started the app. Null when it has none yet or
  // cannot place this text — then the server is asked, as before.
  const myGameIds = useMemo(
    () => (myGamesQuery.data ? new Set(myGamesQuery.data.games.map((g) => g.gameId)) : null),
    [myGamesQuery.data],
  );
  const recognizers = useGameRecognizers(myGameIds);
  const recognizedHere = useMemo(
    () => recognizeLocally(scoreDraft, recognizers, myGameIds),
    [scoreDraft, recognizers, myGameIds],
  );

  // Server-side recognition, for what the device could not place: it knows
  // every game with stored scores and has a classifier for a share with no
  // name in it. Null whenever it has no answer (yet) — the registry
  // detection above stays the behaviour then.
  //
  // Teach v2 accounts ask once for both the game and what posting there would
  // record (`POST /v1/games/score-preview`); recognition is not asked again.
  const teachAvailable = useTeachAvailable();
  const shared = useSharePreview(recognizedHere ? "" : scoreDraft, today);
  const recognizedAlone = useRecognizedGame(teachAvailable || recognizedHere ? "" : scoreDraft);
  const recognized =
    recognizedHere ??
    (teachAvailable ? (shared?.kind === "preview" ? shared.match : null) : recognizedAlone);
  const detected = recognized ? { gameLabel: recognizedGameLabel(recognized) } : detectedScore;

  // Where a detected score posts: the matching My Games row when there is one,
  // otherwise the game's URL (find-or-create on post).
  const suggestion = useMemo(
    () =>
      recognized
        ? recognizedGameTarget(recognized)
        : pickSuggestedGameTarget(detectedScore, myGames),
    [recognized, detectedScore, myGames],
  );
  const target = chosen ?? suggestion;
  // Teach v2: what the one-tap post will record, and the picker when nothing
  // read the score. Checked against the catalog game even when it is not in
  // My Games yet (posting adds it). Reading the score is always the server's.
  //
  // A game recognized on the device goes straight to that game's preview.
  // Otherwise the share preview is the one request: it seeds this check's
  // cache under the game the server recognised, so the check only gets a
  // game — and could only ask for itself — once that answer is in. Before
  // that, the registry's guess at the game sent a second, identical request.
  //
  // When the recognizer carries the game's parse code, the device reads the
  // score too (same code, same QuickJS as the server) and the check shows it
  // until the server's dry run lands — nothing on the card waits on a request.
  const localRead = useLocalScoreRead(recognizedHere, scoreDraft);
  // What the device recognized only speaks for the game it recognized.
  const targetId = chosen ? chosen.gameId : (recognized?.game.id ?? suggestion?.gameId ?? null);
  const placedHere = recognizedHere?.game.id === targetId ? recognizedHere : null;
  const awaitingSharePreview = teachAvailable && !recognizedHere && shared === undefined;
  const check = useScoreCheck({
    gameId: awaitingSharePreview && !chosen ? null : targetId,
    text: scoreDraft,
    periodKey: today,
    entry: "share",
    today,
    ...(placedHere ? { recognizedBy: placedHere.method } : {}),
    localRead: placedHere ? localRead : null,
  });
  // The server refused the text (a link or a title with no result in it).
  const serverResultless = shared?.kind === "rejected" || check.view.kind === "no_result_text";

  const empty = scoreDraft.trim().length === 0;
  const resultless = !empty && (resultlessDraft || serverResultless);
  const existing = myGames
    .find((g) => g.gameId === targetId)
    ?.standings.entries.find((e) => hasScoreCredit(e, user?.id));
  const teammate = existing && existing.userId !== user?.id;
  const invites = useDraftInvites(
    target && !existing && !empty && !resultless && check.view.kind !== "wrong_game"
      ? { gameId: targetId, title: target.title, periodKey: today, url: target.url }
      : null,
  );
  const postScore = (target: ShareGameTarget & { extras?: ScorePostExtras }) => {
    const note = draftScoreNote(noteDraft);
    // Posting by ID already adds the game. Only a registry-only match
    // needs a find-or-create request before the score can be sent.
    const gameId = target.gameId ?? (chosen ? null : (recognized?.game.id ?? null));
    if (
      submitScore({
        kind: "post",
        gameId,
        url: target.url,
        title: target.title,
        scoreRaw: scoreDraft.trim(),
        periodKey: today,
        entrySource,
        inviteeIds: invites.inviteeIds,
        ...(target.extras ? { extras: target.extras } : {}),
        ...(note ? { note, noteSpoiler } : {}),
      })
    ) {
      setViewDate(today);
      router.replace(routes.home as Href);
    }
  };

  const onCancel = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(routes.root as Href);
    }
  };

  // Pushed, so Back returns to this screen with its draft.
  const openAddGames = () => router.push(routes.addGame as Href);

  const canPost =
    !teammate &&
    !empty &&
    !!target &&
    !resultless &&
    scoreNoteFits(noteDraft) &&
    (!check.available || check.canPost);
  const post = () => {
    if (!target || !canPost) return;
    postScore(check.available ? { ...target, extras: check.extras() } : target);
  };
  // Still working out the game: the server has the text, or My Games is loading.
  const looking =
    !empty &&
    !target &&
    !resultless &&
    (awaitingSharePreview || (!!token && myGamesQuery.isPending));
  const unplaced = !empty && !target && !resultless && !looking;
  const showList = wide || unplaced || (listOpen && !empty);
  const linkOf = detected ? `the ${detected.gameLabel} link` : null;
  const refused = shared?.kind === "rejected" ? rejectedView(shared.reason) : check.view;
  const resultlessCopy = linkOf
    ? `That's only ${linkOf}. Paste your result.`
    : refused.kind === "no_result_text"
      ? refused.copy
      : "That's just a link. Paste your result.";

  return (
    <Screen wide={wide} style={styles.root} testID="share-pick-game">
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          onPress={onCancel}
          testID="share-game-cancel"
          hitSlop={10}
          style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
        >
          <PixelIcon name="close" size={24} color={tokens.text.primary} />
        </Pressable>
        <View style={styles.headerTitleBlock}>
          <Text variant="title" style={styles.title}>
            Post score
          </Text>
        </View>
        <HeaderLink
          icon="plus"
          label="Add games"
          onPress={openAddGames}
          testID="share-game-find-games"
        />
      </View>

      <KeyboardAwareScrollView
        // Keeps Post above the keyboard while the note is being typed.
        bottomOffset={bottomOffset}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <Columns
          wide={wide}
          gap={tokens.space.lg}
          first={
            <>
              {target ? (
                <View style={styles.entryHeader} testID="share-game-detection-suggestion">
                  <GameIcon
                    gameId={target.gameId}
                    style={styles.entryIcon}
                    fallback={
                      <View style={[styles.entryIcon, styles.iconFallback]}>
                        <Text style={styles.iconGlyph}>🎮</Text>
                      </View>
                    }
                  />
                  <View style={styles.entryTitle}>
                    <Text variant="game" numberOfLines={2}>
                      {target.title}
                    </Text>
                    {target.gameId ? null : (
                      <Text variant="caption" tone="muted">
                        New · adds it to your games
                      </Text>
                    )}
                  </View>
                  <ScoreReading check={check} testID="share-game-check" />
                </View>
              ) : null}
              <ResultField
                onSpaceBelowCaret={onSpaceBelowCaret}
                key="result"
                value={scoreDraft}
                onChangeText={setScoreDraft}
                onSubmit={post}
                // Opened by hand (home's Paste score) there is nothing to post yet,
                // so land in the box with the keyboard up. A share-intent arrival
                // already has its text; the Post button is the primary there.
                autoFocus={sharedPayload.length === 0}
                testID="share-game-score-input"
              />
              {empty ? (
                <Text variant="label" tone="muted">
                  {target
                    ? "Copy it from the game, then paste it here."
                    : "From any daily game. We'll work out which one."}
                </Text>
              ) : null}
              {resultless ? (
                <ComposerNotice testID="share-game-detection-resultless">
                  <Text variant="label">{resultlessCopy}</Text>
                </ComposerNotice>
              ) : null}
              {looking ? (
                <View style={styles.looking} testID="share-game-detection-loading">
                  <ActivityIndicator color={tokens.text.muted} size="small" />
                  <Text variant="label" tone="muted">
                    Finding the game…
                  </Text>
                </View>
              ) : null}
              {target && !empty && !resultless ? (
                <>
                  <ScoreCheckPanel
                    check={check}
                    readingShown
                    testID="share-game-check"
                    postDisabled={!canPost}
                    onPostToOther={(gameId, title) =>
                      postScore({
                        gameId,
                        title,
                        url: myGames.find((mg) => mg.gameId === gameId)?.game.url ?? "",
                        extras: {
                          body: target.gameId
                            ? { wrongGame: { gameId: target.gameId, choice: "there" } }
                            : {},
                          scoreDirection: null,
                        },
                      })
                    }
                  />
                  {teammate && targetId ? (
                    <ComposerNotice>
                      <Text variant="label">
                        You’re already on a shared score. Leave it on the board to post your own.
                      </Text>
                      <Button
                        label="Open shared score"
                        variant="secondary"
                        onPress={() => router.push(routes.game(targetId, today) as Href)}
                      />
                    </ComposerNotice>
                  ) : (
                    <>
                      {!!existing?.playedWith?.length && (
                        <ComposerNotice>
                          <Text variant="label">This updates the shared score for everyone.</Text>
                        </ComposerNotice>
                      )}
                      <ScoreActions
                        invites={invites}
                        note={{
                          value: noteDraft,
                          onChange: setNoteDraft,
                          spoiler: noteSpoiler,
                          onSpoiler: setNoteSpoiler,
                          testID: "share-game-note",
                        }}
                        wrongGame={check.view.kind === "wrong_game"}
                        disabled={!canPost}
                        onSubmit={post}
                        testID="share-game-post-suggestion"
                      />
                    </>
                  )}
                  {wide ? null : (
                    <Pressable
                      accessibilityRole="button"
                      aria-expanded={listOpen}
                      onPress={() => setListOpen((open) => !open)}
                      style={styles.switchGame}
                      testID="share-game-choose"
                    >
                      <Text variant="label" tone="muted">
                        Not {target.title}?{"  "}
                        <Text variant="label" style={styles.link}>
                          Choose a game
                        </Text>
                      </Text>
                    </Pressable>
                  )}
                </>
              ) : null}
            </>
          }
        >
          {showList ? (
            <GameChoices
              heading={unplaced ? "Which game is this?" : "Your games"}
              query={myGamesQuery}
              selectedId={targetId}
              onChoose={(game) => {
                setChosen(game);
                setListOpen(false);
              }}
              onAddGames={openAddGames}
            />
          ) : null}
        </Columns>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

/** My Games as plain rows: tap one to say which game the result is for. */
function GameChoices({
  heading,
  query,
  selectedId,
  onChoose,
  onAddGames,
}: {
  heading: string;
  query: Pick<
    UseQueryResult<GamesResponse>,
    "data" | "error" | "isPending" | "isError" | "refetch"
  >;
  selectedId: string | null;
  onChoose: (game: ShareGameTarget) => void;
  onAddGames: () => void;
}) {
  const games = query.data?.games ?? [];
  return (
    <View>
      <Text variant="heading" style={styles.choicesTitle}>
        {query.data && games.length === 0 ? "You haven’t added any games yet." : heading}
      </Text>
      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : query.isError && !query.data ? (
        <EmptyState
          title="Couldn't load your games"
          description={errorMessage(query.error)}
          action={<Button label="Retry" variant="secondary" onPress={() => query.refetch()} />}
        />
      ) : games.length > 0 ? (
        <View role="radiogroup" aria-label={heading}>
          {games.map((mg) => (
            <GameRow
              key={mg.gameId}
              game={mg}
              selected={mg.gameId === selectedId}
              onPress={() => onChoose(myGameTarget(mg))}
            />
          ))}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPress={onAddGames}
        testID="share-game-add-games"
        style={rowStyle}
      >
        <View style={[styles.rowIcon, styles.iconFallback]}>
          <PixelIcon name="plus" size={24} color={tokens.neon.pink} />
        </View>
        <Text style={styles.addGames}>Add games</Text>
      </Pressable>
    </View>
  );
}

function myGameTarget(mg: MyGame): ShareGameTarget {
  return { gameId: mg.gameId, title: mg.game.title, url: mg.game.url };
}

function rowStyle({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) {
  return [styles.gameRow, (pressed || hovered) && styles.gameRowPressed];
}

function GameRow({
  game,
  selected,
  onPress,
}: {
  game: MyGame;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      accessibilityLabel={game.game.title}
      onPress={onPress}
      testID={`share-game-row-${game.gameId}`}
      style={rowStyle}
    >
      <GameIcon
        gameId={game.gameId}
        style={styles.rowIcon}
        fallback={
          <View style={[styles.rowIcon, styles.iconFallback]}>
            <Text style={styles.iconGlyph}>🏆</Text>
          </View>
        }
      />
      <Text variant="game" numberOfLines={1} style={styles.rowTitle}>
        {game.game.title}
      </Text>
      {selected ? <PixelIcon name="check" size={24} color={tokens.neon.pink} /> : null}
    </Pressable>
  );
}

function readSharedPayload(params: { url?: string | string[]; text?: string | string[] }): string {
  const text = firstParam(params.text);
  if (text) return text;
  return firstParam(params.url) ?? "";
}

function firstParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: tokens.bg.canvas,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.lg,
  },
  navButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.md,
  },
  navButtonPressed: { backgroundColor: tokens.bg.elevated },
  headerTitleBlock: { flex: 1, minWidth: 0 },
  title: { fontSize: tokens.font.size.xl },
  center: { alignItems: "center", justifyContent: "center", padding: tokens.space.xl },
  body: {
    paddingHorizontal: tokens.space.lg,
    paddingBottom: tokens.space.xxl,
    gap: tokens.space.lg,
  },
  entryHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    // Room for the reading, so nothing moves when it arrives.
    minHeight: 48,
  },
  entryIcon: { width: 40, height: 40, borderRadius: tokens.radius.sm },
  entryTitle: { flex: 1, minWidth: 0, gap: 2 },
  iconFallback: { alignItems: "center", justifyContent: "center" },
  iconGlyph: { fontSize: 18, lineHeight: 24 },
  looking: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm, minHeight: 24 },
  switchGame: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  link: { color: tokens.neon.pinkTint, textDecorationLine: "underline" },
  choicesTitle: { fontSize: tokens.font.size.md, marginBottom: tokens.space.xs },
  gameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 52,
    // The pressed fill bleeds past the text, so the text keeps the margin.
    paddingHorizontal: tokens.space.sm,
    marginHorizontal: -tokens.space.sm,
    borderRadius: tokens.radius.sm,
  },
  gameRowPressed: { backgroundColor: tokens.bg.surface },
  rowIcon: { width: 32, height: 32, borderRadius: tokens.radius.sm },
  rowTitle: { flex: 1, minWidth: 0 },
  addGames: { ...bodyType("semibold"), fontSize: tokens.font.size.md, color: tokens.neon.pink },
});
