import { useQuery } from "@tanstack/react-query";
import { createFriendInvite } from "@workshop/api-client/friends";
import { Button, useToast } from "../../theme";
import { copyToClipboard } from "../lib/share";
import { useGamesRuntime } from "../runtime";

export function InviteFriends() {
  const { token, user } = useGamesRuntime();
  const { showToast } = useToast();
  // Prepare the stable personal link so copying runs inside the tap, including on Safari.
  const invite = useQuery({
    queryKey: ["friends", "invite", user?.id],
    queryFn: () => createFriendInvite(token),
    enabled: !!token,
    staleTime: Number.POSITIVE_INFINITY,
  });

  return (
    <Button
      label="Copy invite link"
      size="lg"
      loading={invite.isPending || invite.isFetching}
      onPress={() => {
        if (!invite.data) {
          void invite.refetch();
          showToast({ message: "Couldn't load the invite link. Retrying…", tone: "danger" });
          return;
        }
        void copyToClipboard(invite.data.url).then((copied) =>
          showToast({
            message: copied ? "Invite link copied" : "Couldn't copy the link. Try again.",
            icon: copied ? "copy" : undefined,
            tone: copied ? "success" : "danger",
          }),
        );
      }}
      testID="friends-invite-button"
    />
  );
}
