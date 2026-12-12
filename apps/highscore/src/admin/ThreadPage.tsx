import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DeskThread, InboxState } from "@workshop/shared/feedbackDesk";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { adminFeedbackQueryKey, replyToFeedback } from "../api/feedback";
import { ProfileName } from "../components/ProfileName";
import { Conversation } from "../feedback/Conversation";
import { useReplyDraft } from "../feedback/FeedbackProvider";
import { replyErrorMessage } from "../feedback/threads";
import { useAuth } from "../hooks/useAuth";
import { feedbackScreenLabel } from "../lib/feedback";
import { Button, Text, useToast } from "../theme";
import {
  Action,
  Bar,
  Choices,
  Failure,
  Field,
  Loading,
  platform,
  quantity,
  s,
  sender,
  stateName,
} from "./deskParts";
import { FixPage } from "./FixPage";
import { type Navigate, useAction, useThread } from "./feedbackQuery";

type Props = { id: string; back: () => void; push: Navigate };
export function ThreadPage(props: Props) {
  const query = useThread(props.id);
  if (!query.data)
    return <Loading error={query.error} reload={() => void query.refetch()} back={props.back} />;
  return <Thread {...props} data={query.data} refresh={() => void query.refetch()} />;
}
function Thread({
  id,
  back,
  push,
  data,
  refresh,
}: Props & { data: DeskThread; refresh: () => void }) {
  const { item, report: r } = data;
  const { token } = useAuth();
  const { showToast } = useToast();
  const client = useQueryClient();
  const [manage, setManage] = useState(false);
  const [fix, setFix] = useState<DeskThread | null>(null);
  const [draft, setDraft] = useReplyDraft(`admin:${id}`);
  const send = useMutation({
    mutationFn: () =>
      replyToFeedback(token, id, draft.trim(), {
        revision: r.revision,
      }),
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
      back();
    },
  });
  if (fix) return <FixPage data={fix} back={() => setFix(null)} done={back} />;
  if (manage) return <Manage data={data} back={() => setManage(false)} refresh={refresh} />;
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
            back={back}
            action={
              <Action
                label={item.adminNote ? "Details & note" : "Details"}
                quiet
                onPress={() => setManage(true)}
              />
            }
          >
            <ProfileName userId={r.user.id} variant="heading" tone="primary">
              {sender(r)}
            </ProfileName>
            <Text tone="secondary" variant="caption" numberOfLines={1}>
              {[r.fixed ? "Fixed" : stateName[r.state], platform(r), r.appVersion]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Bar>
          <View style={[s.apart, { paddingHorizontal: 16 }]}>
            <Action
              label={r.taskCount ? `${quantity(r.taskCount, "linked task")}` : "Link task"}
              onPress={() => push({ kind: "link", ids: [id] })}
            />
            {r.state !== "closed" && <Action label="Mark fixed" onPress={() => setFix(data)} />}
          </View>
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
  const [revision] = useState(r.revision);
  const [state, setState] = useState(r.state);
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
        <Text variant="label">Conversation status</Text>
        <Choices<InboxState> options={stateName} value={state} onChange={setState} />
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
          label="Save changes"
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
