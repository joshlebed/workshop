// The sender's landing for an old link (`/g/:token`, `/friends/accept/:token`)
// once `POKES_V2_PUBLIC` is on: picture, name, Add, View profile. Add only
// sends a friend request; the screen says so before the tap, and the caller
// shows "Request sent" after it. No friends step, no games step
// (docs/highscore-pokes-v2.md → "Links already sent").

import { Button } from "../../../theme";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import { oldLinkCopy } from "../../lib/challengeLanding";
import { PersonHead, PinnedPage } from "../challengeLink/parts";

export function RequestLanding({
  person,
  title,
  profileToken,
  onAdd,
  adding,
  onDecline,
  testIDPrefix,
}: {
  person: { userId: string; displayName: string | null };
  title: string;
  /** The link token: it vouches the viewer onto the sender's profile (`?via=`). */
  profileToken: string;
  onAdd: () => void;
  adding: boolean;
  onDecline: () => void;
  testIDPrefix: string;
}) {
  const openProfile = useOpenProfile();
  const name = person.displayName?.trim() || "Someone";
  const viewProfile = () => openProfile(person.userId, profileToken);
  return (
    <PinnedPage
      testID={`${testIDPrefix}-request`}
      footer={
        <>
          <Button
            label={`Add ${name}`}
            onPress={onAdd}
            loading={adding}
            disabled={adding}
            testID={`${testIDPrefix}-button`}
          />
          <Button
            label="View profile"
            variant="secondary"
            onPress={viewProfile}
            disabled={adding}
            testID={`${testIDPrefix}-view-profile`}
          />
          <Button
            label="Not now"
            variant="ghost"
            onPress={onDecline}
            disabled={adding}
            testID={`${testIDPrefix}-decline`}
          />
        </>
      }
    >
      <PersonHead
        person={person}
        title={title}
        line={oldLinkCopy(person.displayName).note}
        onPress={viewProfile}
        testID={`${testIDPrefix}-person`}
      />
    </PinnedPage>
  );
}
