import { describe, expect, it } from "vitest";
import {
  PRIVACY_EFFECTIVE_DATE,
  PRIVACY_INTRO,
  PRIVACY_MAILTO,
  PRIVACY_SECTIONS,
  SUPPORT_EMAIL,
  SUPPORT_INTRO,
  SUPPORT_MAILTO,
  SUPPORT_SECTIONS,
  TERMS_EFFECTIVE_DATE,
  TERMS_INTRO,
  TERMS_SECTIONS,
} from "./legal";

const flatten = (sections: typeof PRIVACY_SECTIONS) =>
  sections
    .flatMap((section) => [section.heading, ...(section.body ?? []), ...(section.bullets ?? [])])
    .join("\n")
    .toLowerCase();

const supportText = `${SUPPORT_INTRO}\n${flatten(SUPPORT_SECTIONS)}`.toLowerCase();
const privacyText = `${PRIVACY_INTRO}\n${flatten(PRIVACY_SECTIONS)}`.toLowerCase();
const termsText = `${TERMS_INTRO}\n${flatten(TERMS_SECTIONS)}`.toLowerCase();

describe("support page copy", () => {
  it("points at the address feedback already goes to", () => {
    expect(SUPPORT_EMAIL).toBe("joshlebed@gmail.com");
    expect(SUPPORT_MAILTO.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true);
    expect(PRIVACY_MAILTO.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true);
  });

  it("covers the four things support actually handles", () => {
    for (const topic of ["sign-in", "scores", "friends", "feedback"]) {
      expect(supportText).toContain(topic);
    }
  });

  it("describes the in-app Feedback button as it ships", () => {
    // In-app form, not a mail link: where it is and what goes with the text.
    expect(supportText).toContain("feedback button in the app");
    for (const place of ["games home", "game board", "friends", "you page"]) {
      expect(supportText).toContain(place);
    }
    expect(supportText).toContain("the screen you were on, your app version and your platform");
    expect(supportText).not.toContain("pre-fills");
  });

  it("sends account deletion to the in-app control, not to email", () => {
    expect(supportText).toContain("danger zone → delete account");
    expect(supportText).not.toMatch(/deleting your account isn't in the app/i);
  });
});

describe("privacy page copy", () => {
  it("carries an effective date and a contact route", () => {
    expect(PRIVACY_EFFECTIVE_DATE).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
    expect(privacyText).toContain(SUPPORT_EMAIL);
  });

  it("names every category of data HighScore stores", () => {
    for (const category of [
      "email",
      "display name",
      "user id",
      "profile picture",
      "scores",
      "friend",
      "invite",
      "reactions",
      "share links",
      "session",
      "feedback",
    ]) {
      expect(privacyText).toContain(category);
    }
  });

  it("says what is stored with feedback, and that it is deleted with the account", () => {
    // Must match the `feedback` table: the sheet itself does not list these.
    expect(privacyText).toContain(
      "the screen you sent it from (and the game and day on a game board), and your app version and platform",
    );
    expect(privacyText).toContain("blocks, feedback and share links are removed");
    // Images: lib/feedbackImages.ts strips metadata before storing, and the
    // account-deletion route deletes the files.
    expect(privacyText).toContain(
      "any images you attach (stored without their location and other metadata)",
    );
    expect(privacyText).toContain("feedback, including attached images, is read by the developer");
    // Each message is also quoted in the operator's Discord channel, which
    // account deletion does not reach and which coding agents read.
    expect(privacyText).toContain(
      "feedback you already sent may remain in the developer's messages",
    );
    expect(privacyText).toContain("may be passed to the ai coding tools used to build highscore");
  });

  it("describes contact matching truthfully: hashes sent, nothing kept, opt-in to be found", () => {
    expect(privacyText).toContain("let friends find me");
    expect(privacyText).toContain("one-way code");
    expect(privacyText).toContain("names, phone numbers and email addresses stay on your phone");
    expect(privacyText).toContain("sends only those codes");
    expect(privacyText).toContain("keeps none of them");
    expect(privacyText).toContain("only the contacts you pick");
    expect(privacyText).toContain("turning the setting off deletes it");
    expect(privacyText).toContain("finding by phone number isn't available");
    expect(privacyText).not.toMatch(/uploads? your (address book|contacts)/i);
    expect(privacyText).toContain("your findable setting is deleted with it");
  });

  it("states the authentication providers and the limits on use", () => {
    expect(privacyText).toContain("apple");
    expect(privacyText).toContain("google");
    expect(privacyText).toContain("secure");
    expect(privacyText).toContain("no selling");
    expect(privacyText).toContain("advertising");
    expect(privacyText).toContain("tracking you across other apps or websites");
  });

  it("describes retention and the in-app deletion path", () => {
    expect(privacyText).toContain("retention");
    expect(privacyText).toContain("deleted automatically after one year");
    // Deletion shipped: the copy must point at the in-app control, name the
    // shared Workshop.dev impact, and never send anyone to email for it.
    expect(privacyText).toContain("danger zone → delete account");
    expect(privacyText).toContain("workshop.dev");
    expect(privacyText).toContain("permanent");
    expect(privacyText).not.toMatch(/deletion isn't yet available/i);
    expect(privacyText).not.toMatch(/send a request through support/i);
  });

  it("describes provider token handling on deletion honestly", () => {
    // Apple revocation is implemented; Google has nothing to revoke because we
    // never request offline access. Neither claim may drift from the backend.
    expect(privacyText).toContain("revoke");
    expect(privacyText).toContain("never requests ongoing access");
  });

  it("does not pass itself off as legal advice", () => {
    expect(PRIVACY_INTRO.toLowerCase()).toContain("not legal advice");
  });
});

describe("terms page copy (App Store Review Guideline 1.2)", () => {
  it("carries an effective date", () => {
    expect(TERMS_EFFECTIVE_DATE).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
  });

  it("states zero tolerance for objectionable content and abusive users", () => {
    expect(termsText).toContain("no tolerance for objectionable content");
    expect(termsText).toContain("zero tolerance");
    expect(termsText).toContain("abus");
  });

  it("describes the report, block, filter and 24-hour commitments the app ships", () => {
    for (const phrase of ["report", "block", "filter", "within 24 hours", "ejected"]) {
      expect(termsText).toContain(phrase);
    }
  });
});

describe("privacy page — score upload consent (Guideline 5.1.2)", () => {
  it("says scores are uploaded and shown to friends, and never globally", () => {
    expect(privacyText).toContain("uploads it to highscore's server");
    expect(privacyText).toContain("no public or global leaderboard");
    expect(privacyText).toContain("blocks and reports");
  });
});
