// The "note on my score" sheet, mounted once at the root so every surface can
// open it: the board's own row (the note bubble, or "Add a note") and the
// "Add note" action on the toast after any post (home paste sheet, board,
// share flow). The server owns the rules
// (`PUT /v1/games/:id/scores/:periodKey/note`); the pure side is
// `../lib/scoreNotes.ts`.
//
// Layout, top to bottom: which score this is (game, day, the score itself),
// the box with its count, one-tap starters, a live preview of the row as
// friends will see it, then Remove / Cancel / Save. A refusal (too long, the
// content filter) shows under the box and keeps the text; removing a note
// toasts with Undo.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  GameLeaderboardResponse,
  GameScoreUnit,
  GameStandingsEntry,
  GamesResponse,
} from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { useAuth } from "../../hooks/useAuth";
import {
  Avatar,
  Button,
  bodyType,
  Chip,
  glow,
  Sheet,
  scoreType,
  Text,
  tokens,
  useToast,
} from "../../theme";
import { setScoreNote } from "../api/games";
import { formatGameDateLabel } from "../lib/gameDate";
import {
  applyScoreNoteToBoard,
  applyScoreNoteToGames,
  canSaveScoreNote,
  draftScoreNote,
  SCORE_NOTE_CAPTION,
  SCORE_NOTE_PLACEHOLDER,
  SCORE_NOTE_SUGGESTIONS,
  SCORE_NOTE_TOO_LONG,
  type ScoreNoteTarget,
  scoreNoteCounter,
  scoreNoteErrorMessage,
  scoreNoteSavedMessage,
} from "../lib/scoreNotes";
import { useViewDay } from "../state/viewDay";
import { NoteBubble } from "./NoteBubble";

/** What a surface knows when it opens the sheet. */
export interface OpenScoreNoteInput {
  gameId: string;
  periodKey: string;
  /** The note already on the score, if the surface has it; else read from the caches. */
  note?: string | null;
}

interface OpenState extends ScoreNoteTarget {
  current: string | null;
  game: { title: string; iconUrl: string | null; scoreUnit: GameScoreUnit | null } | null;
  /** The viewer's own row for that day, from whichever cache has it. */
  entry: GameStandingsEntry | null;
}

const OpenScoreNoteContext = createContext<((input: OpenScoreNoteInput) => void) | null>(null);

const COVER = 28;
/** Window width from which the starters wrap instead of scrolling. */
const WIDE_SHEET = 600;

// RN-Web routes Enter to `onSubmitEditing` on a multiline box only with
// `blurOnSubmit` (see GameBoard's composer); native uses `submitBehavior`.
const WEB_SUBMIT_ON_ENTER = Platform.OS === "web" ? { blurOnSubmit: true } : {};

