import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DeskThread } from "@workshop/shared/feedbackDesk";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { adminFeedbackQueryKey, replyToFeedback } from "../api/feedback";
import { ProfileName } from "../components/ProfileName";
import { Conversation } from "../feedback/Conversation";
import { useReplyDraft } from "../feedback/FeedbackProvider";
import { replyErrorMessage } from "../feedback/threads";
import { useAuth } from "../hooks/useAuth";
import { feedbackScreenLabel } from "../lib/feedback";
import { Button, PixelIcon, Text, tokens, useToast } from "../theme";
import {
  Action,
  Bar,
  Failure,
  Field,
  Loading,
  platform,
  quantity,
  s,
  sender,
  stateName,
} from "./deskParts";
import { useAction, useThread } from "./feedbackQuery";
import { RelatedMessagePage } from "./RelatedMessagePage";
import { useAdminRoute } from "./useAdminRoute";

type Props = { split: boolean; id: string; back: () => void };
export function ThreadPage(props: Props) {
  const query = useThread(props.id);
  if (!query.data)
    return (
      <Loading
        error={query.error}
        reload={() => void query.refetch()}
        back={props.split ? undefined : props.back}
      />
    );
  return <Thread {...props} data={query.data} refresh={() => void query.refetch()} />;
}
function Thread({
  id,
  split,
  back,
  data,
  refresh,
}: Props & { data: DeskThread; refresh: () => void }) {
  const { item, report: r } = data;
  const { token } = useAuth();
  const { showToast } = useToast();
  const client = useQueryClient();
  const { params, go } = useAdminRoute();
  const move = useAction();
  const [draft, setDraft] = useReplyDraft(`admin:${id}`);
  const send = useMutation({
    mutationFn: () => replyToFeedback(token, id, { body: draft.trim(), revision: r.revision }),
    onSuccess: async ({ delivery }) => {
      setDraft("");
      showToast({
        message: delivery.pushed
          ? "Reply sent and pushed"
          : delivery.devices
            ? "Reply saved to inbox. Push failed."
            : "Reply sent to inbox.",
        tone: "success",
      });
      await client.invalidateQueries({ queryKey: adminFeedbackQueryKey });
    },
  });
  if (params.panel === "related" && r.state === "open" && data.related.length)
    return <RelatedMessagePage data={data} back={back} />;
  if (params.panel === "details") return <Manage data={data} back={back} refresh={refresh} />;
  return (
    <Conversation
      admin
      original={item}
      messages={item.messages ?? []}
      player={item.user}
      canReply
      draft={draft}
      onDraft={setDraft}
      sending={send.isPending}
      sendError={send.error ? replyErrorMessage(send.error) : null}
      onSend={() => send.mutate()}
      header={
        <View>
          <Bar
            back={split ? undefined : back}
            action={
              <Action
                label={item.adminNote ? "View note" : "Details"}
                quiet
                onPress={() => go({ panel: "details" })}
              />
            }
          >
            <ProfileName userId={r.user.id} variant="heading" tone="primary">
              {sender(r)}
            </ProfileName>
            <Text tone="secondary" variant="caption" numberOfLines={1}>
              {[
                item.screen
                  ? (feedbackScreenLabel(item.screen, item.game?.title) ?? item.screen)
                  : item.game?.title,
                platform(r),
                r.appVersion,
                quantity(1 + (item.messages?.length ?? 0), "message"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Bar>
          <View
            style={[
              s.row,
              {
                paddingHorizontal: 16,
                paddingVertical: 6,
                borderBottomWidth: 1,
                borderColor: tokens.border.subtle,
              },
            ]}
          >
            <View
              style={[
                s.row,
                {
                  backgroundColor: tokens.bg.elevated,
                  borderRadius: tokens.radius.sm,
                  paddingVertical: 5,
                  paddingHorizontal: 10,
                },
              ]}
            >
              <View
                style={{
                  height: 7,
                  width: 7,
                  borderRadius: 4,
                  backgroundColor: r.state === "open" ? tokens.status.success : tokens.text.muted,
                }}
              />
              <Text variant="label">{stateName[r.state]}</Text>
            </View>
            <Action
              label={move.isPending ? "Saving…" : r.state === "open" ? "Close" : "Reopen"}
              disabled={move.isPending || send.isPending}
              onPress={() =>
                move.mutate({
                  kind: "move",
                  reports: [{ id, revision: r.revision }],
                  state: r.state === "closed" ? "open" : "closed",
                })
              }
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => go({ panel: "tasks" })}
              style={({ pressed }) => [
                s.row,
                s.flex,
                { minHeight: 44, justifyContent: "flex-end" },
                pressed && s.faded,
              ]}
            >
              <PixelIcon name="link" color={tokens.neon.pinkTint} size={16} />
              <Text variant="label" numberOfLines={1} tone="link" style={{ flexShrink: 1 }}>
                {r.taskLabel || "Link task"}
              </Text>
              {r.taskCount > 1 && (
                <Text variant="caption" tone="secondary">
                  +{r.taskCount - 1}
                </Text>
              )}
              <PixelIcon name="chevron-right" size={16} />
            </Pressable>
          </View>
          {move.error && (
            <Failure
              error={move.error}
              reload={() => {
                move.reset();
                refresh();
              }}
            />
          )}
          {r.state === "open" && data.related.length > 0 && (
            <Action label="Message related players" onPress={() => go({ panel: "related" })} />
          )}
        </View>
      }
      sendErrorAction={
        <Action
          label="Refresh conversation"
          onPress={() => {
            refresh();
            send.reset();
          }}
        />
      }
    />
  );
}

function Manage({
  data,
  back,
  refresh,
}: {
  data: DeskThread;
  back: () => void;
  refresh: () => void;
}) {
  const { report: r, item } = data;
  const [{ revision, state }] = useState(r);
  const [note, setNote] = useState(item.adminNote ?? "");
  const action = useAction();
  const email = item.user.email;
  const place = item.screen
    ? (feedbackScreenLabel(item.screen, item.game?.title) ?? item.screen)
    : item.game?.title;
  return (
    <View style={s.flex}>
      <Bar back={back}>
        <Text variant="heading" numberOfLines={1}>
          {sender(r)}
        </Text>
      </Bar>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.pad}
      >
        <Text tone="secondary">
          {[
            place,
            item.periodKey,
            item.platform === "ios" ? "iOS" : item.platform === "web" ? "Web" : item.platform,
            item.appVersion,
            formatRelative(item.createdAt),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {email && (
          <Action
            label={email}
            onPress={() => openExternalUrl(`mailto:${email}?subject=Your%20HighScore%20feedback`)}
          />
        )}
        <Field
          label="Private note · admins only"
          value={note}
          set={setNote}
          multi
          limit={2000}
          placeholder="What should the team know?"
        />
        <Failure
          error={action.error}
          reload={() => {
            refresh();
            back();
          }}
        />
        <Button
          label="Save private note"
          loading={action.isPending}
          onPress={() =>
            action.mutate(
              {
                kind: "triage",
                id: r.id,
                revision,
                state,
                adminNote: note,
              },
              { onSuccess: back },
            )
          }
        />
      </ScrollView>
    </View>
  );
}
