// The board's paste/edit slot: rendering only. Which draft it opens with and
// what a tap submits are decided in `lib/scoreDraft.ts`; GameBoard owns the
// draft state and hands each tap to `useScoreWrite`.
import { Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, Text, tokens } from "../../theme";
import { scoreNoteChanged, scoreNoteFits } from "../lib/scoreNotes";
import { type ScorePostExtras, useScoreCheck } from "../lib/useScoreCheck";
import { NOTE_CLEARANCE, NoteField } from "./NoteField";
import { ResultField } from "./ResultField";
import { ScoreCheckPanel } from "./ScoreCheckPanel";
import { ScoreReading } from "./ScoreReading";

/** What the keyboard leaves visible under the result: the note, the buttons and a margin. */
export const COMPOSER_ACTIONS_CLEARANCE = NOTE_CLEARANCE + tokens.space.md + 44 + tokens.space.sm;

interface ScoreComposerProps {
  mode: "new" | "edit";
  inLibrary: boolean;
  /** Whether the board is showing today; past days get a dated caption. */
  isToday: boolean;
  /** "Today" / "Yesterday" / "Sep 4" — the day the paste will be filed under. */
  dateLabel: string;
  draft: string;
  baseline: string;
  onChangeDraft: (v: string) => void;
  /** The optional note; on an edit it starts as the stored one. */
  note: string;
  baselineNote: string | null;
  onChangeNote: (v: string) => void;
  /** An edit opened from the note starts in it. Otherwise nothing is focused:
   *  the keyboard would cover the note and Save before the player picks one. */
  focusNote?: boolean;
  gameId: string | null;
  /** The day the paste is filed under. */
  periodKey: string;
  today: string;
  /** `extras` is set for a teach v2 account. */
  onSubmit: (extras?: ScorePostExtras) => void;
  onPostToOther: (other: { id: string; title: string }) => void;
  onCancel: () => void;
  /** Edit mode: remove my score for this day. */
  onClear: () => void;
  userName: string | null;
  userAvatarUrl?: string | null;
}

// The my-slot in compose mode: my row on the board before it is posted, or
// while it is changed. Same parts as the posted row, in the same places: who,
// the score, the share text, the note bubble. "new" posts a first result,
// "edit" fixes a botched paste. Edit pre-fills the field and disables Save
// until something actually changes.
export function ScoreComposer({
  mode,
  inLibrary,
  isToday,
  dateLabel,
  draft,
  baseline,
  onChangeDraft,
  note,
  baselineNote,
  onChangeNote,
  focusNote = false,
  gameId,
  periodKey,
  today,
  onSubmit,
  onPostToOther,
  onCancel,
  onClear,
  userName,
  userAvatarUrl,
}: ScoreComposerProps) {
  const isEdit = mode === "edit";
  const trimmed = draft.trim();
  const empty = trimmed.length === 0;
  // An edit can change the text, the note, or both.
  const unchanged = isEdit && trimmed === baseline.trim() && !scoreNoteChanged(note, baselineNote);
  // Teach v2: what the post will record, and the picker when nothing read it.
  // Off (and silent) for an account without the capability.
  const check = useScoreCheck({ gameId, text: draft, periodKey, entry: "paste", today });
  const blocked = check.available && !check.canPost;
  const canSubmit = !empty && !unchanged && !blocked && scoreNoteFits(note);
  const submit = () => onSubmit(check.available ? check.extras() : undefined);
  const submitIfReady = () => {
    if (canSubmit) submit();
  };
  const composing = isEdit || !empty;
  // The warning's two answers replace Post while it is up.
  const wrongGame = check.view.kind === "wrong_game";
  // Only a link so far: ask for the result before anything else.
  const noResult = check.view.kind === "no_result_text";
  return (
    <View style={styles.composer} testID="game-board-paste-slot">
      <View style={styles.entryHeader}>
        <Avatar name={userName} imageUrl={userAvatarUrl} size="md" />
        <View style={styles.entryNameWrap}>
          <Text variant="label" style={styles.entryName} numberOfLines={1}>
            {userName?.trim() || "You"}
          </Text>
          {isEdit ? (
            <Text variant="caption" tone="muted">
              {isToday ? "Edit your result" : `Edit your result for ${dateLabel}`}
            </Text>
          ) : null}
        </View>
        <ScoreReading check={check} testID="game-board-check" />
      </View>
      <ResultField
        value={draft}
        onChangeText={onChangeDraft}
        onSubmit={submitIfReady}
        framed={noResult}
        testID="game-board-paste-input"
      />
      {composing && !noResult ? (
        <NoteField
          value={note}
          onChange={onChangeNote}
          onSubmit={submitIfReady}
          autoFocus={isEdit && focusNote}
          testID="game-board-note-input"
        />
      ) : null}
      <ScoreCheckPanel
        check={check}
        readingShown
        testID="game-board-check"
        postDisabled={!canSubmit}
        onPostToOther={(id, title) => onPostToOther({ id, title })}
      />
      {isEdit || (!empty && !wrongGame) ? (
        <View style={styles.actions}>
          {isEdit ? (
            <Button
              label="Cancel"
              variant="ghost"
              onPress={onCancel}
              testID="game-board-edit-cancel"
            />
          ) : null}
          {wrongGame ? null : (
            <Button
              label={isEdit ? "Save" : inLibrary ? "Post score" : "Post score and add game"}
              onPress={submit}
              disabled={!canSubmit}
              style={styles.submit}
              testID="game-board-paste-submit"
            />
          )}
        </View>
      ) : null}
      {isEdit ? (
        <Pressable
          accessibilityRole="button"
          onPress={onClear}
          style={styles.clear}
          testID="game-board-clear-score"
        >
          <Text variant="label" tone="danger">
            Clear score
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Capped so the note and Post keep a readable width in a wide window.
  composer: {
    gap: tokens.space.md,
    paddingTop: tokens.space.md,
    paddingBottom: tokens.space.xl,
    maxWidth: 480,
  },
  entryHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    // Room for the reading, so nothing moves when it arrives.
    minHeight: 44,
  },
  entryNameWrap: { flex: 1, minWidth: 0, gap: 2 },
  entryName: { fontSize: tokens.font.size.sm, color: tokens.text.primary },
  actions: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  submit: { flex: 1 },
  clear: { alignSelf: "center", minHeight: 44, justifyContent: "center", padding: tokens.space.sm },
});
