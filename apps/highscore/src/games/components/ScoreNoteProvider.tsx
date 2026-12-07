// The "note on my score" sheet, mounted once at the root so every surface can
// open it: the board's own row ("Add a note" / tap the note) and the "Add
// note" action on the toast after any post (home paste sheet, board, share
// flow). One line of text, a few one-tap starters, Save. The server owns the
// rules (`PUT /v1/games/:id/scores/:periodKey/note`); the pure side is
// `../lib/scoreNotes.ts`.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GameLeaderboardResponse, GamesResponse } from "@workshop/shared/games";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { useAuth } from "../../hooks/useAuth";
import { Button, bodyType, Chip, Sheet, Text, tokens, useToast } from "../../theme";
import { setScoreNote } from "../api/games";
import {
  applyScoreNoteToBoard,
  applyScoreNoteToGames,
  canSaveScoreNote,
  draftScoreNote,
  SCORE_NOTE_CAPTION,
  SCORE_NOTE_PLACEHOLDER,
  SCORE_NOTE_SUGGESTIONS,
  type ScoreNoteTarget,
  scoreNoteCounter,
  scoreNoteErrorMessage,
  scoreNoteSavedMessage,
} from "../lib/scoreNotes";

/** What a surface knows when it opens the sheet. */
export interface OpenScoreNoteInput {
  gameId: string;
  periodKey: string;
  /** The note already on the score, if the surface has it. */
  note?: string | null;
  /** Shown under the title; looked up from the cached game list when absent. */
  gameTitle?: string;
}

interface OpenState extends ScoreNoteTarget {
  current: string | null;
  gameTitle: string | null;
}

const OpenScoreNoteContext = createContext<((input: OpenScoreNoteInput) => void) | null>(null);

export function ScoreNoteProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  // Non-null while open; `snapshot` keeps the content through the exit animation.
  const [open, setOpen] = useState<OpenState | null>(null);
  const [snapshot, setSnapshot] = useState<OpenState | null>(null);
  const [draft, setDraft] = useState("");

  const userId = user?.id ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: close on account change only
  useEffect(() => {
    setOpen(null);
  }, [userId]);

  // The note the caches already hold for the viewer's row, when the surface
  // didn't pass one (the post toast knows the score, not its note).
  const cachedNote = useCallback(
    (gameId: string, periodKey: string, viewer: string): string | null => {
      const board = queryClient.getQueryData<GameLeaderboardResponse>(
        queryKeys.games.leaderboard(gameId, periodKey),
      );
      const fromBoard = board?.entries.find((e) => e.userId === viewer);
      if (fromBoard) return fromBoard.note ?? null;
      for (const [, list] of queryClient.getQueriesData<GamesResponse>({
        queryKey: ["games", "mine"],
      })) {
        const mg = list?.games.find((g) => g.gameId === gameId);
        if (mg?.standings.periodKey !== periodKey) continue;
        const entry = mg.standings.entries.find((e) => e.userId === viewer);
        if (entry) return entry.note ?? null;
      }
      return null;
    },
    [queryClient],
  );

  const cachedTitle = useCallback(
    (gameId: string): string | null => {
      for (const [, list] of queryClient.getQueriesData<GamesResponse>({
        queryKey: ["games", "mine"],
      })) {
        const title = list?.games.find((g) => g.gameId === gameId)?.game.title;
        if (title) return title;
      }
      return null;
    },
    [queryClient],
  );

  const openNote = useCallback(
    (input: OpenScoreNoteInput) => {
      if (!userId) return;
      const current =
        input.note !== undefined
          ? (input.note ?? null)
          : cachedNote(input.gameId, input.periodKey, userId);
      const state: OpenState = {
        gameId: input.gameId,
        periodKey: input.periodKey,
        userId,
        current,
        gameTitle: input.gameTitle ?? cachedTitle(input.gameId),
      };
      setDraft(current ?? "");
      setSnapshot(state);
      setOpen(state);
    },
    [userId, cachedNote, cachedTitle],
  );

  const mutation = useMutation({
    mutationFn: ({ target, note }: { target: OpenState; note: string | null }) =>
      setScoreNote(target.gameId, target.periodKey, note, token),
    onSuccess: (data, { target }) => {
      // Show it everywhere at once; the lists refetch behind it.
      queryClient.setQueriesData<GamesResponse>({ queryKey: ["games", "mine"] }, (list) =>
        applyScoreNoteToGames(list, target, data.note),
      );
      queryClient.setQueryData<GameLeaderboardResponse>(
        queryKeys.games.leaderboard(target.gameId, target.periodKey),
        (board) => applyScoreNoteToBoard(board, target, data.note),
      );
      void queryClient.invalidateQueries({ queryKey: ["games"] });
      showToast({ message: scoreNoteSavedMessage(data.note, target.current), tone: "success" });
      setOpen(null);
    },
    onError: (error) => {
      showToast({ message: scoreNoteErrorMessage(error), tone: "danger" });
    },
  });

  const pending = mutation.isPending;
  const close = () => {
    if (!pending) setOpen(null);
  };
  const canSave = !!snapshot && !pending && canSaveScoreNote(draft, snapshot.current);
  const save = (note: string | null) => {
    if (!snapshot || pending) return;
    mutation.mutate({ target: snapshot, note });
  };
  const counter = scoreNoteCounter(draft);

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
            <View style={styles.header}>
              <Text variant="heading" numberOfLines={1}>
                {snapshot.current ? "Edit note" : "Add a note"}
              </Text>
              {snapshot.gameTitle ? (
                <Text variant="caption" tone="secondary" numberOfLines={1}>
                  {snapshot.gameTitle}
                </Text>
              ) : null}
            </View>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={SCORE_NOTE_PLACEHOLDER}
              placeholderTextColor={tokens.text.secondary}
              accessibilityLabel="Note on your score"
              autoFocus
              editable={!pending}
              // UTF-16 units, so never looser than the server's character cap.
              maxLength={80}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (canSave) save(draftScoreNote(draft));
              }}
              style={styles.input}
              testID="score-note-input"
            />
            <View style={styles.suggestions}>
              {SCORE_NOTE_SUGGESTIONS.map((suggestion) => (
                <Chip
                  key={suggestion}
                  label={suggestion}
                  selected={draftScoreNote(draft) === suggestion}
                  onPress={() => setDraft(suggestion)}
                  disabled={pending}
                  testID={`score-note-suggestion-${suggestion}`}
                />
              ))}
            </View>
            <Text variant="caption" tone="muted">
              {counter ? `${SCORE_NOTE_CAPTION} · ${counter}` : SCORE_NOTE_CAPTION}
            </Text>
            <View style={styles.actions}>
              {snapshot.current ? (
                <Button
                  label="Remove"
                  variant="ghost"
                  onPress={() => save(null)}
                  disabled={pending}
                  testID="score-note-remove"
                />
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
                label="Save"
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
  content: { gap: tokens.space.md },
  header: { gap: 2 },
  input: {
    ...bodyType(),
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    backgroundColor: tokens.bg.surface,
  },
  suggestions: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
  actions: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  actionsSpacer: { flex: 1 },
});
