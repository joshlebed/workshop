import { PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
import { MAX_REPORTS, type Report } from "@workshop/shared/feedbackDesk";
import { usePreventRemove } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useReplyDraft } from "../feedback/FeedbackProvider";
import { useAuth } from "../hooks/useAuth";
import { Button, Checkbox, Text, useToast } from "../theme";
import { Action, Bar, Failure, Field, Loading, quantity, s, sender } from "./deskParts";
import { useAction, useInbox } from "./feedbackQuery";
import { chooseDestination } from "./inbox";

// The review uses the exact reports and versions picked by the operator.
// Refetches never alter the audience, even if a new report arrives.
export function RelatedMessagePage({
  task,
  back,
  done,
}: {
  task: string;
  back: () => void;
  done: () => void;
}) {
  const { user } = useAuth();
  const inbox = useInbox("open", "", true, task);
  const [selected, set] = useState<Report[]>([]);
  const [body, edit] = useReplyDraft(`update:${task}`);
  const [review, show] = useState(false);
  const action = useAction();
  // Review shares the editor's in-memory recipient revisions. A native
  // back gesture here should return to editing, just like the arrow.
  const allowExit = usePreventRemove(Platform.OS !== "web" && review, () => {
    if (!action.isPending) show(false);
  });
  const { showToast } = useToast();
  const rows = inbox.data?.pages
    .flatMap((page) => page.items)
    .filter((r) => r.user.id !== user?.id);
  if (!rows) return <Loading back={back} error={inbox.error} reload={() => void inbox.refetch()} />;
  const changed = selected.some(
    (r) => !rows.some((x) => x.id === r.id && x.revision === r.revision),
  );
  const reset = () => {
    set([]);
    show(false);
    action.reset();
    void inbox.refetch();
  };
  const names = quantity(selected.length, "player");
  return (
    <View style={s.flex}>
      <Bar back={action.isPending ? undefined : review ? () => show(false) : back}>
        <Text variant="heading">{review ? "Review private messages" : "Update players"}</Text>
      </Bar>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.pad}
      >
        <Text variant="label">{inbox.data?.pages[0]?.taskLabel || task}</Text>
        <Text tone="secondary">
          {review
            ? "Each player gets a separate inbox message and a push if enabled. Threads stay open."
            : "Choose one open thread per player. Picking another thread from the same player replaces the first."}
        </Text>
        {(review ? selected : rows).map((r) => {
          const checked = selected.some((x) => x.id === r.id);
          const disabled =
            selected.length >= MAX_REPORTS && !selected.some((x) => x.user.id === r.user.id);
          const toggle = () => set((prev) => chooseDestination(prev, r));
          const summary = (
            <View style={s.flex}>
              <Text variant="label">{sender(r)}</Text>
              <Text tone="secondary" numberOfLines={review ? undefined : 3}>
                {r.body}
              </Text>
            </View>
          );
          return (
            <View key={r.id} style={[s.row, s.block]}>
              {review ? (
                summary
              ) : (
                <>
                  <Checkbox
                    accessibilityLabel={`Include ${sender(r)} / ${r.body}`}
                    checked={checked}
                    onChange={toggle}
                    disabled={disabled}
                  />
                  <Pressable style={s.flex} disabled={disabled} onPress={toggle}>
                    {summary}
                  </Pressable>
                </>
              )}
            </View>
          );
        })}
        {!review && inbox.hasNextPage && (
          <Button
            variant="secondary"
            label="Load more"
            loading={inbox.isFetchingNextPage}
            onPress={() => void inbox.fetchNextPage()}
          />
        )}
        <Failure error={inbox.error} reload={() => void inbox.refetch()} />
        {!rows.length && !inbox.hasNextPage && !review ? (
          <Text>No other players with open threads on this task.</Text>
        ) : review ? (
          <View style={s.inset}>
            <Text selectable>{body.trim()}</Text>
          </View>
        ) : (
          <Field
            label="Private update"
            value={body}
            set={edit}
            limit={PLAYER_MESSAGE_MAX_LENGTH}
            multi
            placeholder="Write an update for the selected players"
          />
        )}
        {changed && (
          <Text tone="danger">
            The selected threads changed. Check the latest replies and select recipients again.
          </Text>
        )}
        <Failure error={action.error} />
        {(changed || action.error) && (
          <Action label="Refresh and clear recipients" onPress={reset} />
        )}
        {review ? (
          <Button
            label={`Send to ${names}`}
            loading={action.isPending}
            disabled={changed || !!action.error}
            onPress={() => {
              if (action.isPending || changed) return;
              action.mutate(
                {
                  kind: "taskUpdate",
                  taskId: task,
                  reports: selected.map(({ id, revision }) => ({ id, revision })),
                  body: body.trim(),
                },
                {
                  onSuccess: () => {
                    edit("");
                    showToast({ message: `Sent to ${names}`, tone: "success" });
                    allowExit();
                    done();
                  },
                },
              );
            }}
          />
        ) : (
          rows.length > 0 && (
            <Button
              label={selected.length ? `Review for ${names}` : "Review recipients"}
              disabled={!selected.length || !body.trim() || changed}
              onPress={() => show(true)}
            />
          )
        )}
      </ScrollView>
    </View>
  );
}
