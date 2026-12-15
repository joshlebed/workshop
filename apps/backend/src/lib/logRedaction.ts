// Challenge-link tokens are bearer credentials: anyone holding one can join
// the challenger as a friend (up to the instant-join limit) and is vouched in
// to their profile. Request logs are read by more people and kept longer than
// the database, so a token never goes into one.
//
// `redactTokenUrl` rewrites every place a challenge token rides in a URL:
//
//   /v1/challenge-links/<token>[/card|/join]   the API path (also behind /api)
//   /c/<token>, /og/c/<token>.png              the web landing and its card
//   ?challenge=<token>                         the board a landing opens
//   ?via=<token>                               the profile vouch, which takes
//                                              challenge tokens too
//
// Each token becomes `:token`, so a redacted path reads like its Hono route
// (`/v1/challenge-links/:token/join`) and still groups per endpoint. Anything
// else, including the mint path `/v1/games/:id/challenge-link`, is unchanged.

const API_PATH = /(\/v1\/challenge-links\/)[^/?#\s]+/gi;
const WEB_PATH = /(^|[/\s])((?:og\/)?c\/)[^/?#\s]+?(\.png)?(?=[/?#\s]|$)/gi;
const QUERY_PARAM = /([?&](?:challenge|via)=)[^&#\s]*/gi;

const REDACTED_TOKEN = ":token";

export function redactTokenUrl(value: string): string;
export function redactTokenUrl(value: string | undefined): string | undefined;
export function redactTokenUrl(value: string | undefined): string | undefined {
  if (!value) return value;
  return value
    .replace(API_PATH, `$1${REDACTED_TOKEN}`)
    .replace(WEB_PATH, (_m, lead: string, prefix: string, ext: string | undefined) => {
      return `${lead}${prefix}${REDACTED_TOKEN}${ext ?? ""}`;
    })
    .replace(QUERY_PARAM, `$1${REDACTED_TOKEN}`);
}
