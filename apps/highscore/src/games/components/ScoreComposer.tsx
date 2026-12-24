// The board's paste/edit slot: rendering only. Which draft it opens with and
// what a tap submits are decided in `lib/scoreDraft.ts`; GameBoard owns the
// draft state and hands each tap to `useScoreWrite`.
import { Platform, StyleSheet, TextInput, View } from "react-native";
import { Avatar, Button, Text, tokens } from "../../theme";
import { scoreNoteChanged, scoreNoteFits } from "../lib/scoreNotes";
import { type ScorePostExtras, useScoreCheck } from "../lib/useScoreCheck";
import { NoteField } from "./NoteField";
import { ScoreCheckPanel } from "./ScoreCheckPanel";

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
  /** The optional note field; on an edit it starts as the stored note. */
  note: string;
  baselineNote: string | null;
  noteSpoiler?: boolean;
  baselineNoteSpoiler?: boolean;
  onChangeNoteSpoiler: (checked: boolean) => void;
  onChangeNote: (v: string) => void;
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

// The my-slot in compose mode — posting a first result ("new") or fixing a
// botched paste in place ("edit"). Edit pre-fills the field and disables Save
// until the text actually changes. Clearing a posted score lives on the row's
// Edit/Clear pair (DELETE /v1/games/:id/scores/:periodKey), not in here.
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
  noteSpoiler,
  baselineNoteSpoiler,
  onChangeNoteSpoiler,
  onChangeNote,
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
  const unchanged =
    isEdit &&
    trimmed === baseline.trim() &&
    !scoreNoteChanged(note, baselineNote, noteSpoiler, baselineNoteSpoiler);
  // Teach v2: what the post will record, and the picker when nothing read it.
  // Off (and silent) for an account without the capability.
  const check = useScoreCheck({ gameId, text: draft, periodKey, entry: "paste", today });
  const blocked = check.available && !check.canPost;
  const canSubmit = !empty && !unchanged && !blocked && scoreNoteFits(note);
  const submit = () => onSubmit(check.available ? check.extras() : undefined);
  // On web, Enter posts — results arrive via paste, so a newline keystroke is
  // almost never intentional (Shift+Enter still inserts one). RN-Web's
  // TextInput overwrites any custom onKeyDown with its own handler, which only
  // routes Enter to onSubmitEditing when blurOnSubmit is set on a multiline.
  const webProps =
    Platform.OS === "web"
      ? {
          blurOnSubmit: true,
          onSubmitEditing: () => {
            if (canSubmit) submit();
          },
        }
      : {};
  return (
    <View style={styles.composer} testID="game-board-paste-slot">
      <View style={styles.entryHeader}>
        <Avatar name={userName} imageUrl={userAvatarUrl} size="md" />
        <View style={styles.entryNameWrap}>
          <View style={styles.entryNameRow}>
            <Text variant="label" style={styles.entryName}>
              {userName?.trim() || "You"}
            </Text>
          </View>
          {isEdit ? (
            <Text variant="caption" tone="muted">
              {isToday ? "Edit your result" : `Edit your result for ${dateLabel}`}
            </Text>
          ) : null}
        </View>
      </View>
      <TextInput
        testID="game-board-paste-input"
        value={draft}
        onChangeText={onChangeDraft}
        placeholder={"Paste your result here"}
        placeholderTextColor={tokens.text.secondary}
        multiline
        autoFocus={isEdit}
        maxLength={2000}
        style={styles.pasteInput}
        {...webProps}
      />
      <ScoreCheckPanel
        check={check}
        testID="game-board-check"
        onPostToOther={(id, title) => onPostToOther({ id, title })}
      />
      {/* Optional, and quiet until there is something to post. */}
      {isEdit || !empty ? (
        <NoteField
          value={note}
          spoiler={!!noteSpoiler}
          onSpoiler={onChangeNoteSpoiler}
          onChange={onChangeNote}
          onSubmit={() => {
            if (canSubmit) submit();
          }}
          testID="game-board-note-input"
        />
      ) : null}
      <View style={styles.pasteActions}>
        {isEdit ? (
          <Button
            label="Cancel"
            variant="secondary"
            size="md"
            onPress={onCancel}
            testID="game-board-edit-cancel"
          />
        ) : null}
        {isEdit ? (
          <Button
            label="Clear"
            variant="secondary"
            size="md"
            onPress={onClear}
            testID="game-board-clear-score"
          />
        ) : null}
        {isEdit || !empty ? (
          <Button
            label={isEdit ? "Save" : inLibrary ? "Post score" : "Post score and add game"}
            size="md"
            onPress={submit}
            disabled={!canSubmit}
            testID="game-board-paste-submit"
          />
        ) : null}
      </View>
    </View>
  );
}

// iOS Safari zooms the page when a focused input's font-size is under 16px,
// and never zooms back out on blur. Inputs are ≥16px everywhere (DESIGN.md).
const PASTE_INPUT_FONT_SIZE = tokens.font.size.md;

const styles = StyleSheet.create({
  composer: { gap: tokens.space.sm, paddingVertical: tokens.space.md },
  entryHeader: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  entryNameWrap: { flex: 1, minWidth: 0, gap: 2 },
  entryNameRow: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
  entryName: { fontSize: tokens.font.size.sm, color: tokens.text.primary },
  pasteInput: {
    minHeight: 110,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.md,
    color: tokens.text.primary,
    fontSize: PASTE_INPUT_FONT_SIZE,
    backgroundColor: tokens.bg.elevated,
    textAlignVertical: "top",
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    lineHeight: PASTE_INPUT_FONT_SIZE + 6,
  },
  pasteActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: tokens.space.md,
  },
});
