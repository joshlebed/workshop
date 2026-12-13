import { topicName } from "@workshop/shared/feedbackDesk";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { Button, Text, useToast } from "../theme";
import { Action, Bar, Failure, Field, Loading, quantity, s, sender } from "./deskParts";
import { useAction, useSelection, useTopics } from "./feedbackQuery";

export function Topics({
  ids,
  back,
  done,
  browse,
}: {
  ids: string[];
  back: () => void;
  done: () => void;
  browse: (name: string) => void;
}) {
  const selection = useSelection(ids);
  const topics = useTopics();
  const action = useAction();
  const { showToast } = useToast();
  const [name, set] = useState("");
  const clean = topicName.safeParse(name).data;
  const reports = selection.data?.reports;
  if (!reports || !topics.data)
    return (
      <Loading
        back={back}
        error={selection.error ?? topics.error}
        reload={() => {
          void topics.refetch();
          void selection.refetch();
        }}
      />
    );
  const change = (topic: string, remove: boolean) => {
    action.mutate(
      { kind: "topic", ids, topic, remove },
      {
        onSuccess: ({ changed }) => {
          showToast({
            message: changed?.length
              ? (remove ? "Removed from " : "Added to ") +
                (topic.length > 18 ? `${topic.slice(0, 17)}…` : topic)
              : "No changes",
            actionLabel: changed?.length ? "Undo" : undefined,
            onAction: () => {
              if (changed?.length)
                void action
                  .mutateAsync({ kind: "topic", ids: changed, topic, remove: !remove })
                  .catch(() =>
                    showToast({ message: "Couldn’t undo. Refresh the list.", tone: "danger" }),
                  );
            },
          });
          done();
        },
      },
    );
  };
  return (
    <View style={s.flex}>
      <Bar back={back}>
        <Text variant="heading">
          {ids.length === 1 ? "Topics" : `Group ${quantity(ids.length, "thread")}`}
        </Text>
      </Bar>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.pad}
      >
        <Text tone="secondary">
          Only admins see topics. Grouping keeps each conversation separate.
        </Text>
        <View style={s.tight}>
          {reports.map((r) => (
            <Text numberOfLines={1} variant="label" key={r.id}>
              {sender(r)} / {r.body}
            </Text>
          ))}
        </View>
        <Field
          label="Find or create a topic"
          placeholder="e.g. score imports"
          value={name}
          set={set}
          limit={48}
        />
        {clean && !topics.data.some((x) => x.topic === clean) && (
          <Button
            label={`Add to “${clean}”`}
            disabled={action.isPending}
            onPress={() => change(clean, false)}
          />
        )}
        <Failure error={action.error} />
        {topics.data
          .filter((x) => x.topic.includes(clean ?? ""))
          .map((t) => {
            const n = reports.filter((r) => r.topics.includes(t.topic)).length;
            const all = n === ids.length;
            return (
              <View style={[s.line, s.apart]} key={t.topic}>
                <View style={s.flex}>
                  <Text numberOfLines={2}>{t.topic}</Text>
                  <Text variant="caption" tone="secondary">
                    {quantity(t.count, "thread")} / {quantity(t.players, "reporter")}
                  </Text>
                </View>
                <Action quiet label="View" onPress={() => browse(t.topic)} />
                <Action
                  label={all ? "Remove" : n ? "Add rest" : "Add"}
                  disabled={action.isPending}
                  onPress={() => change(t.topic, all)}
                />
              </View>
            );
          })}
      </ScrollView>
    </View>
  );
}
