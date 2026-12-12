import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DeskThread, Followup, InboxState } from "@workshop/shared/feedbackDesk";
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
import { Button, Checkbox, Text, useToast } from "../theme";
import {
  Action,
  Bar,
  Choices,
  Failure,
  Field,
  Loading,
  s,
  sender,
  stateName,
  targetName,
} from "./deskParts";
import { type Navigate, useAction, useThread } from "./feedbackQuery";

type Props = { id: string; recipient?: Followup; back: () => void; push: Navigate };
export function ThreadPage(props: Props) {
  const query = useThread(props.id);
  if (!query.data)
    return <Loading error={query.error} reload={() => void query.refetch()} back={props.back} />;
  return <Thread {...props} data={query.data} refresh={() => void query.refetch()} />;
}
function Thread({
  id,
  recipient,
  back,
  push,
  data,
  refresh,
}: Props & { data: DeskThread; refresh: () => void }) {
  const { item, report: r, issues } = data;
  const { token } = useAuth();
  const { showToast } = useToast();
  const client = useQueryClient();
  const [manage, setManage] = useState(false);
  const [close, setClose] = useState(!!recipient);
  const [draft, setDraft] = useReplyDraft(
    recipient ? `release:${recipient.releaseId}:${id}` : `admin:${id}`,
  );
  const [templates, setTemplates] = useState(false);
  const send = useMutation({
    mutationFn: () =>
      replyToFeedback(token, id, draft.trim(), {
        close,
        revision: r.revision,
        releaseId: recipient?.releaseId,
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
  if (manage)
    return <Manage data={data} back={() => setManage(false)} refresh={refresh} push={push} />;
  const stale = recipient && recipient.revision !== r.revision;
  const issue = issues[0];
  const suggestions = recipient
    ? [
        `We’ve released a fix ${recipient.platform === "ios" ? "on iOS" : "on the web"}. Could you try it again and let us know how it goes?`,
      ]
    : [
        "Thanks for flagging this. Which game were you playing, and what happened just before the problem started?",
        "Thanks for the suggestion. I’ve shared it with the team for review.",
      ];
  return (
    <Conversation
      admin
      original={item}
      messages={item.messages ?? []}
      player={item.user}
      canReply
      draft={draft}
      onDraft={setDraft}
      sending={send.isPending || !!stale}
      sendError={send.error ? replyErrorMessage(send.error) : null}
      onSend={() => send.mutate()}
      header={
        <View>
          <Bar back={back} action={<Action label="Manage" onPress={() => setManage(true)} />}>
            <ProfileName userId={r.user.id} variant="heading" tone="primary">
              {sender(r)}
            </ProfileName>
            <Text tone="secondary" variant="caption" numberOfLines={1}>
              {[
                stateName[r.state],
                r.owner,
                r.platform === "ios" ? "iOS" : r.platform === "web" ? "Web" : null,
                r.appVersion,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Bar>
          <View style={{ paddingHorizontal: 16 }}>
            {recipient ? (
              <View style={{ paddingVertical: 8 }}>
                <Text variant="label" tone="spotlight" numberOfLines={2}>
                  {stale
                    ? "Thread changed. Return to the issue to review again."
                    : `Verified on ${targetName[recipient.platform]} · ${recipient.proof}`}
                </Text>
              </View>
            ) : (
              <View style={s.apart}>
                {issue ? (
                  <Action
                    label={issue.title + (issues.length > 1 ? ` +${issues.length - 1}` : "")}
                    onPress={() => push({ kind: "issue", id: issue.id })}
                  />
                ) : (
                  <Action label="+ Link issue" onPress={() => push({ kind: "link", ids: [id] })} />
                )}
                {item.adminNote && (
                  <Action label="Private note" quiet onPress={() => setManage(true)} />
                )}
              </View>
            )}
          </View>
        </View>
      }
      replyOptions={
        <View>
          {send.error && (
            <Action
              label="Refresh conversation"
              onPress={() => {
                refresh();
                send.reset();
              }}
            />
          )}
          {templates &&
            suggestions.map((text) => (
              <View key={text} style={s.inset}>
                <Text>{text}</Text>
                <Action
                  label="Insert draft"
                  onPress={() => {
                    setDraft([draft, text].filter(Boolean).join("\n"));
                    setTemplates(false);
                  }}
                />
              </View>
            ))}
          <View style={s.apart}>
            <Checkbox label="Close after reply" checked={close} onChange={setClose} />
            <Action
              label={templates ? "Hide drafts" : "Quick replies"}
              onPress={() => setTemplates(!templates)}
            />
          </View>
          <Text variant="caption" tone="secondary">
            Sends to this player’s inbox and push if enabled.
          </Text>
        </View>
      }
    />
  );
}

function Manage({
  data,
  back,
  refresh,
  push,
}: {
  data: DeskThread;
  back: () => void;
  refresh: () => void;
  push: Navigate;
}) {
  const { report: r, item, issues } = data;
  const [revision] = useState(r.revision);
  const [state, setState] = useState(r.state);
  const [note, setNote] = useState(item.adminNote ?? "");
  const [claim, setClaim] = useState<boolean>();
  const [days, setDays] = useState<"1" | "3" | "7" | "keep">(
    r.reviewAt && Date.parse(r.reviewAt) > Date.now() ? "keep" : "1",
  );
  const action = useAction();
  const waiting = state === "player" || state === "team";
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
        <View style={s.apart}>
          <Text variant="heading">Conversation</Text>
          <Action
            label={(claim ?? !!r.owner) ? "Unassign" : "Assign to me"}
            onPress={() => setClaim(!(claim ?? !!r.owner))}
          />
        </View>
        <Text variant="label" tone="secondary">
          Owner · {claim === undefined ? (r.owner ?? "Unassigned") : claim ? "Me" : "Unassigned"}
        </Text>
        <Choices<InboxState> options={stateName} value={state} onChange={setState} />
        {waiting && (
          <>
            <Text variant="label">Return to inbox</Text>
            <Choices
              options={{
                "1": "Tomorrow",
                "3": "In 3 days",
                "7": "In a week",
                ...(r.reviewAt && Date.parse(r.reviewAt) > Date.now()
                  ? { keep: new Date(r.reviewAt).toLocaleDateString() }
                  : {}),
              }}
              value={days}
              onChange={setDays}
            />
          </>
        )}
        <Field
          label={
            state === "closed" ? "Private note · reason for closing" : "Private note · admins only"
          }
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
                claim: claim ?? (state === "team" ? true : undefined),
                adminNote: note,
                reviewAt: waiting
                  ? days === "keep"
                    ? r.reviewAt
                    : new Date(Date.now() + Number(days) * 86400000).toISOString()
                  : null,
              },
              { onSuccess: back },
            )
          }
        />
        <View style={s.block}>
          <View style={s.apart}>
            <Text variant="heading">Linked issues</Text>
            <Action label="+ Link issue" onPress={() => push({ kind: "link", ids: [r.id] })} />
          </View>
          {issues.map((i) => (
            <View key={i.id} style={s.tight}>
              <Action label={i.title} onPress={() => push({ kind: "issue", id: i.id })} />
              <Text tone="secondary" variant="label">
                {i.follow ? "Follow up after release" : "No follow-up scheduled"}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
