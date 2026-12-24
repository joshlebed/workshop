// Copy for HighScore's three public pages (`/support`, `/privacy`, `/terms`).
//
// Content lives here rather than inline in the screens so it stays testable:
// `legal.test.ts` pins the claims we make about data handling, and any edit
// that softens or drops one fails the suite. Everything below has to stay
// literally true of the shipped app — these pages are linked from App Store
// Connect, so a stale sentence is a compliance problem, not a typo.

export const SUPPORT_EMAIL = "joshlebed@gmail.com";
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("HighScore support")}`;
export const PRIVACY_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("HighScore privacy request")}`;

/** Last time the privacy page's substance changed. Bump on every edit. */
export const PRIVACY_EFFECTIVE_DATE = "December 24, 2026";

/** Last time the terms page's substance changed. Bump on every edit. */
export const TERMS_EFFECTIVE_DATE = "September 15, 2026";

export interface LegalSection {
  heading: string;
  body?: string[];
  bullets?: string[];
}

export const SUPPORT_INTRO = "I run HighScore and answer support emails myself.";

export const SUPPORT_SECTIONS: LegalSection[] = [
  {
    heading: "What we can help with",
    bullets: [
      "Sign-in and account access",
      "Missing or incorrect scores",
      "Friends and invites",
      "Reports and blocks",
      "Bugs, feedback and game suggestions",
    ],
  },
  {
    heading: "What to include",
    body: [
      "Send your display name, the game and the date. A screenshot of your result or the board helps.",
      "For bugs or ideas, use the Feedback button in the app on Games home, a game board, Friends or your Profile page. It includes the screen you were on, your app version and build, and your platform. Read and answer replies in your inbox or under Feedback on your profile.",
    ],
  },
  {
    heading: "Account deletion",
    body: [
      "Delete your account from inside the app: tap your picture on the home screen to open your profile, then Delete account. It takes effect immediately and can't be undone.",
      "HighScore and Workshop.dev share one account, so deleting here also deletes your Workshop.dev lists, items, and activity. The confirmation screen spells this out before you commit.",
    ],
  },
];

export const PRIVACY_INTRO =
  "HighScore collects what it needs to show your daily games and your friends' scores, and nothing else. This is a plain-language description of how the app actually handles data — it is not legal advice.";

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    heading: "What HighScore stores",
    bullets: [
      "Account identifiers — your email address, display name, user ID, and an optional profile picture.",
      "Game scores and submissions — the results you post, the game and day they belong to, the text you pasted to create them, and any note you add to one. Posting a score uploads it to HighScore's server and shows it, with your name and photo, to the friends you've added — that's the whole point of the leaderboard, and the sign-in screen says so before you start.",
      "Your global best choice — whether you opted in to the daily global best and when, which app you chose from, and which of your scores count toward it. It is off unless you turn it on.",
      "Friend relationships and invites — who you're connected to, who asked whom and whether you connected through a link, plus pending requests and the invite links you create.",
      "Replies — we store the text you post, who wrote it, when and which score it belongs to. The player and friends you share with them can see it while you’re friends. You can delete your replies. Clearing a score removes its replies. A report keeps a copy for review.",
      "Reactions, pokes, challenges and share links — the reactions you leave on scores, the pokes and challenges you send friends (who, which game, which day, and whether the notification was delivered), and the short links minted when you share.",
      "Your inbox — a poke or challenge a friend sends you is stored and listed in your inbox for 7 days whether or not you have notifications on, and the time you last opened the inbox is stored so the inbox badge can count what is new.",
      "Challenge links — a challenge link you share shows your display name, profile picture, the game and your score for that day to anyone who has the link. For 7 days after you create it, and for its first 10 people, it lets someone who opens it become your friend at once; you're told each time, and you can remove them. After that it sends you a friend request instead. HighScore records who joined through each link.",
      "Blocks and reports — who you've blocked, and any content reports you send (including a snapshot of what was reported) so a person can review them.",
      "Feedback — we keep your report with your account, the screen you sent it from (and the game and day on a game board), your app version and platform, and which build of the app you were running (its code version and update ID). We also keep replies, any images you attach (stored without their location and other metadata) to a report or reply, and direct messages between you and the developer.",
      "Security and session metadata — sign-in and refresh sessions, timestamps, and basic request details kept in server logs. To diagnose problems, we log the app version, device model and operating system version on iPhone and iPad. The model name and code are shared by all devices of the same model.",
      "Notification settings — only if you allow notifications: your device's push token and time zone, whether and at what hour you want the daily play reminder, and whether you want poke and challenge notifications (you can turn those off in Notifications). Signing out removes that device's token.",
    ],
  },
  {
    heading: "How it's used",
    body: [
      "Only to run the app and keep it secure: showing your games, ranking your friends' scores, delivering invites, reviewing reports, and detecting abuse or breakage. Feedback, including attached images, is read by the developer and may be passed to the AI coding tools used to build HighScore.",
      "Your scores are visible only to you and the friends you've added — there is no public or global leaderboard. There are two exceptions, and both are your choice: a challenge link you share, which shows that game's score for that day to whoever has the link, and the daily global best, described next. Removing or blocking a friend stops them seeing your scores on your board immediately.",
      "The daily global best is one number per game per day: the best score among players who opted in. Everyone signed in to HighScore can see the number, but never your name, photo, note or pasted result, or how many players share it. It appears only once at least 3 players who opted in have a score that counts that day. Friends who can already see your score may recognize it. Scores you posted before opting in don't count, except one you choose to include. You can stop at any time from your profile, and all your scores drop out right away.",
      "Your friends can see your friend list on your profile. Friends of friends can discover your name, photo and games, but cannot see your full friend list or scores unless you become friends. People you've blocked, or who have blocked you, are hidden from the friend lists you see.",
      "There is no other use. Your data isn't mined for profiling or shared to make a product better for someone else.",
    ],
  },
  {
    heading: "Signing in",
    body: [
      "Sign-in is handled by Apple and Google. HighScore never sees or stores a password — it receives an identity token and the email address and name you choose to share, and Apple's Hide My Email works normally.",
    ],
  },
  {
    heading: "What HighScore never does",
    bullets: [
      "No selling or renting your data to anyone.",
      "No third-party advertising or ad networks in the app.",
      "No tracking you across other apps or websites, and no analytics SDKs that do.",
    ],
  },
  {
    heading: "Retention and deletion",
    body: [
      "Your account, scores, and friend connections are kept for as long as your account exists, so your history stays intact between seasons. Sign-in sessions expire on their own — they lapse after long inactivity and always end within a year. Server logs holding request metadata are deleted automatically after one year.",
      "You can delete your account at any time from the app: tap your picture on the home screen to open your profile, then Delete account. Deletion is immediate and permanent — your profile, scores, global best choice, replies, reactions, pokes and challenges, friend connections, invites, blocks, feedback (and the messages about it) and share links (challenge links included) are removed, not deactivated, and it can't be undone. Feedback you already sent may remain in the developer's messages.",
      "Because HighScore and Workshop.dev are one account, deleting also removes your Workshop.dev lists, items, and activity, including shared lists you own. Other people's own lists and scores are untouched.",
      "If you signed in with Apple, HighScore also asks Apple to revoke the sign-in tokens it holds for you. Google sign-in leaves nothing to revoke — HighScore only ever verifies an identity token and never requests ongoing access to your Google account.",
    ],
  },
  {
    heading: "Contact",
    body: [
      `Questions or corrections: email ${SUPPORT_EMAIL} and it will be answered directly. Account deletion doesn't need an email — it's in the app.`,
    ],
  },
];