export function ScoreNoteProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const { today } = useViewDay();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  // Non-null while open; `snapshot` keeps the content through the exit animation.
  const [open, setOpen] = useState<OpenState | null>(null);
  const [snapshot, setSnapshot] = useState<OpenState | null>(null);
  const [draft, setDraft] = useState("");
  // The server's refusal, shown under the box until the text changes.
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const wide = useWindowDimensions().width >= WIDE_SHEET;
  const inputRef = useRef<TextInputInstance | null>(null);
  // Whether the caret was moved to the end of an existing note for this open.
  const caretPlaced = useRef(false);

  const userId = user?.id ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: close on account change only
  useEffect(() => {
    setOpen(null);
  }, [userId]);

  // Everything the sheet shows besides the note comes from the caches the
  // opening surface already filled: the board for that day, else the list.
  const lookUp = useCallback(
    (gameId: string, periodKey: string, viewer: string) => {
      let game: OpenState["game"] = null;
      let entry: GameStandingsEntry | null = null;
      for (const [, list] of queryClient.getQueriesData<GamesResponse>({
        queryKey: ["games", "mine"],
      })) {
        const mg = list?.games.find((g) => g.gameId === gameId);
        if (!mg) continue;
        game ??= {
          title: mg.game.title,
          iconUrl: mg.game.iconUrl,
          scoreUnit: mg.game.scoreUnit ?? null,
        };
        if (!entry && mg.standings.periodKey === periodKey) {
          entry = mg.standings.entries.find((e) => e.userId === viewer) ?? null;
        }
      }
      const board = queryClient.getQueryData<GameLeaderboardResponse>(
        queryKeys.games.leaderboard(gameId, periodKey),
      );
      entry = board?.entries.find((e) => e.userId === viewer) ?? entry;
      return { game, entry };
    },
    [queryClient],
  );

  const openNote = useCallback(
    (input: OpenScoreNoteInput) => {
      if (!userId) return;
      const { game, entry } = lookUp(input.gameId, input.periodKey, userId);
      const current = input.note !== undefined ? (input.note ?? null) : (entry?.note ?? null);
      const state: OpenState = {
        gameId: input.gameId,
        periodKey: input.periodKey,
        userId,
        current,
        game,
        entry,
      };
      setDraft(current ?? "");
      setError(null);
      caretPlaced.current = false;
      setSnapshot(state);
      setOpen(state);
    },
    [userId, lookUp],
  );

  const writeCaches = useCallback(
    (target: ScoreNoteTarget, note: string | null) => {
      queryClient.setQueriesData<GamesResponse>({ queryKey: ["games", "mine"] }, (list) =>
        applyScoreNoteToGames(list, target, note),
      );
      queryClient.setQueryData<GameLeaderboardResponse>(
        queryKeys.games.leaderboard(target.gameId, target.periodKey),
        (board) => applyScoreNoteToBoard(board, target, note),
      );
      void queryClient.invalidateQueries({ queryKey: ["games"] });
    },
    [queryClient],
  );

  const mutation = useMutation({
    mutationFn: ({ target, note }: { target: OpenState; note: string | null }) =>
      setScoreNote(target.gameId, target.periodKey, note, token),
    onSuccess: (data, { target }) => {
      // Show it everywhere at once; the lists refetch behind it.
      writeCaches(target, data.note);
      setOpen(null);
      const previous = target.current;
      if (data.note === null && previous) {
        // Removing is one tap, so it is one tap to take back.
        showToast({
          message: scoreNoteSavedMessage(null, previous),
          tone: "success",
          durationMs: 6000,
          actionLabel: "Undo",
          onAction: () => {
            setScoreNote(target.gameId, target.periodKey, previous, token).then(
              (restored) => writeCaches(target, restored.note),
              () => showToast({ message: "Couldn't restore the note", tone: "danger" }),
            );
          },
        });
        return;
      }
      showToast({ message: scoreNoteSavedMessage(data.note, previous), tone: "success" });
    },
    onError: (e) => setError(scoreNoteErrorMessage(e)),
  });

  const pending = mutation.isPending;
  const close = () => {
    if (!pending) setOpen(null);
  };
  const canSave = !!snapshot && !pending && canSaveScoreNote(draft, snapshot.current);
  const save = (note: string | null) => {
    if (!snapshot || pending) return;
    setError(null);
    mutation.mutate({ target: snapshot, note });
  };
  const changeDraft = (text: string) => {
    setDraft(text);
    setError(null);
  };
  const counter = scoreNoteCounter(draft);
  const problem = error ?? (counter?.over ? SCORE_NOTE_TOO_LONG : null);
  const previewNote = draftScoreNote(draft);

  const entry = snapshot?.entry ?? null;
  const scoreValue =
    entry?.scoreValue != null && Number.isFinite(entry.scoreValue) ? entry.scoreValue : null;
  const name = user?.displayName?.trim() || "You";

  return (
    <OpenScoreNoteContext.Provider value={openNote}>
      {children}
      <Sheet
        visible={open !== null && Boolean(token)}
        onRequestClose={close}
        onClosed={() => setSnapshot(null)}
        testID="score-note-sheet"
      >
        {snapshot ? (
          <View style={styles.content}>
            {/* Which score this note belongs to. */}
            <View style={styles.context}>
              {snapshot.game?.iconUrl ? (
                <Image
                  source={{ uri: snapshot.game.iconUrl }}
                  style={imageStyles.cover}
                  accessibilityIgnoresInvertColors
                />
              ) : (
                <View style={[imageStyles.cover, imageStyles.coverBlank]} />
              )}
              <View style={styles.contextText}>
                {snapshot.game ? (
                  <Text variant="game" numberOfLines={1} style={styles.gameName}>
                    {snapshot.game.title}
                  </Text>
                ) : null}
                <Text variant="caption" tone="secondary">
                  {`Your score · ${formatGameDateLabel(snapshot.periodKey, today)}`}
                </Text>
              </View>
              {scoreValue !== null ? (
                <View style={styles.scoreBox}>
                  <Text style={styles.scoreBoxText}>
                    {formatScoreValue(scoreValue, snapshot.game?.scoreUnit ?? null)}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.field}>
              <TextInput
                ref={(input) => {
                  inputRef.current = input;
                  // Editing continues where the note ends: caret at the end.
                  if (input && draft.length > 0 && !caretPlaced.current) {
                    caretPlaced.current = true;
                    // Native has `setSelection`; on web the ref is the textarea.
                    const node = input as unknown as {
                      setSelection?: (start: number, end: number) => void;
                      setSelectionRange?: (start: number, end: number) => void;
                    };
                    if (node.setSelection) node.setSelection(draft.length, draft.length);
                    else node.setSelectionRange?.(draft.length, draft.length);
                  }
                }}
                value={draft}
                onChangeText={changeDraft}
                placeholder={SCORE_NOTE_PLACEHOLDER}
                placeholderTextColor={tokens.text.secondary}
                accessibilityLabel="Note on your score"
                autoFocus
                editable={!pending}
                // UTF-16 units: a little room past the cap so the count, not
                // a silent stop, tells the player it is too long.
                maxLength={120}
                // Grows to show the whole note; Return saves (a note is one line,
                // so a typed break would be folded to a space anyway).
                multiline
                submitBehavior="submit"
                {...WEB_SUBMIT_ON_ENTER}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (canSave) save(draftScoreNote(draft));
                }}
                // Web: Escape while typing closes the sheet (the modal only
                // hears it once the box has lost focus).
                onKeyPress={(event) => {
                  if (Platform.OS === "web" && event.nativeEvent.key === "Escape") close();
                }}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={[
                  styles.input,
                  focused ? styles.inputFocused : null,
                  error || counter?.over ? styles.inputError : null,
                ]}
                testID="score-note-input"
              />
              <View style={styles.fieldFoot}>
                {/* A problem replaces the hint: the server's refusal until the
                    text changes, or a draft past the cap. */}
                <Text
                  variant="caption"
                  tone={problem ? "danger" : "secondary"}
                  style={styles.fieldHint}
                  accessibilityLiveRegion="polite"
                  testID={problem ? "score-note-error" : "score-note-hint"}
                >
                  {problem ?? SCORE_NOTE_CAPTION}
                </Text>
                {counter ? (
                  <Text
                    variant="caption"
                    tone={counter.over ? "danger" : "secondary"}
                    testID="score-note-counter"
                  >
                    {counter.label}
                  </Text>
                ) : null}
              </View>
            </View>

            {/* On a phone, one row that scrolls sideways so the sheet stays short
                enough to keep Save above the keyboard; wider, they wrap. */}
            {wide ? (
              <View style={styles.suggestionsWrap}>
                {SCORE_NOTE_SUGGESTIONS.map((suggestion) => (
                  <Chip
                    key={suggestion}
                    label={suggestion}
                    selected={previewNote === suggestion}
                    onPress={() => {
                      changeDraft(suggestion);
                      // Keep typing after a starter: "🙅 No hints" + "…except the last one".
                      inputRef.current?.focus();
                    }}
                    disabled={pending}
                    testID={`score-note-suggestion-${suggestion}`}
                  />
                ))}
              </View>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                style={styles.suggestionsScroll}
                contentContainerStyle={styles.suggestions}
              >
                {SCORE_NOTE_SUGGESTIONS.map((suggestion) => (
                  <Chip
                    key={suggestion}
                    label={suggestion}
                    selected={previewNote === suggestion}
                    onPress={() => {
                      changeDraft(suggestion);
                      // Keep typing after a starter: "🙅 No hints" + "…except the last one".
                      inputRef.current?.focus();
                    }}
                    disabled={pending}
                    testID={`score-note-suggestion-${suggestion}`}
                  />
                ))}
              </ScrollView>
            )}

            {/* What friends will see: the row's identity and the bubble. */}
            <View style={styles.preview} testID="score-note-preview">
              <Text variant="overline" tone="secondary">
                Friends see
              </Text>
              <View style={styles.previewRow}>
                <Avatar
                  name={user?.displayName ?? null}
                  imageUrl={user ? userAvatarImageUrl(user.id, entry?.avatarVersion ?? null) : null}
                  size="sm"
                />
                <View style={styles.previewBody}>
                  <NoteBubble
                    note={previewNote ?? `${name}'s note shows here`}
                    placeholder={previewNote === null}
                  />
                </View>
              </View>
            </View>

            <View style={styles.actions}>
              {snapshot.current ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => save(null)}
                  disabled={pending}
                  hitSlop={8}
                  style={({ pressed }) => [styles.remove, pressed && styles.removePressed]}
                  testID="score-note-remove"
                >
                  <Text variant="label" tone="danger">
                    Remove note
                  </Text>
                </Pressable>
              ) : null}
              <View style={styles.actionsSpacer} />
              <Button
                label="Cancel"
                variant="ghost"
                onPress={close}
                disabled={pending}
                testID="score-note-cancel"
              />
              <Button
                label={snapshot.current ? "Save" : "Add note"}
                onPress={() => save(draftScoreNote(draft))}
                disabled={!canSave}
                loading={pending}
                testID="score-note-save"
              />
            </View>
          </View>
        ) : null}
      </Sheet>
    </OpenScoreNoteContext.Provider>
  );
}

