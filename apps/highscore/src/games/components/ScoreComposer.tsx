// The board's paste/edit slot: rendering only. Which draft it opens with and
// what a tap submits are decided in `lib/scoreDraft.ts`; `useBoardComposer`
// owns the draft state and hands each tap to `useScoreWrite`.
import { Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, Text, tokens } from "../../theme";
import { scoreNoteChanged, scoreNoteFits } from "../lib/scoreNotes";
import { type ScorePostExtras, useScoreCheck } from "../lib/useScoreCheck";
import { ResultField } from "./ResultField";
import { ScoreActions } from "./ScoreActions";
import { ScoreCheckPanel } from "./ScoreCheckPanel";
import { useDraftInvites } from "./ScoreInvites";
import { ScoreReading } from "./ScoreReading";

interface ScoreComposerProps {
  mode: "new" | "edit";
  shared?: boolean;
  inviteOnScore?: React.ReactNode;
  inLibrary: boolean;
  /** Whether the board is showing today; past days get a dated caption. */
  isToday: boolean;
  /** "Today" / "Yesterday" / "Sep 4" — the day the paste will be filed under. */
  dateLabel: string;
  draft: string;
  baseline: string;
  onSpaceBelowCaret: (height: number) => void;
  onChangeDraft: (v: string) => void;
  /** The optional note; on an edit it starts as the stored one. */
  note: string;
  baselineNote: string | null;
  noteSpoiler?: boolean;
  baselineNoteSpoiler?: boolean;
  onChangeNoteSpoiler: (checked: boolean) => void;
  onChangeNote: (v: string) => void;
  /** An edit opened from the note starts in it. Otherwise nothing is focused:
   *  the keyboard would cover the note and Save before the player picks one. */
  focusNote?: boolean;
  gameId: string | null;
  title: string;
  /** The day the paste is filed under. */
  periodKey: string;
  today: string;
  /** `extras` is set for a teach v2 account. */
  onSubmit: (extras?: ScorePostExtras, inviteeIds?: string[]) => void;
  onPostToOther: (other: { id: string; title: string }) => void;
  onCancel: () => void;
  /** Edit mode: remove my score for this day. */
  onClear: () => void;
  userName: string | null;
  userAvatarUrl?: string | null;
}

// The my-slot in compose mode: my row on the board before it is posted, or
// while it is changed. Same parts as the posted row, in the same places: who,
// the score, the share text, the note. "new" posts a first result,
// "edit" fixes a botched paste. Edit pre-fills the field and disables Save
// until something actually changes.
export function ScoreComposer({
  mode,
  shared,
  inviteOnScore,
  inLibrary,
  isToday,
  dateLabel,
  draft,
  baseline,
  onChangeDraft,
  onSpaceBelowCaret,
  note,
  baselineNote,
  noteSpoiler,
  baselineNoteSpoiler,
  onChangeNoteSpoiler,
  onChangeNote,
  focusNote = false,
  gameId,
  title,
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
  const unchanged =
    isEdit &&
    trimmed === baseline.trim() &&
    !scoreNoteChanged(note, baselineNote, noteSpoiler, baselineNoteSpoiler);
  // Teach v2: what the post will record, and the picker when nothing read it.
  // Off (and silent) for an account without the capability.
  const check = useScoreCheck({ gameId, text: draft, periodKey, entry: "paste", today });
  const blocked = check.available && !check.canPost;
  const canSubmit = !empty && !unchanged && !blocked && scoreNoteFits(note);

  const submitIfReady = () => {
    if (canSubmit) onSubmit(check.available ? check.extras() : undefined, invites.inviteeIds);
  };
  const composing = isEdit || !empty;
  // The warning's two answers replace Post while it is up.
  const wrongGame = check.view.kind === "wrong_game";
  // Only a link so far: ask for the result before anything else.
  const noResult = check.view.kind === "no_result_text";
  const invites = useDraftInvites(
    isToday && !isEdit && !empty && !wrongGame && !noResult ? { gameId, title, periodKey } : null,
  );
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
              {shared
                ? "Changes apply to all players"
                : isToday
                  ? "Edit your result"
                  : `Edit your result for ${dateLabel}`}
            </Text>
          ) : null}
        </View>
        <ScoreReading check={check} testID="game-board-check" />
      </View>
      <ResultField
        onSpaceBelowCaret={onSpaceBelowCaret}
        value={draft}
        onChangeText={onChangeDraft}
        onSubmit={submitIfReady}
        testID="game-board-paste-input"
      />
      <ScoreCheckPanel
        check={check}
        readingShown
        testID="game-board-check"
        postDisabled={!canSubmit}
        onPostToOther={(id, title) => onPostToOther({ id, title })}
      />
      {composing ? (
        <ScoreActions
          invites={invites}
          note={
            noResult
              ? null
              : {
                  value: note,
                  onChange: onChangeNote,
                  spoiler: !!noteSpoiler,
                  onSpoiler: onChangeNoteSpoiler,
                  autoFocus: isEdit && focusNote,
                  testID: "game-board-note-input",
                }
          }
          wrongGame={wrongGame}
          editing={isEdit}
          addsGame={!inLibrary}
          onSubmit={submitIfReady}
          disabled={!canSubmit}
          testID="game-board-paste-submit"
        />
      ) : null}
      {unchanged && inviteOnScore}
      {isEdit ? (
        <View style={styles.actions}>
          <Button
            label="Cancel"
            variant="ghost"
            onPress={onCancel}
            testID="game-board-edit-cancel"
          />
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
        </View>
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
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  clear: { alignSelf: "center", minHeight: 44, justifyContent: "center", padding: tokens.space.sm },
});