export const TERMS_INTRO =
  "HighScore is a place to compare daily-game scores with friends. These are the rules for using it — short, plain, and enforced. Signing in means you agree to them.";

export const TERMS_SECTIONS: LegalSection[] = [
  {
    heading: "No tolerance for objectionable content or abusive users",
    body: [
      "Your display name, profile photo and the results you post are seen by other people. There is zero tolerance for hateful, harassing, threatening, sexually explicit or otherwise objectionable content, and zero tolerance for users who abuse others.",
      "HighScore filters names, score posts, notes and replies for slurs and abusive language at the moment they're saved, and rejects ones that don't pass. Anything the filter misses can be reported.",
    ],
  },
  {
    heading: "Reporting and blocking",
    bullets: [
      "Report — every profile, score post and reply from someone else has a Report action. Reports go straight to the person who runs HighScore and are acted on within 24 hours: offending content is removed and the account responsible is ejected.",
      "Block — any profile has a Block action. Blocking removes that person as a friend, hides you from each other's leaderboards immediately, stops any friend request between you, and notifies HighScore. You can unblock from your profile (Blocked users).",
    ],
  },
  {
    heading: "Your account",
    bullets: [
      "You must be at least 13 years old to use HighScore.",
      "You're responsible for what's posted from your account. Keep it to your own results.",
      "HighScore and Workshop.dev share one account; deleting it from either app deletes both. You can delete it at any time from your profile → Delete account.",
      "HighScore may remove content or close an account that breaks these terms, without notice.",
    ],
  },
  {
    heading: "The games",
    body: [
      "The daily games you paste results from belong to their own publishers. HighScore only records the share text you paste and is not affiliated with any of them.",
    ],
  },
  {
    heading: "No warranty",
    body: [
      "HighScore is provided as-is by one person, free of charge. It may go down, lose a score, or change. It isn't liable for any loss arising from your use of it, to the extent the law allows.",
    ],
  },
  {
    heading: "Changes and contact",
    body: [
      `These terms may change; the effective date above moves when they do. Questions: ${SUPPORT_EMAIL}.`,
    ],
  },
];
