import { PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
import type { DeskThread } from "@workshop/shared/feedbackDesk";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Button, Checkbox, Text, useToast } from "../theme";
import { Action, Bar, Failure, Field, platform, quantity, s, sender } from "./deskParts";
import { useAction } from "./feedbackQuery";

// Use the snapshot the admin opened. Never silently add a new recipient, or
// advance the revision on a thread whose new messages haven't been reviewed.
export function CloseThreadsPage({
  data,
  back,
  done,
}: {
  data: DeskThread;
  back: () => void;
  done: () => void;
}) {
  const { report, related, moreRelated } = data;
  const [ids, setIds] = useState<string[]>([]);
  const [body, setBody] = useState("");
  const action = useAction();
  const { showToast } = useToast();
  const selected = [report, ...related.filter((r) => ids.includes(r.id))];
  const count = new Set(selected.map((r) => r.user.id)).size;
  const all = related.length === ids.length;
  const sending = !!body.trim();
  return (
    <View style={s.flex}>
      <Bar back={back}>
        <Text variant="heading">Close threads</Text>
      </Bar>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.pad}
      >
        <View style={s.tight}>
          <Text variant="label">
            {[sender(report), platform(report)].filter(Boolean).join(" · ")}
          </Text>
          <Text numberOfLines={3} tone="secondary">
            {report.body}
          </Text>
        </View>
        {related.length > 0 && (
          <View style={s.block}>
            <View style={s.apart}>
              <Text variant="label">On the same task</Text>
              <Action
                label={all ? "Clear selection" : "Select all"}
                onPress={() => setIds(all ? [] : related.map((r) => r.id))}
              />
            </View>
            {related.map((r) => {
              const checked = ids.includes(r.id);
              const toggle = () =>
                setIds(checked ? ids.filter((id) => id !== r.id) : [...ids, r.id]);
              return (
                <View key={r.id} style={s.row}>
                  <Checkbox
                    accessibilityLabel={`Include ${sender(r)}`}
                    checked={checked}
                    onChange={toggle}
                  />
                  <Pressable accessibilityRole="button" onPress={toggle} style={[s.flex, s.tight]}>
                    <Text variant="label">
                      {[sender(r), platform(r)].filter(Boolean).join(" · ")}
                    </Text>
                    <Text tone="secondary" numberOfLines={2}>
                      {r.body}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
            {moreRelated && (
              <Text variant="caption" tone="secondary">
                More reports share this task. Review the rest in your inbox after this batch.
              </Text>
            )}
          </View>
        )}
        <View style={s.block}>
          <Field
            label="Message to players (optional)"
            value={body}
            set={setBody}
            multi
            limit={PLAYER_MESSAGE_MAX_LENGTH}
            placeholder="Write an update for everyone selected"
          />
          <Text tone="secondary" variant="caption">
            {sending
              ? `Each player gets one private message. ${quantity(selected.length, "thread")} will move to Closed.`
              : `${quantity(selected.length, "thread")} will move to Closed. No messages will be sent.`}
          </Text>
        </View>
        <Failure error={action.error} />
        <Button
          label={
            sending
              ? `Close & notify ${quantity(count, "player")}`
              : `Close ${quantity(selected.length, "thread")}`
          }
          loading={action.isPending}
          onPress={() =>
            action.mutate(
              {
                kind: "closeRelated",
                body,
                reports: selected.map(({ id, revision }) => ({ id, revision })),
              },
              {
                onSuccess: ({ notified }) => {
                  showToast({
                    message: notified
                      ? `Closed · ${quantity(notified, "player")} notified`
                      : "Threads closed",
                    tone: "success",
                  });
                  done();
                },
              },
            )
          }
        />
      </ScrollView>
    </View>
  );
}
