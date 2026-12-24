import { SUPPORT_INTRO, SUPPORT_MAILTO, SUPPORT_SECTIONS } from "../../lib/legal";
import { LegalScreen } from "./LegalScreen";

export default function Support() {
  return (
    <LegalScreen
      testID="support-screen"
      title="Support"
      intro={SUPPORT_INTRO}
      sections={SUPPORT_SECTIONS}
      contactFirst
      contactLabel="Email support"
      contactUrl={SUPPORT_MAILTO}
    />
  );
}
