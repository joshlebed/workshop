import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { MyGame } from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import {
  Button,
  bodyType,
  Columns,
  EmptyState,
  PixelIcon,
  Screen,
  scoreType,
  Text,
  tokens,
  useScreenLayout,
  useToast,
} from "../../theme";
import { fetchMyGames } from "../api/games";
import { GameIcon } from "../components/GameIcon";
import { NoteField } from "../components/NoteField";
import { ScoreCheckPanel } from "../components/ScoreCheckPanel";
import { useScoreWrite } from "../hooks/useScoreWrite";
import { recognizeLocally } from "../lib/localRecognition";
import { recognizedGameLabel, recognizedGameTarget } from "../lib/recognition";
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
import {
  type ScoreCheck,
  type ScorePostExtras,
  useScoreCheck,
  useTeachAvailable,
} from "../lib/useScoreCheck";
import { useSharePreview } from "../lib/useSharePreview";
import { useGamesRuntime } from "../runtime";
import { useViewDay } from "../state/viewDay";

// The Games-surface score picker for the share flow (the leaderboard-list
// picker's successor): a detected-score card with a one-tap Post button, a
// paste box, and My Games rows. When the detected game isn't in My Games yet,
// posting find-or-creates the catalog game and the upsert auto-adds it.
export default function PickGame() {
  const { wide } = useScreenLayout();
  const params = useLocalSearchParams<{ url?: string; text?: string; via?: string }>();
  const sharedPayload = readSharedPayload(params);
  // Provenance for the score write: only the share-intent redirect in
  // _layout.tsx sets `via=share-extension`, so its presence means the payload
  // arrived through the iOS share sheet (vs. a manual visit / in-app paste).
  const entrySource = firstParam(params.via) === "share-extension" ? "share_extension" : "paste";
  const [scoreDraft, setScoreDraft] = useState(sharedPayload);
  // The optional note under the paste box.
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSpoiler, setNoteSpoiler] = useState(false);
  const router = useRouter();
  const { token, routes } = useGamesRuntime();
  const { showToast } = useToast();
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
  const suggestionLoading = !!detected && !!token && myGamesQuery.isPending && !suggestion;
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
  const awaitingSharePreview = teachAvailable && !recognizedHere && shared === undefined;
  const check = useScoreCheck({
    gameId: awaitingSharePreview ? null : (recognized?.game.id ?? suggestion?.gameId ?? null),
    text: scoreDraft,
    periodKey: today,
    entry: "share",
    today,
    ...(recognizedHere ? { recognizedBy: recognizedHere.method } : {}),
    localRead,
  });
  // The server refused the text (a link or a title with no result in it).
  const serverResultless = shared?.kind === "rejected" || check.view.kind === "no_result_text";

  const postScore = (target: ShareGameTarget & { extras?: ScorePostExtras }) => {
    if (isResultlessShare(scoreDraft) || serverResultless) {
      showToast({
        message: "That's just a link. Paste your result text to post a score.",
        tone: "danger",
      });
      return;
    }
    const note = draftScoreNote(noteDraft);
    // Posting by ID already adds the game. Only a registry-only match
    // needs a find-or-create request before the score can be sent.
    const gameId = target.gameId ?? recognized?.game.id ?? null;
    if (
      submitScore({
        kind: "post",
        gameId,
        url: target.url,
        title: target.title,
        scoreRaw: scoreDraft.trim(),
        periodKey: today,
        entrySource,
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

  const canPost = scoreDraft.trim().length > 0 && scoreNoteFits(noteDraft);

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
            Add score
          </Text>
        </View>
      </View>

      <KeyboardAwareScrollView
        bottomOffset={tokens.space.lg}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <Columns
          wide={wide}
          gap={tokens.space.lg}
          first={
            <>
              <View style={styles.scoreBox}>
                <TextInput
                  testID="share-game-score-input"
                  value={scoreDraft}
                  onChangeText={setScoreDraft}
                  placeholder="Paste score text"
                  placeholderTextColor={tokens.text.secondary}
                  // Opened by hand (home's Paste score) there is nothing to post yet,
                  // so land in the box with the keyboard up. A share-intent arrival
                  // already has its text; the Post button is the primary there.
                  autoFocus={sharedPayload.length === 0}
                  multiline
                  maxLength={2000}
                  style={styles.scoreInput}
                />
              </View>
              {/* Optional, and quiet until there is something to post. */}
              {scoreDraft.trim().length > 0 ? (
                <NoteField
                  spoiler={noteSpoiler}
                  onSpoiler={setNoteSpoiler}
                  value={noteDraft}
                  onChange={setNoteDraft}
                  testID="share-game-note"
                />
              ) : null}
              {detected ? (
                <DetectedScoreSuggestion
                  label={detected.gameLabel}
                  suggestion={suggestion}
                  loading={suggestionLoading}
                  canPost={canPost}
                  resultless={resultlessDraft || serverResultless}
                  check={check}
                  onPost={() => {
                    if (!suggestion) return;
                    postScore(
                      check.available ? { ...suggestion, extras: check.extras() } : suggestion,
                    );
                  }}
                />
              ) : null}
            </>
          }
        >
          <View style={styles.gameSectionHeader}>
            <Text variant="heading" style={styles.gameSectionTitle}>
              Your games
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push(routes.addGame as Href)}
            testID="share-game-add-games"
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.addGames,
              (pressed || hovered) && styles.addGamesPressed,
            ]}
          >
            <View style={styles.addGamesIcon}>
              <PixelIcon name="plus" size={24} color={tokens.neon.pink} />
            </View>
            <Text style={styles.addGamesLabel}>Add game</Text>
            <PixelIcon name="chevron-right" size={16} color={tokens.neon.pink} />
          </Pressable>
          {myGamesQuery.isPending ? (
            <View style={styles.center}>
              <ActivityIndicator color={tokens.accent.default} />
            </View>
          ) : myGamesQuery.isError ? (
            <EmptyState
              title="Couldn't load your games"
              description={errorMessage(myGamesQuery.error)}
              action={
                <Button label="Retry" variant="secondary" onPress={() => myGamesQuery.refetch()} />
              }
            />
          ) : myGames.length === 0 ? (
            <EmptyState
              title="No games yet"
              description={
                suggestion
                  ? `Post above and we'll add ${suggestion.title} to your games.`
                  : "Add a game above, then paste a score to post it here."
              }
            />
          ) : (
            <View style={styles.gameList}>
              {myGames.map((mg) => {
                const target = myGameTarget(mg);
                return (
                  <GameRow
                    key={mg.gameId}
                    title={mg.game.title}
                    subtitle={shortHost(mg.game.url) ?? "Game"}
                    gameId={mg.gameId}
                    testID={`share-game-row-${mg.gameId}`}
                    disabled={
                      !canPost ||
                      (target.gameId === suggestion?.gameId && check.available && !check.canPost)
                    }
                    onPress={() =>
                      postScore(
                        target.gameId === suggestion?.gameId && check.available
                          ? { ...target, extras: check.extras() }
                          : target,
                      )
                    }
                  />
                );
              })}
            </View>
          )}
        </Columns>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

// The one-tap post surface for an auto-detected score, under the paste box:
// the game and Post, then the score we read (boxed, like the leaderboard rows)
// beside "Not right?". The list below is the
// fallback for "post it somewhere else".
function DetectedScoreSuggestion({
  label,
  suggestion,
  loading,
  canPost,
  resultless,
  check,
  onPost,
}: {
  label: string;
  suggestion: ShareGameTarget | null;
  loading: boolean;
  canPost: boolean;
  resultless: boolean;
  /** Teach v2: the dry run of this post and the picker. Renders nothing without it. */
  check: ScoreCheck;
  onPost: () => void;
}) {
  // The share carried the game's link but not the result text. Don't offer
  // one-tap post — the paste field is right below, so ask for the result.
  if (resultless) {
    return (
      <View style={styles.suggestionBox} testID="share-game-detection-resultless">
        <Text variant="label">{label} link detected</Text>
        <Text variant="caption" tone="muted">
          We got the link but not your result. Paste your result below to post a score.
        </Text>
      </View>
    );
  }

  if (loading) {
    return (
      <View style={styles.suggestionBox} testID="share-game-detection-loading">
        <View style={styles.loadingRow}>
          <ActivityIndicator color={tokens.accent.default} size="small" />
          <Text variant="game" numberOfLines={1}>
            {label}
          </Text>
        </View>
      </View>
    );
  }

  // Recognised but nowhere to post it yet: the list below is the answer.
  if (!suggestion) return null;

  const scoreValue =
    check.view.kind === "score" ? formatScoreValue(check.view.value, check.view.unit) : null;

  return (
    <View style={styles.suggestionBox} testID="share-game-detection-suggestion">
      <View style={styles.suggestionHeader}>
        <GameIcon
          gameId={suggestion?.gameId}
          style={styles.suggestionIcon}
          fallback={
            <View style={[styles.suggestionIcon, styles.gameThumbPlaceholder]}>
              <Text style={styles.suggestionGlyph}>🎮</Text>
            </View>
          }
        />
        <View style={styles.suggestionText}>
          <Text variant="game" numberOfLines={1}>
            {suggestion.title}
          </Text>
          {suggestion.gameId ? null : (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              New · adds it to your games
            </Text>
          )}
        </View>
        <Button
          label="Post"
          size="md"
          disabled={!canPost || (check.available && !check.canPost)}
          onPress={onPost}
          testID="share-game-post-suggestion"
        />
      </View>
      <ScoreCheckPanel
        check={check}
        testID="share-game-check"
        scoreRead={
          scoreValue !== null ? (
            <View style={styles.scoreValueBox} testID="share-game-score-value">
              <Text style={styles.scoreValueText}>{scoreValue}</Text>
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

function myGameTarget(mg: MyGame): ShareGameTarget {
  return { gameId: mg.gameId, title: mg.game.title, url: mg.game.url };
}

function GameRow({
  title,
  subtitle,
  gameId,
  disabled,
  onPress,
  testID,
}: {
  title: string;
  subtitle: string;
  gameId: string;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Post score to ${title}`}
      accessibilityState={{ disabled }}
      onPress={disabled ? undefined : onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.gameRow,
        pressed && !disabled && styles.gameRowPressed,
        disabled && styles.disabledRow,
      ]}
    >
      <GameIcon
        gameId={gameId}
        style={styles.gameThumb}
        fallback={
          <View style={[styles.gameThumb, styles.gameThumbPlaceholder]}>
            <Text style={styles.gameThumbGlyph}>🏆</Text>
          </View>
        }
      />
      <View style={styles.rowBody}>
        <Text variant="game" numberOfLines={1} style={styles.rowTitle}>
          {title}
        </Text>
        <Text variant="caption" tone="muted" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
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

function shortHost(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: tokens.bg.canvas,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
    paddingRight: tokens.space.lg,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.sm,
  },
  navButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.md,
  },
  navButtonPressed: { backgroundColor: tokens.bg.elevated },
  headerTitleBlock: { flex: 1, minWidth: 0, gap: tokens.space.xs, paddingTop: 4 },
  title: { fontSize: tokens.font.size.xl },
  center: { alignItems: "center", justifyContent: "center", padding: tokens.space.xl },
  body: {
    paddingHorizontal: tokens.space.lg,
    paddingBottom: tokens.space.xxl,
    gap: tokens.space.lg,
  },
  suggestionBox: {
    gap: tokens.space.sm,
    padding: tokens.space.md,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.surface,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  suggestionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
  },
  suggestionText: { flex: 1, minWidth: 0, gap: 2 },
  suggestionIcon: { width: 32, height: 32, borderRadius: tokens.radius.sm },
  suggestionGlyph: { fontSize: 18, lineHeight: 22 },
  // Same boxed numeral as the leaderboard rows.
  scoreValueBox: {
    flexShrink: 0,
    minWidth: 32,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: 4,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  scoreValueText: { ...scoreType(10), lineHeight: 14, color: tokens.text.primary },
  addGames: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    padding: tokens.space.md,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
    marginTop: -tokens.space.sm,
  },
  addGamesPressed: { backgroundColor: tokens.accent.muted },
  addGamesIcon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  addGamesLabel: {
    ...bodyType("semibold"),
    flex: 1,
    fontSize: tokens.font.size.md,
    color: tokens.neon.pink,
  },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  scoreBox: { gap: tokens.space.sm },
  scoreInput: {
    ...bodyType(),
    minHeight: 116,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.md,
    color: tokens.text.primary,
    fontSize: tokens.font.size.md,
    backgroundColor: tokens.bg.elevated,
    textAlignVertical: "top",
  },
  gameSectionHeader: { gap: 2 },
  gameSectionTitle: { fontSize: tokens.font.size.md },
  gameList: { gap: tokens.space.sm },
  gameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    padding: tokens.space.md,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.canvas,
    minHeight: 76,
  },
  gameRowPressed: { backgroundColor: tokens.bg.surface },

  disabledRow: { opacity: 0.55 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { color: tokens.text.primary },
  gameThumb: {
    width: 44,
    height: 44,
    borderRadius: tokens.radius.sm,
  },
  gameThumbPlaceholder: { alignItems: "center", justifyContent: "center" },
  gameThumbGlyph: {
    fontSize: tokens.font.size.lg,
  },
});