/** Open the note sheet for the viewer's score on one game and day. */
export function useOpenScoreNote(): (input: OpenScoreNoteInput) => void {
  const open = useContext(OpenScoreNoteContext);
  if (!open) throw new Error("useOpenScoreNote must be used within ScoreNoteProvider");
  return open;
}

const styles = StyleSheet.create({
  // The sheet spans a desktop window; its content keeps to a phone-ish column.
  content: { gap: tokens.space.md, width: "100%", maxWidth: 560, alignSelf: "center" },
  context: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  contextText: { flex: 1, minWidth: 0, gap: 2 },
  gameName: { fontSize: 12, lineHeight: 18 },
  scoreBox: {
    flexShrink: 0,
    minWidth: 40,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: 5,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  scoreBoxText: { ...scoreType(10), lineHeight: 14, color: tokens.text.primary },
  field: { gap: tokens.space.xs },
  input: {
    ...bodyType(),
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: 10,
    maxHeight: 100,
    textAlignVertical: "top",
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    backgroundColor: tokens.bg.surface,
    // The browser's own focus outline; focus is the pink bezel + glow below.
    outlineStyle: "solid",
    outlineWidth: 0,
  },
  // DESIGN.md: a focused input is one of the few things that glows.
  inputFocused: { borderColor: tokens.neon.pink, ...glow(tokens.neon.pinkGlow, 8) },
  inputError: { borderColor: tokens.status.danger },
  fieldFoot: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: tokens.space.sm,
    minHeight: 16,
  },
  fieldHint: { flex: 1 },
  // Bleed to the sheet's edges so a chip scrolled off-screen reads as more.
  suggestionsScroll: { marginHorizontal: -tokens.space.xl, flexGrow: 0 },
  suggestions: { flexDirection: "row", gap: tokens.space.sm, paddingHorizontal: tokens.space.xl },
  suggestionsWrap: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
  preview: {
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.md,
    paddingTop: tokens.space.sm,
    paddingBottom: tokens.space.md,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.canvas,
  },
  previewRow: { flexDirection: "row", alignItems: "flex-start", gap: tokens.space.sm },
  previewBody: { flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  actionsSpacer: { flex: 1 },
  remove: { paddingVertical: tokens.space.sm, paddingHorizontal: tokens.space.xs },
  removePressed: { opacity: 0.6 },
});

// Kept apart from `styles`: the input's web-only outline props widen that
// sheet's types past what an `Image` style accepts.
const imageStyles = StyleSheet.create({
  cover: { width: COVER, height: COVER, borderRadius: tokens.radius.sm },
  coverBlank: { backgroundColor: tokens.bg.raised },
});
