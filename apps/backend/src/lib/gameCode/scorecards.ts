// A share's score and recap often depend on the same match. Compile that match
// into both standalone QuickJS scripts so they cannot disagree on the variant.
// A missing match is unreadable. Only an explicit result(null, ...) is a loss.
type Example = { raw: string; expected: number | null; expectedSummary: string | null };

function example(raw: string, expected: number | null, expectedSummary: string | null): Example {
  return { raw, expected, expectedSummary };
}

function card(
  ref: string,
  title: string,
  body: string,
  examples: Example[],
  rejects: string[],
  scoreUnit?: "seconds",
) {
  const read = String.raw`function read(raw) {
  const s = raw.trim().replace(/\r\n?/g, "\n");
  const get = re => s.match(re)?.[1];
  const lines = re => s.split("\n").map(line => line.trim()).filter(line => re.test(line)).join("\n");
  const result = (value, ...parts) => ({
    value, summary: parts.filter(Boolean).join("\n") || null
  });
  ${body.trim()}
}
`;
  return {
    ref,
    title,
    examples,
    rejects,
    scoreUnit,
    parse:
      read +
      `function parse(raw) {
  const reading = read(raw);
  if (reading?.value === undefined) throw new Error("unrecognized result");
  return reading.value;
}\n`,
    format: `${read}function format(raw) { return read(raw)?.summary ?? null; }\n`,
  };
}

function clock(title: string, sample: Example) {
  return card(
    `lnkd.in/${title.toLowerCase().replaceAll(" ", "")}`,
    title,
    String.raw`
  const time = get(/^${title} #\d+(?: *\| *|\n)(\d+:[0-5]\d)\b/i);
  if (!time) return;
  const [minutes, seconds] = time.split(":").map(Number);
  const flags = Array.from(s.matchAll(/\b(?:flawless|(?:no|\d+) (?:hints?|mistakes?|redraws?|backtracks?))\b/gi), m => m[0]);
  const moves = lines(/^(?:Fill order: [1-5️⃣ ⬆⬇🪜️]+|First 👑s: [ 🟩🟨🟥🟦🟪🟫⬜🟧⬛]+|(?:🟨|[1-5]️⃣){6})$/u);
  const extras = flags.join(", ");
  return result(minutes*60 + seconds, extras || (!moves && time), moves);`,
    [sample, example(`${title} #15 | 1:07`, 67, "1:07")],
    [`${title} #1 | 1:60`, "Something else #20 | 0:33", "0:31"],
    "seconds",
  );
}

export const SCORECARDS = [
  card(
    "satle",
    "Satle",
    // Satle writes `6/6` whether the sixth guess landed or not: the grid
    // decides. Six 🟥 is a loss, shown as X/6. A final 🟩 is a win, and a bare
    // `6/6` header stays a 6. The registry's `satle` entry reads shares the
    // same way (builtin.parity.test.ts).
    String.raw`
  const n = get(/Satle\s*#\d+\s+(\d+|X)\/6/i);
  const lost = /Satle\s*#\d+\s+6\/6[^🟥🟧🟨🟩⬜⬛]*(?:🟥\uFE0F?\s*){6}(?!\s*[🟥🟧🟨🟩⬜⬛])/iu.test(s);
  const value = n && (lost || /x/i.test(n) ? null : Number(n));
  if (lost) return result(value, "🟥🟥🟥🟥🟥🟥 X/6");
  const rows = s.split("\n").map(l => l.replace(/\bhttps?:\/\/\S+/gi, "").trim()).filter(Boolean);
  const fraction = rows.find(l => /satle/i.test(l))?.match(/(?:\d+|X)\/\d+/i)?.[0];
  const grid = rows.find(l => !/[A-Za-z0-9]/.test(l.replace(/=\s*\d+.*$/, "")));
  return result(value, grid && fraction && grid + " " + fraction);`,
    [
      example("🛰Satle #522 6/6\n🟥🟥🟥🟥🟥🟥\nhttps://satle.ca", null, "🟥🟥🟥🟥🟥🟥 X/6"),
      example("🛰Satle #522 6/6\n🟥🟥🟥🟥🟥🟩\nhttps://satle.ca", 6, "🟥🟥🟥🟥🟥🟩 6/6"),
      example("🛰Satle #522 X/6\n🟥🟥🟥🟥🟥🟥\nhttps://satle.ca", null, "🟥🟥🟥🟥🟥🟥 X/6"),
      example("🛰Satle #369 4/6\n🟥🟥🟥🟩⬜⬜\nhttps://satle.ca", 4, "🟥🟥🟥🟩⬜⬜ 4/6"),
      // No grid: nothing says it was a loss.
      example("🛰Satle #522 6/6\nhttps://satle.ca", 6, null),
      example("🛰Satle #522 X/6", null, null),
      example("Satle #522 6/6 so close\r\n\r\n🟥 🟥 🟥 🟥 🟥 🟥\r\n", null, "🟥🟥🟥🟥🟥🟥 X/6"),
    ],
    ["🟥🟥🟥🟥🟥🟥 6/6", "🟥🟥🟥🟥🟥🟥", "Satle #522", "https://satle.ca", ":/"],
  ),
  clock(
    "Crossclimb",
    example(
      "Crossclimb #950 | 0:40 with no mistakes\nFill order: 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ ⬆️ ⬇️ 🪜",
      40,
      "no mistakes\nFill order: 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ ⬆️ ⬇️ 🪜",
    ),
  ),
  clock("Mini Sudoku", example("Mini Sudoku #483 | 0:52 with no hints ✏️", 52, "no hints")),
  clock(
    "Patches",
    example("Patches #270 | 0:15 🧶\nWith no hints & 1 redraw", 15, "no hints, 1 redraw"),
  ),
  clock(
    "Queens",
    example(
      "Queens #951 | 0:20 with no mistakes & no hints\nFirst 👑s: 🟥 🟪 🟧",
      20,
      "no mistakes, no hints\nFirst 👑s: 🟥 🟪 🟧",
    ),
  ),
  clock("Sumbreak", example("Sumbreak #19 | 0:13 🔢\nWith no backtracks", 13, "no backtracks")),
  clock("Tango", example("Tango #793 | 0:33 🌓", 33, "0:33")),
  clock(
    "Wend",
    example("Wend #179 | 0:15 🌀\nWith no hints & 1 backtrack", 15, "no hints, 1 backtrack"),
  ),
  clock("Zip", example("Zip #612\n1:09 🏁\nWith 2 backtracks 🛑", 69, "2 backtracks")),
  card(
    "lnkd.in/pinpoint",
    "Pinpoint",
    String.raw`
  if (!/^Pinpoint #\d+\b/i.test(s)) return;
  const n = get(/^Pinpoint #\d+ *\| *([1-5]) (?:guess(?:es)?\b|📌)/iu);
  const trail = Array.from(s.matchAll(/^([1-5])️⃣ *\| *(100|\d{1,2})% match/gmu));
  if (!n && (trail.length !== 5 || trail.some((m,i) => Number(m[1]) !== i+1 || m[2] === "100"))) return;
  return result(n ? Number(n) : null, n ? n+(n==="1"?" guess":" guesses") : "Unsolved", trail.map(m=>m[2]+"%").join(" → "));`,
    [
      example("Pinpoint #954 | 1 guess with no mistakes\n1️⃣  | 100% match 📌", 1, "1 guess\n100%"),
      example("Pinpoint #946 | 3 📌", 3, "3 guesses"),
      example(
        "Pinpoint #936\n1️⃣  | 77% match\n2️⃣  | 38% match\n3️⃣  | 36% match\n4️⃣  | 4% match\n5️⃣  | 1% match",
        null,
        "Unsolved\n77% → 38% → 36% → 4% → 1%",
      ),
    ],
    ["Pinpoint #936\n1️⃣ | 77% match", "None"],
  ),
  card(
    "howsurequiz.com",
    "How Sure?",
    String.raw`
  if (!/^How Sure\? #\d+\n/i.test(s)) return;
  const marks = get(/^([✅❌🐔💎💀]{5})$/mu);
  if (marks) return result((marks.match(/[✅💎]/gu) || []).length, marks, get(/🪙 *([\d.,KM]+ → [\d.,KM]+)/u));`,
    [
      example("How Sure? #64\n💎✅💎❌❌\n🪙 100 → 400 · 🔥 1", 3, "💎✅💎❌❌\n100 → 400"),
      example("How Sure? #65\n❌❌❌❌❌", 0, "❌❌❌❌❌"),
      example("How Sure? #63\n💀✅💎🐔❌", 2, "💀✅💎🐔❌"),
    ],
    ["How Sure? #64\n✅", "🪙 100 → 400"],
  ),
  card(
    "spotle.movie",
    "Spotle Movies",
    String.raw`
  if (/^Lost$/i.test(s)) return result(null,"Lost");
  const grid = get(/^Spotle Movies #\d+\s+((?:⬜|ℹ️?){0,12}🟩?)(?=\s|$)/iu);
  if (!grid) return;
  const guesses = (grid.match(/[⬜🟩]/gu) || []).length;
  if (guesses > 10 || (!grid.endsWith("🟩") && guesses !== 10)) return;
  return result(grid.endsWith("🟩") ? guesses : null, grid);`,
    [
      example("Spotle Movies #253\n⬜⬜⬜⬜⬜ℹ️🟩", 6, "⬜⬜⬜⬜⬜ℹ️🟩"),
      example("Lost", null, "Lost"),
      example("Spotle Movies #1\n⬜⬜⬜⬜⬜⬜⬜⬜⬜⬜", null, "⬜⬜⬜⬜⬜⬜⬜⬜⬜⬜"),
    ],
    ["Spotle #42\n⬜🟩", "Spotle Movies #10\n⬜⬜"],
  ),
  card(
    "dartle.net",
    "Dartle",
    String.raw`
  if (/^\d{1,3}$/.test(s) && +s <= 100) return result(+s,s);
  if (!/^Dartle #\d+\s/.test(s)) return;
  const grid = lines(/^[⚪🟥🟨🟩💥❌🎯]{3}$/u);
  const bust = get(/bust on dart ([1-3])(?:, redemption missed)? *$/im);
  if (bust) return result(0,"Bust on dart "+bust,grid);
  const stood = get(/^Dartle #\d+\s+(\d{1,3}), stood with [12] left\b/i);
  if (stood && +stood <= 100) return result(+stood,"Stood",grid);
  const hit = s.match(/^Dartle #\d+\s+(?:🎯 )?(\d{1,3}) in ([1-3] darts?)\b/iu);
  if (hit && +hit[1] <= 100) return result(+hit[1],hit[2],grid);`,
    [
      example(
        "Dartle #55 💥 bust on dart 2, redemption missed\n🟥💥❌",
        0,
        "Bust on dart 2\n🟥💥❌",
      ),
      example("Dartle #52 85 in 3 darts\n🟥🟨🟨", 85, "3 darts\n🟥🟨🟨"),
      example("Dartle #72 💥 bust on dart 2\n🟨💥⚪", 0, "Bust on dart 2\n🟨💥⚪"),
      example("42", 42, "42"),
      example("Dartle #73 🎯 100 in 3 darts (redeemed!)", 100, "3 darts"),
      example("Dartle #74 87, stood with 1 left", 87, "Stood"),
    ],
    ["Dartle #72", "101"],
  ),
  card(
    "cliffle.net",
    "Cliffle",
    String.raw`
  const m = get(/^Cliffle #\d+ *· *([+−-]?\d+) *m\b/i);
  if (m) return result(Number(m.replace("−","-")), lines(/^(?:\d{1,2}°?|✗)(?: · (?:\d{1,2}°?|✗)){6}$/u));`,
    [
      example(
        "Cliffle #22 · -7 m · 🔥 13\n4 · ✗ · ✗ · 1 · ✗ · ✗ · ✗",
        -7,
        "4 · ✗ · ✗ · 1 · ✗ · ✗ · ✗",
      ),
      example(
        "Cliffle #35 · 30 m · 🔥 11\n✗ · 10 · 3 · 6° · 5 · ✗ · 10",
        30,
        "✗ · 10 · 3 · 6° · 5 · ✗ · 10",
      ),
    ],
    ["Cliffle #12 · 🔥 1", "-7 m"],
  ),
  card(
    "geodle.me/daily",
    "Daily Geodle",
    String.raw`
  const n = get(/^geodle\.me \d+ ([1-7])\/7\s/i);
  const grid = lines(/^[🟩🟥🔼🔽]{6}$/u);
  if (!n || !grid || grid.split("\n").length !== +n) return;
  if (grid.endsWith("🟩".repeat(6))) return result(+n,grid);
  if (n === "7") return result(null,"Unsolved",grid);`,
    [
      example("geodle.me 1674 2/7\n🟥🔽🟥🟩🟩🔽\n🟩🟩🟩🟩🟩🟩", 2, "🟥🔽🟥🟩🟩🔽\n🟩🟩🟩🟩🟩🟩"),
      example(
        `geodle.me 42 7/7\n${"🟥🔽🟥🟩🟩🔽\n".repeat(7)}`,
        null,
        `Unsolved\n${"🟥🔽🟥🟩🟩🔽\n".repeat(7).trim()}`,
      ),
      example(
        `geodle.me 42 7/7\n${"🟥🔽🟥🟩🟩🔽\n".repeat(6)}🟩🟩🟩🟩🟩🟩`,
        7,
        `${"🟥🔽🟥🟩🟩🔽\n".repeat(6)}🟩🟩🟩🟩🟩🟩`,
      ),
    ],
    ["geodle.me 42 7/7", "geodle.me 42 2/7\n🟩🟩🟩🟩🟩🟩"],
  ),
  card(
    "crowdict.com",
    "Crowdict",
    // Crowdict (formerly Noillirk) scored the old Daily as an altitude; since
    // #59 (Dec 12 2026) the Crowd Daily scores points out of 2,500 and the
    // altitude rides along. Points are the score; old altitude-only shares keep
    // reading as metres so stored history does not move. Rare mode and friend
    // quizzes share other headers and stay unread.
    String.raw`
  const grid = lines(/^[🟡⚪🔵🟣🟠⚫🔴🟢]{10}$/u);
  const pts = s.match(/^Crowdict #\d+ *[·•] *(\d{1,3}(?:,\d{3})*) *\/ *2,?500 *(?:[·•] *(\d+(?:,\d{3})*(?:\.\d+)? *k?m))? *$/im);
  if (pts) {
    const points = Number(pts[1].replace(/,/g,""));
    if (points > 2500) return;
    const title = get(/^(Mind Reader|Hit or Miss|Crowd Whisperer|Close Call|Own Lane|Free Thinker)$/im);
    return result(points,grid,[title,pts[2]].filter(Boolean).join(" · "));
  }
  // The share sheet's chatty style: "I got 2,175 points. Think we’ll match on 5 of 10 answers?"
  const chat = get(/^I got (\d{1,3}(?:,\d{3})*) points\. Think we.ll match on (?:\d|10) of 10 answers\?$/i);
  if (chat) return +chat.replace(/,/g,"") <= 2500 ? result(+chat.replace(/,/g,"")) : undefined;
  const d = get(/^Crowdict #\d+ *[·•] *(\d+(?:,\d{3})*(?:\.\d+)? *k?m) *$/im) ||
    get(/^Beat my (\d+(?:\.\d+)? km) on Crowdict:/i);
  if (!d) return;
  const metres = Number(d.replace(/,/g,"").replace(/ *k?m$/i,"")) * (/km$/i.test(d)?1000:1);
  return result(Math.round(metres),grid,d);`,
    [
      example(
        'Crowdict #59 · 2,050/2,500 · 10.8 km\nCruising Altitude\n🟠🟡🟡🟠🟡🟠🟡🟡🟡🔵\nMind Reader\nQ10: "Name a playable character in a video game" — what would most people say?',
        2050,
        "🟠🟡🟡🟠🟡🟠🟡🟡🟡🔵\nMind Reader · 10.8 km",
      ),
      example(
        "Crowdict #61 · 1,630/2,500 · 7,850m\nInside the Storm\n🟡🟡🟠🟡🟠⚪🟡🟡⚫🟠\nMind Reader",
        1630,
        "🟡🟡🟠🟡🟠⚪🟡🟡⚫🟠\nMind Reader · 7,850m",
      ),
      example("Crowdict #63 · 0/2,500", 0, null),
      example("I got 2,175 points. Think we’ll match on 5 of 10 answers?", 2175, null),
      example("Beat my 11.2 km on Crowdict: https://crowdict.com/c/ABC123", 11200, "11.2 km"),
      example(
        "Crowdict #55 · 9,875m\nCruising Altitude\n🟡🟡⚪🟡🟡🔵🟡🟣🟡🟡",
        9875,
        "🟡🟡⚪🟡🟡🔵🟡🟣🟡🟡\n9,875m",
      ),
      example(
        'Q5: "Name a film" — what would most people say?\nCrowdict #56 · 9,080m\nEverest Height\n🟡🟡🟡🟡🟡🟡⚪⚫🟠🟡\nMind Reader',
        9080,
        "🟡🟡🟡🟡🟡🟡⚪⚫🟠🟡\n9,080m",
      ),
      example("Crowdict #54 · 10.3 km", 10300, "10.3 km"),
    ],
    [
      "Crowdict #54",
      "Beat my 10 km on ORBIT:",
      "I got 2,600 points. Think we’ll match on 5 of 10 answers?",
      "Crowdict Unlimited · Krillion-style · 0 pts · 0m\nThe Pond Path\n⚫⚫⚫⚫⚫⚫⚫⚫⚫⚫",
      "Crowdict #60 · 2,600/2,500",
    ],
  ),
  card(
    "dailysortie.com",
    "Sortie!",
    String.raw`
  const n = get(/^(?:DailySortie\.com\s+Sortie! [^\n]+\s+Score )?(\d+(?:\.\d)?)$/i);
  if (n) return result(+n,n+" mi");`,
    [
      example("400", 400, "400 mi"),
      example("DailySortie.com\nSortie! Dec 12\nScore 305.5", 305.5, "305.5 mi"),
    ],
    ["Idk", "DailySortie.com\nSportie! Dec 12\nScore 105"],
  ),
  card(
    "anythinggrid.com",
    "Anything Grid",
    String.raw`
  if (/^\d+$/.test(s)) return result(+s,s+" points");`,
    [example("229", 229, "229 points")],
    ["Grid #123", "229/900"],
  ),
  card(
    "qbdimes.io",
    "Dimes",
    String.raw`
  const rating = s.match(/^(\d+(?:\.\d+)?) passer rating, (\d+ dimes?)\b/im);
  if (rating && +rating[1] <= 158.3) return result(+rating[1],lines(/^[⚪🟢🪙🔴🟡]{5}$/u),rating[0]);`,
    [
      example(
        "Dimes No. 3\n⚪⚪🟢🟢⚪\n68.4 passer rating, 0 dimes. Backup QB.",
        68.4,
        "⚪⚪🟢🟢⚪\n68.4 passer rating, 0 dimes",
      ),
      example("110.5 passer rating, 1 dime.", 110.5, "110.5 passer rating, 1 dime"),
    ],
    ["Dimes No. 3", "999 passer rating, 2 dimes"],
  ),
  card(
    "goatle.io",
    "Goatle",
    String.raw`
  const n = get(/^Goatle [^\n]*?\b(\d+)\/300\b/i);
  if (n && +n <= 300) return result(+n, lines(/^Round [1-3]: [🟩⬛]{5} 💡\d$/u).replace(/^Round \d: /gm,""));`,
    [
      example(
        "Goatle 30 Nov · 280/300\nRound 1: 🟩🟩🟩🟩🟩 💡2\nRound 2: 🟩🟩🟩🟩🟩 💡0\nRound 3: 🟩🟩🟩🟩⬛ 💡3",
        280,
        "🟩🟩🟩🟩🟩 💡2\n🟩🟩🟩🟩🟩 💡0\n🟩🟩🟩🟩⬛ 💡3",
      ),
    ],
    ["Goatle 12 Dec", "Goatle 301/300"],
  ),
  card(
    "kabloom.io/play/daily",
    "Kabloom",
    String.raw`
  const n = get(/^Kabloom #\d+ · (?:Golden Summit · )?([0-7]) of 7\b/i) || get(/^([0-7])$/);
  if (n) return result(+n,n+"/7"+(/Golden Summit/i.test(s)?"  Golden Summit":""));`,
    [
      example("Kabloom #44 · Golden Summit · 7 of 7 · kabloom.io", 7, "7/7  Golden Summit"),
      example("Kabloom #28 · 0 of 7 · kabloom.io", 0, "0/7"),
      example("4", 4, "4/7"),
    ],
    ["Kabloom #44", "8"],
  ),
  card(
    "orbitdailygame.com",
    "ORBIT",
    String.raw`
  if (/^I scored [\d,]+\/1,?000 on ORBIT practice!/i.test(s)) return result(undefined, "Practice");
  const n = get(/^I scored (\d{1,3}|1,?000)\/1,?000 on ORBIT #\d+!/i);
  if (n) return result(Number(n.replace(",","")),get(/([\d,]+ km traveled — \d+(?:\.\d+)?%)/));`,
    [
      example(
        "I scored 90/1,000 on ORBIT #1! 🌍\n3,600 km traveled — 9% around the world.",
        90,
        "3,600 km traveled — 9%",
      ),
    ],
    ["I scored 140/1,000 on ORBIT practice!", "ORBIT #4"],
  ),
  card(
    "perceptle.com",
    "Perceptle",
    String.raw`
  const m = s.match(/^Perceptle #\d+ (?:🃏 )?- ([A-F][+-]?) \((\d+)\)/u);
  if (m && +m[2] <= 100) return result(+m[2],m[1],get(/(🔢 *\d+ +🎯 *\d+ +📐 *\d+ +🥁 *\d+ +✂️ *\d+)/u));`,
    [
      example(
        "Perceptle #140 🃏 - C (55) · Perceptle.io\n🔢 42  🎯 83  📐 100  🥁 0  ✂️ 52\nCan you beat 55/100?",
        55,
        "C\n🔢 42  🎯 83  📐 100  🥁 0  ✂️ 52",
      ),
      example("Perceptle #139 - B (75)", 75, "B"),
    ],
    ["Perceptle #55", "Can you beat 55/100?"],
  ),
  card(
    "redactle.net/fr",
    "Redactle FR",
    String.raw`
  const n = get(/^J['’]ai résolu Redactle #[\d,]+ en (\d+) essais?\b/i);
  if (n || /^J['’]ai abandonné Redactle #\d+/i.test(s))
    return result(n ? +n : null,get(/(Indices : (?:aucun|\d+))/i),get(/⏱️? *([\dhms ]+)/u));`,
    [
      example(
        "J'ai résolu Redactle #1685 en 23 essais !\n🎲 23 | 🔥 2 | Moy. 77.25 | Indices : aucun | ⏱️ 6m9s",
        23,
        "Indices : aucun\n6m9s",
      ),
      example("J’ai abandonné Redactle #22", null, null),
    ],
    ["Redactle #12", "I solved Redactle #22 in 5 guesses"],
  ),
  card(
    "cosmillion.com",
    "Cosmillion",
    String.raw`
  const n = get(/^(\d+)$/) || get(/^Cosmillion(?: DE)? #\d+ 🚀\s+(\d+) (?:pts|Punkte)\b/iu);
  if (n && +n <= 700) return result(+n,n+"/700",lines(/^\p{Extended_Pictographic}{7}$/u));`,
    [
      example("235", 235, "235/700"),
      example("COSMILLION #12 🚀\n530 pts · Mars\nCan you beat 530?", 530, "530/700"),
    ],
    ["701", "COSMILLION #1 practice 🚀\n20 pts"],
  ),
  card(
    // Krillion for New York: seven prompts, rarer answers drop you deeper.
    // The score is the points line, higher wins; the emoji row is one per prompt.
    // The recap keeps the points: players read it as their score (feedback
    // e76d6e18, Dec 2026), and challenge messages quote the recap verbatim.
    "newyorkcillion.com",
    "Newyorkcillion",
    String.raw`
  const n = get(/^Newyorkcillion #\d+\n(\d+) pts\b/i);
  if (n && +n <= 100000)
    return result(+n,n+" pts"+(get(/^\d+ pts( · top \d+% · niche \d+\/100)$/im) || ""),lines(/^[^\p{L}\p{N}\s]{3,}$/u));`,
    [
      example(
        "Newyorkcillion #12\n295 pts · top 7% · niche 80/100\n📸🚇🗽⭐📸🚇🚇",
        295,
        "295 pts · top 7% · niche 80/100\n📸🚇🗽⭐📸🚇🚇",
      ),
      example(
        "Newyorkcillion #13\n165 pts · top 52% · niche 52/100\n📸⭐📦🧳📸🚇🧳\nhttps://www.newyorkcillion.com/r/13",
        165,
        "165 pts · top 52% · niche 52/100\n📸⭐📦🧳📸🚇🧳",
      ),
      example("Newyorkcillion #14\n0 pts", 0, "0 pts"),
    ],
    ["Newyorkcillion #12", "295 pts", "Krillion #12\n295 pts"],
  ),
  card(
    "playseldom.com",
    "Seldom",
    String.raw`
  const n = get(/^(\d+)$/) || (/^Seldom #\d+/i.test(s) &&
    get(/^(?:Score )?(\d+)(?: \([\d +]+hint tax\))?(?: · [^\n]+)?(?:\nBetter than [^\n]+)?\nplayseldom\.com$/im));
  if (n) return result(+n,n+" points",get(/(\d+ hint tax)/i),get(/(Better than [\d.]+%)/i));`,
    [
      example("158", 158, "158 points"),
      example(
        "Seldom #29 - NICE\nScore 105 (100 + 5 hint tax) · Nice\nBetter than 75% of players\nplayseldom.com",
        105,
        "105 points\n5 hint tax\nBetter than 75%",
      ),
      example("Seldom #3\n0\nplayseldom.com", 0, "0 points"),
    ],
    ["Seldom #3", "Round 3"],
  ),
  card(
    "hookeddailygame.com",
    "Hooked",
    String.raw`
  const n = get(/^(\d+(?:\.\d+)?)$/) || get(/^🎣 Hooked · (?!Practice|Archive)[^\n]+\n(\d+(?:\.\d+)?) lb\b/iu);
  if (n) return result(+n,n+" lb",get(/(better than [\d.]+%)/i));`,
    [
      example("65.7", 65.7, "65.7 lb"),
      example(
        "🎣 Hooked · Dec 12\n105.3 lb · better than 80% of players\nBiggest catch: 23 lb",
        105.3,
        "105.3 lb\nbetter than 80%",
      ),
    ],
    ["🎣 Hooked · Practice\n1 lb", "Biggest catch: 23 lb"],
  ),
  card(
    "wordgrid.clevergoat.com",
    "Word Grid",
    String.raw`
  if (/\breverse\b/i.test(s)) return;
  const score = get(/^Score: *(\d+(?:\.\d+)?) *$/im);
  const rarity = get(/^(?:Rarity:?\s+)?(\d+(?:\.\d+)?)\s+Top [\d.]+%/im);
  if (rarity) return result(Number(score || rarity),get(/(Top [\d.]+%)/i),score && "Rarity "+rarity);`,
    [
      example("Rarity\n17.42\nTop 90.62%\nScore: 17.48", 17.48, "Top 90.62%\nRarity 17.42"),
      example("3.09\nTop 51.59%", 3.09, "Top 51.59%"),
      example("Rarity: 6.60\nTop 71.51%", 6.6, "Top 71.51%"),
    ],
    ["Top 33%", "Reverse\nRarity: 2.1\nTop 15%"],
  ),
  card(
    "playzebra.io",
    "Zebra",
    String.raw`
  const n = get(/(?:^|\s)(\d+) 🥕/u);
  if (n) return result(+n,n+" 🥕",get(/([🟩⬜🟧🟨🟥🟪🟦]{7})/u));`,
    [
      example("165 🥕\n⬜⬜🟧⬜🟨🟧⬜", 165, "165 🥕\n⬜⬜🟧⬜🟨🟧⬜"),
      example("🟨🟨🟥🟨🟨⬜🟨 210 🥕", 210, "210 🥕\n🟨🟨🟥🟨🟨⬜🟨"),
      example("I got 220 🥕", 220, "220 🥕"),
    ],
    ["😅", "only 1%"],
  ),
  card(
    "britannica.com/games/loop",
    "The Loop",
    String.raw`
  if (/^(?:I lost\b|Lost$|Didn['’]?t finish$)/i.test(s)) return result(null,"Unsolved");
  if (/^[0-5]\/5$/.test(s)) return result(Number(s[0]),s);
  const grid = get(/^([🟢🔴⚪]{5})$/mu);
  if (grid && /\bThe Loop\b/i.test(s)) return result((grid.match(/🟢/gu)||[]).length || null,grid);`,
    [
      example("2/5", 2, "2/5"),
      example("Lost", null, "Unsolved"),
      example("The Loop #20\n🔴🔴🟢🟢🟢", 3, "🔴🔴🟢🟢🟢"),
    ],
    ["6/5", "The Loop #20"],
  ),
  card(
    "gamefinity.io/game/uncommet",
    "Uncommet",
    String.raw`
  const n = get(/^(\d{1,3})\/800$/);
  if (n && +n <= 800) return result(+n,s);`,
    [example("206/800", 206, "206/800"), example("0/800", 0, "0/800")],
    ["265/100", "801/800"],
  ),
  card(
    // Four daily levels (Easy, Medium, Hard, bonus Master), up to three stars
    // each. The share lists one line per level ("—" when unsolved; Master only
    // when solved). The score is the stars earned that day, of 12, higher wins.
    "blamenick.com/crease",
    "Crease",
    String.raw`
  const n = get(/^(\d|1[0-2])\/12$/);
  if (n) return result(+n,s+" stars");
  if (!/^[^\n]*\bCrease · \d{1,2} \S+$/mu.test(s)) return;
  const rows = s.split("\n").map(l => l.trim().replace(/ {2,}/g," "))
    .filter(l => /^(?:Easy|Medium|Hard|Master) (?:[★☆]{3}(?: \d+ folds?)?|—)$/u.test(l));
  if (rows.length) return result((rows.join("").match(/★/gu) || []).length,rows.join("\n"));`,
    [
      example("10/12", 10, "10/12 stars"),
      example(
        "📄 Crease · 15 Dec\nEasy   ★★★  2 folds\nMedium ★★☆  4 folds\nHard   ★☆☆  7 folds\nblamenick.com/crease",
        6,
        "Easy ★★★ 2 folds\nMedium ★★☆ 4 folds\nHard ★☆☆ 7 folds",
      ),
      example(
        "🎃 Crease · 31 Oct\nEasy   ★★★  2 folds\nMedium ★★★  3 folds\nHard   —\nMaster ★★☆  7 folds\nblamenick.com/crease",
        8,
        "Easy ★★★ 2 folds\nMedium ★★★ 3 folds\nHard —\nMaster ★★☆ 7 folds",
      ),
    ],
    ["13/12", "10 folds", "📄 Crease · 15 Dec\nblamenick.com/crease"],
  ),
  card(
    // Rebuild a scrambled song as fast as you can: the score is the time,
    // lower wins. The share names the song (dropped: it is the answer) and
    // marks the harder "by ear" mode. Players also paste the time alone.
    "spotle.io/unshuffle",
    "Spotle Unshuffle",
    String.raw`
  const time = s.match(/^(\d+):([0-5]\d)$/);
  if (time) return result(+time[1]*60 + Number(time[2]),s);
  if (!/^(?:Spotle )?Unshuffle #\d+\b/i.test(s)) return;
  const m = s.match(/^Unshuffled( by ear)? in ⏱️? *(\d+):([0-5]\d)$/imu);
  if (m) return result(+m[2]*60 + Number(m[3]),m[2]+":"+m[3]+(m[1] || ""),get(/^((?:\d+s|\d+:[0-5]\d) faster than average)\b/im));`,
    [
      example("4:57", 297, "4:57"),
      example("0:39", 39, "0:39"),
      example(
        "Unshuffle #67\nSong Title by Some Artist\n\nUnshuffled in ⏱ 2:41\n42s faster than average ⚡\n\nhttps://spotle.io/unshuffle",
        161,
        "2:41\n42s faster than average",
      ),
      example(
        "Unshuffle #66\n\nUnshuffled by ear in ⏱ 5:03\nCan you beat me?\n\nhttps://spotle.io/unshuffle",
        303,
        "5:03 by ear",
      ),
    ],
    [
      "0:60",
      "297",
      "Unshuffle #66\n\nUnshuffled\nCan you beat me?",
      "Spotle #66\nUnshuffled in ⏱ 2:41",
    ],
    "seconds",
  ),
  card(
    // Guess the redacted Wikipedia article. The score is the guesses it took,
    // lower wins. Shares seen in public posts: "I solved today's Redactle (#53)
    // in 73 guesses with an accuracy of 67.12%." (2022) and "I solved Redactle
    // #529 in 84 guesses with an accuracy of 46.4% and a time of 00:09:40." (2023).
    // Today's wording is assumed to match the French edition's ("J'ai résolu
    // Redactle #1685 en 23 essais !"); no stored score yet. The French edition (redactle.net/fr) is its own game.
    "redactle.net",
    "Redactle",
    String.raw`
  const n = get(/^I solved (?:today['’]s )?Redactle \(?#[\d,]+\)? in (\d+) guess(?:es)?\b/im);
  if (n && +n > 0) return result(+n,get(/\b(accuracy of [\d.]+%)/i),get(/\btime of (\d+:\d\d:\d\d)\b/i));`,
    [
      example(
        "I solved today’s Redactle (#53) in 73 guesses with an accuracy of 67.12%.",
        73,
        "accuracy of 67.12%",
      ),
      example(
        "I solved Redactle #529 in 84 guesses with an accuracy of 46.4% and a time of 00:09:40. Play at https://redactle.net/",
        84,
        "accuracy of 46.4%\n00:09:40",
      ),
      example("I solved Redactle #1713 in 23 guesses!", 23, null),
    ],
    ["J'ai résolu Redactle #1685 en 23 essais !", "Redactle #529", "I solved Redactle #529"],
  ),
  card(
    // Estimate how many things are in each of five jars; each round scores up
    // to about 100 (🎯 dead on … 🔴 far off). The daily share's second line is
    // the five round marks and the total points, higher wins. Archive replays
    // and the other modes ("(fill)", "· 412 pts" headers) are not the daily.
    "amountle.dev",
    "Amountle",
    String.raw`
  if (/^[^\n]*\(archive\)/i.test(s)) return;
  const m = s.match(/^\S+ #\d+(?: \([^)\n]*\))? · how many are inside\?\n([🎯🟢🟡🟠🔴]{5}) (\d{1,4}) pts$/imu);
  if (m) return result(+m[2],m[1],get(/^(top \d+% today)$/im));`,
    [
      example(
        "amountle #350 · how many are inside?\n🎯🟢🟡🟠🔴 312 pts\ntop 20% today\n🔥 3-day streak\ncan you beat my 312?\nhttps://amountle.dev",
        312,
        "🎯🟢🟡🟠🔴\ntop 20% today",
      ),
      example("amountle #351 (sun) · how many are inside?\n🟢🟢🟡🟢🎯 402 pts", 402, "🟢🟢🟡🟢🎯"),
    ],
    [
      "amountle #350 (archive) · how many are inside?\n🎯🟢🟡🟠🔴 312 pts",
      "amountle #350 (fill) · 412 pts\n🎯🟢🟡🟠🔴",
      "312 pts",
    ],
  ),
  card(
    "bandle.app",
    "Bandle",
    // The score is the instrument you got it on, out of six. The site writes a
    // loss as `x/6`. Some players type the result instead of pasting it, so a
    // whole post of "4", "4/6", "got it on 4" or "didn't get it" is read too.
    String.raw`
  if (/^didn['’]?t get it[.!]?$/i.test(s)) return result(null,"X/6");
  const typed = get(/^(?:got it (?:on|in) )?([1-6])(?:\/6)?[.!]?$/i) || get(/^(x)\/6$/i);
  if (typed) return result(+typed || null,typed.toUpperCase()+"/6");
  const n = get(/^Bandle #[\d,]+ ([1-6X])\/6\b/i);
  if (n) return result(+n || null,lines(/^[🟩⬛⬜🟨🟥]{6}$/u));`,
    [
      example("Bandle #1559 2/6\n⬛🟩⬜⬜⬜⬜\nFound: 1/1 (100%)", 2, "⬛🟩⬜⬜⬜⬜"),
      example("Bandle #12 X/6\n⬛⬛⬛⬛⬛⬛", null, "⬛⬛⬛⬛⬛⬛"),
      // Built from the site's share code.
      example("Bandle #1594 x/6\n🟥🟥🟨⬛🟥🟥\nFound: 1/2 (50%)", null, "🟥🟥🟨⬛🟥🟥"),
      example("got it on 4", 4, "4/6"),
      example("didn’t get it", null, "X/6"),
      example("4", 4, "4/6"),
      example("x/6", null, "X/6"),
    ],
    ["Bandle #14", "Wordle 22 2/6", "got it", "got it on 7", "got it on 4 last week", "7", "x"],
  ),
  card(
    "flagle.io",
    "Flagle",
    String.raw`
  if (/^[1-6]$/.test(s)) return result(+s,s+"/6");
  const n = get(/^#Flagle #?\d+(?: \([^\n)]+\))? ([1-6X])\/6\b/i);
  if (n) return result(+n || null,lines(/^[🟥🟩]{3}$/u));`,
    [
      example("#Flagle #1732 (19.11.2026) X/6\n🟥🟥🟥\n🟥🟥🟥", null, "🟥🟥🟥\n🟥🟥🟥"),
      example("1", 1, "1/6"),
    ],
    ["#Flagle #1", "N"],
  ),
  card(
    "angledle.com",
    "Angledle",
    String.raw`
  const bare = get(/^([1-6X])(?:\/6)?$/i);
  if (bare) return result(+bare || null,bare+"/6");
  const n = get(/^Guess ([1-6X])\/6\b/im);
  if (n) return result(+n || null,lines(/^(?:Guess|Draw It|Higher or Lower) [\dX]+\/\d+(?: [🟡🟢🟩🟥🔴⬜⬛🟨]+)?$/u));`,
    [
      example("6/6", 6, "6/6"),
      example("4", 4, "4/6"),
      example(
        "Angledle #1787\nGuess 6/6 🟡🟢🟢🟢🟢🟢\nDraw It 84/100 🟩🟩🟩",
        6,
        "Guess 6/6 🟡🟢🟢🟢🟢🟢\nDraw It 84/100 🟩🟩🟩",
      ),
    ],
    ["No", "Draw It 84/100", "7/6"],
  ),
  card(
    "polygonle.com",
    "Polygonle",
    String.raw`
  const n = get(/^(?:#Polygonle \d+ )?([1-6X🎯😔])\/6(?:[⬢■◆︎]*)(?=\s|$)/iu);
  if (n) return result(n === "🎯" ? 1 : +n || null,lines(/^[🟨🟩⬛⬜🟪🟧🟦]{3,12}$/u) || n+"/6");`,
    [
      example("4/6", 4, "4/6"),
      example("#Polygonle 42 🎯/6\n🟩🟩🟩🟩🟩", 1, "🟩🟩🟩🟩🟩"),
      example("#Polygonle 43 😔/6", null, "😔/6"),
    ],
    ["#Polygonle Custom 4/6", "#PolygonleMini 2 4/6"],
  ),
  card(
    "termo.pt",
    "TERMO Portugal",
    String.raw`
  // Old Brazilian picks on this board still need a recap, never a Portuguese score.
  if (/^joguei term\.ooo #\d+ \*?[1-6X]\/6\b/i.test(s)) return result(undefined, lines(/^[⬛🟨🟩]{5}$/u));
  const n = get(/^termo\.pt \d+ ([1-6X])\/6\b/i);
  if (n) return result(+n || null,lines(/^[🟥🟨🟩]{5}$/u));`,
    [
      example(
        "termo.pt 1793 3/6\n🟨🟥🟨🟥🟨\n🟥🟥🟩🟥🟨\n🟩🟩🟩🟩🟩",
        3,
        "🟨🟥🟨🟥🟨\n🟥🟥🟩🟥🟨\n🟩🟩🟩🟩🟩",
      ),
    ],
    ["joguei term.ooo #1804 3/6", "termo.pt 12"],
  ),
  card(
    "term.ooo",
    "Termo Brazil",
    String.raw`
  const n = get(/^(?:joguei )?term\.ooo #[\d,]+ \*?([1-6X])\/6\b/i);
  if (n) return result(+n || null,lines(/^[⬛🟨🟩]{5}$/u));`,
    [
      example(
        "joguei term.ooo #1789 *3/6 🔥 6\n⬛⬛⬛⬛⬛\n🟩🟨⬛🟨🟩\n🟩🟩🟩🟩🟩",
        3,
        "⬛⬛⬛⬛⬛\n🟩🟨⬛🟨🟩\n🟩🟩🟩🟩🟩",
      ),
      example("joguei term.ooo #1796 X/6", null, null),
    ],
    ["termo.pt 1793 3/6", "term.ooo #12"],
  ),
  card(
    "wafflegame.net/numberwaffle",
    "Number Waffle",
    String.raw`
  const n = get(/^#numble\d+ ([0-5X])\/5\b/i);
  if (n) return result(n.toUpperCase()==="X"?null:+n,lines(/^[🟩⬜⭐🟨⬛]{7}$/u));`,
    [
      example("#numble273 5/5\n🟩⭐🟩⬜🟩⭐🟩", 5, "🟩⭐🟩⬜🟩⭐🟩"),
      example("#numble274 0/5", 0, null),
      example("#numble275 X/5", null, null),
    ],
    ["#waffle123 2/5", "5/5"],
  ),
  card(
    "wafflegame.net/daily",
    "Waffle",
    // Swap letters to finish a waffle of six words. The score is the stars,
    // one per swap left (0 to 5, higher wins): `0/5` is a solve with no swap to
    // spare, `X/5` is unsolved. The streak and its club tag are dropped. The
    // site's other games (#numble, #deluxewaffle, #waffleroyale) stay unread.
    String.raw`
  const n = get(/^#waffle\d+ ([0-5X])\/5(?![\d\/])/im);
  if (n) return result(/x/i.test(n) ? null : +n, lines(/^[🟩⬜⭐⬛]{5}$/u));`,
    [
      example(
        "#waffle1797 0/5\n\n🟩🟩🟩🟩🟩\n🟩⬜🟩⬜🟩\n🟩🟩🟩🟩🟩\n🟩⬜🟩⬜🟩\n🟩🟩🟩🟩🟩\n\n🔥 streak: 1\nwafflegame.net",
        0,
        "🟩🟩🟩🟩🟩\n🟩⬜🟩⬜🟩\n🟩🟩🟩🟩🟩\n🟩⬜🟩⬜🟩\n🟩🟩🟩🟩🟩",
      ),
      example(
        "#waffle1798 3/5\n\n🟩🟩🟩🟩🟩\n🟩⭐🟩⬜🟩\n🟩🟩⭐🟩🟩\n🟩⬜🟩⭐🟩\n🟩🟩🟩🟩🟩\n\n🔥 streak: 12\n🥉 #wafflebronzeteam\nwafflegame.net",
        3,
        "🟩🟩🟩🟩🟩\n🟩⭐🟩⬜🟩\n🟩🟩⭐🟩🟩\n🟩⬜🟩⭐🟩\n🟩🟩🟩🟩🟩",
      ),
      example(
        "#waffle1798 X/5\n\n🟩🟩⬛🟩🟩\n🟩⬜🟩⬜⬛\n🟩🟩🟩🟩🟩\n⬛⬜🟩⬜🟩\n🟩🟩🟩⬛🟩\n\n💔 streak: 0\nwafflegame.net",
        null,
        "🟩🟩⬛🟩🟩\n🟩⬜🟩⬜⬛\n🟩🟩🟩🟩🟩\n⬛⬜🟩⬜🟩\n🟩🟩🟩⬛🟩",
      ),
    ],
    [
      "#numble273 5/5\n🟩⭐🟩⬜🟩⭐🟩\nwafflegame.net/numberwaffle",
      "#deluxewaffle120 4/5\nwafflegame.net/deluxe",
      "#waffleroyale300 2/5\nwafflegame.net/royale",
      "#waffle1797",
      "3/5",
    ],
  ),
  card(
    "chainle.io",
    "Chainle",
    String.raw`
  const n = get(/^Chainle #\d+ · (\d+(?:,\d{3})*) 🔗/iu);
  if (n) return result(Number(n.replace(/,/g,"")),lines(/^[🟨🟩🟧🟥⬜🟦🟪]{5}$/u),get(/(Beat [\d.]+%)/i));`,
    [
      example(
        "Chainle #105 · 4,024 🔗\nBeat 77% of players\n🟨🟩🟩🟨🟧",
        4024,
        "🟨🟩🟩🟨🟧\nBeat 77%",
      ),
    ],
    ["Chainle #105", "4,024/5,000"],
  ),
  card(
    "cppdle.com",
    "Cppdle",
    String.raw`
  const n = get(/^Cppdle #\d+ ([1-8X])\/8\b/i);
  if (n) return result(+n || null,lines(/^[🟩⬛⬜🟨🟥]{5}$/u));`,
    [example("Cppdle #72 1/8\n🟩🟩🟩🟩🟩", 1, "🟩🟩🟩🟩🟩"), example("Cppdle #73 X/8", null, null)],
    ["Cppdle #72", "1/8"],
  ),
  card(
    "geozee.earth/usa",
    "Geozee USA",
    // Same endings as Geozee Cities below. A bare "705/812" with neither the
    // title nor a rank could be anything, so it is not read.
    String.raw`
  const m = s.match(/^(Geozee USA #\d+ [—–-] )?((\d+(?:,\d{3})*)\/[\d,]+( · (?:top \d+%|worst possible 🥄))?)/i);
  if (m && (m[1] || m[4])) return result(Number(m[3].replace(/,/g,"")),m[2],lines(/^[🟩🟨🟥]{3}$/u));`,
    [
      example("705/812 · top 31% 🇺🇸\n🟩🟩🟩", 705, "705/812 · top 31%\n🟩🟩🟩"),
      example(
        "Geozee USA #48 — 639/712 · top 20% 🇺🇸\nNC LA CT\n🟩🟩🟨",
        639,
        "639/712 · top 20%\n🟩🟩🟨",
      ),
      example(
        "Geozee USA #48 — 58/712 · worst possible 🥄 🇺🇸\nNC LA CT\n🟥🟥🟥",
        58,
        "58/712 · worst possible 🥄\n🟥🟥🟥",
      ),
      example("Geozee USA #48 — 639/712 🇺🇸\nNC LA CT\n🟩🟩🟨", 639, "639/712\n🟩🟩🟨"),
    ],
    ["Geozee #48 — 639/712 · top 20%", "top 31%", "639/712"],
  ),
  card(
    "geozee.earth/cities",
    "Geozee Cities",
    // The site writes "worst possible 🥄" in place of the rank for the lowest
    // score that round allows, and no rank at all until it has loaded.
    String.raw`
  const m = s.match(/^Geozee Cities #\d+ [—–-] ((\d+)\/(\d+)(?: · (?:top \d+%|worst possible 🥄))?)/i);
  if (m && +m[2] <= +m[3]) return result(+m[2],m[1],lines(/^[🟩🟨🟥]{3}$/u));`,
    [
      example(
        "Geozee Cities #11 — 169/843 · top 97% 🏙️\n🇬🇭🇭🇷🇸🇮🇲🇽🇱🇮🇧🇼🇰🇬🇹🇿🇮🇳\n\n🟩🟥🟥\n🟥🟥🟩\n🟥🟥🟥\n\nhttps://geozee.earth/cities?ref=share",
        169,
        "169/843 · top 97%\n🟩🟥🟥\n🟥🟥🟩\n🟥🟥🟥",
      ),
      example(
        "Geozee Cities #11 — 58/843 · worst possible 🥄 🏙️\n🇬🇭🇭🇷🇸🇮🇲🇽🇱🇮🇧🇼🇰🇬🇹🇿🇮🇳\n\n🟥🟥🟥\n🟥🟥🟥\n🟥🟥🟥",
        58,
        "58/843 · worst possible 🥄\n🟥🟥🟥\n🟥🟥🟥\n🟥🟥🟥",
      ),
      example(
        "Geozee Cities #11 — 843/843 🏙️\n🟩🟩🟩\n🟩🟩🟩\n🟩🟩🟩",
        843,
        "843/843\n🟩🟩🟩\n🟩🟩🟩\n🟩🟩🟩",
      ),
    ],
    [
      "Geozee #171 — 746/878 · top 10% 🌍",
      "Geozee USA #48 — 639/712 · top 20% 🇺🇸",
      "Geozee Cities #11",
      "169/843",
    ],
  ),
  card(
    "t30.teuteuf.fr",
    "Thursday Thirty",
    String.raw`
  const n = get(/^🧠 *(\d+)\/30\b/mu);
  if (n && +n <= 30) return result(+n,lines(/^[🟩🟥]{10}$/u) || n+"/30");`,
    [
      example("🧠 19/30 (63%)", 19, "19/30"),
      example(
        "I just completed Thursday Thirty Week 46!\n🧠 20/30 (67%)\n🟩🟩🟩🟩🟩🟩🟩🟥🟩🟩",
        20,
        "🟩🟩🟩🟩🟩🟩🟩🟥🟩🟩",
      ),
    ],
    ["Week 46", "🧠 31/30"],
  ),
  card(
    "proddown.io",
    "PRODDOWN",
    // Daily on-call puzzle: fix three outages; the share ends with the score
    // out of 100 (higher wins), the uptime kept and the time taken.
    String.raw`
  const m = s.match(/^Score: *(\d{1,3}) *\/ *100\b *(?:[·•] *(.+))?$/im);
  if (!m || +m[1] > 100) return;
  const fixed = get(/^PRODDOWN #\d+ *[·•] *([0-3]\/3)/i);
  const incidents = lines(/^[1-3]\. *[🟩🟨🟥]+ /u).split("\n").filter(Boolean).map(l => l.replace(/^[1-3]\. */,"").replace(/ {2,}/g," "));
  return result(+m[1],incidents.join("\n"),[fixed,m[2]&&m[2].trim()].filter(Boolean).join(" · "));`,
    [
      example(
        "PRODDOWN #1 · 3/3 🔥1\n1. 🟩🟩🟩  98%\n2. 🟩🟩  94%\n3. 🟩🟩  97%\nScore: 96/100 · 99.999% · 22s\nproddown.io",
        96,
        "🟩🟩🟩 98%\n🟩🟩 94%\n🟩🟩 97%\n3/3 · 99.999% · 22s",
      ),
      example(
        "PRODDOWN #1 · 2/3 🔥1\n1. 🟩🟩  35%\n2. 🟨🟨🟥  DOWN\n3. 🟩🟩  15%\nScore: 17/100 · 98.90% · 217s\nproddown.io",
        17,
        "🟩🟩 35%\n🟨🟨🟥 DOWN\n🟩🟩 15%\n2/3 · 98.90% · 217s",
      ),
      example("Score: 0/100", 0, null),
    ],
    ["PRODDOWN #1 · 3/3 🔥1", "Score: 101/100", "96"],
  ),
  card(
    "nga.gov/artle",
    "Artle",
    // National Gallery of Art: name the artist in four guesses, one more work
    // shown after each miss. A 🟥 per miss, 🟩 for the solve (lower wins);
    // four 🟥 is a loss.
    String.raw`
  const row = get(/^Artle #\S+[^🎨\n]*\n?[^🎨\n]*🎨\s*((?:[🟥🟩⬜⬛]\s*){1,4})/mu);
  if (!row) return;
  const sq = row.match(/[🟥🟩⬜⬛]/gu);
  const at = sq.indexOf("🟩");
  const shown = sq.join(" ");
  if (at >= 0 && sq.slice(0,at).every(c => c==="🟥") && sq.slice(at+1).every(c => c!=="🟩" && c!=="🟥")) return result(at+1,shown);
  if (at < 0 && sq.length === 4 && sq.every(c => c==="🟥")) return result(null,shown);`,
    [
      example(
        "Artle #Artle December 16, 2026 🎨 🟥 🟥 🟥 🟥 https://www.nga.gov/ABC123",
        null,
        "🟥 🟥 🟥 🟥",
      ),
      example("Artle #607 🎨 🟥 🟥 🟩 ⬜ https://www.nga.gov/artle", 3, "🟥 🟥 🟩 ⬜"),
      example("Artle #Artle December 17, 2026\n🎨 🟩 ⬜ ⬜ ⬜", 1, "🟩 ⬜ ⬜ ⬜"),
    ],
    ["Artle #607 🎨 🟥 🟥", "Artle #607 🎨 🟩 🟩", "🎨 🟥 🟩"],
  ),
  card(
    "playdaily.org/noillirk",
    "Noillirk",
    // The Daily Climb: the score is the altitude in metres (higher wins). The
    // site is localized, so thousands may be grouped with a no-break space
    // (`3 163m`, Dec 13 2026). Players also paste the distance alone (`4,513m`).
    String.raw`
  const n = d => Number(d.replace(/\D/g,""));
  const share = get(/\bNoillirk\b[^\n]*?·\s*No\.\s*[\d,]+\s*·\s*(\d{1,3}(?:[,.'    ]\d{3})+|\d+)\s*m\b/i);
  if (share) return result(n(share),lines(/^[⬛🟦🟩🟧🟥🟨]+$/u),String(n(share)).replace(/\B(?=(\d{3})+$)/g,",")+"m");
  const bare = get(/^(\d{1,3}(?:,\d{3})+|\d+) ?m$/i);
  if (bare) return result(n(bare));`,
    [
      example(
        "Noillirk 🎈 The Daily Climb · No. 52 · 3,613m\n\n🟥🟥🟨🟩🟥🟦🟧\n\nClimb today's prompts: https://playdaily.org/noillirk",
        3613,
        "🟥🟥🟨🟩🟥🟦🟧\n3,613m",
      ),
      example(
        "Noillirk 🎈 The Daily Climb · No. 79 · 3 163m\n\n⬛🟨🟦🟨🟥🟦🟥\n\nClimb today's prompts: https://playdaily.org/noillirk",
        3163,
        "⬛🟨🟦🟨🟥🟦🟥\n3,163m",
      ),
      example(
        "Noillirk 🎈 The Daily Climb · No. 65 · 69m\n\n🟥🟧🟩⬛⬛🟩🟦",
        69,
        "🟥🟧🟩⬛⬛🟩🟦\n69m",
      ),
      example("5,713m", 5713, null),
      example("9676m", 9676, null),
    ],
    ["348", "Noillirk 🎈 The Daily Climb · No. 79", "Crowdict #55 · 9,875m"],
  ),
  card(
    "catfishing.net",
    "Catfishing",
    String.raw`
  const n = get(/^#\d+ - (\d|10)\/10\b/m);
  if (n) return result(+n,lines(/^[🐈🐟]{5}$/u));`,
    [example("catfishing.net\n#901 - 6/10\n🐈🐈🐈🐈🐟\n🐟🐈🐟🐈🐟", 6, "🐈🐈🐈🐈🐟\n🐟🐈🐟🐈🐟")],
    ["catfishing.net #901", "6/10"],
  ),
  card(
    "paintingguessr.com",
    "PaintingGuessr",
    // Five paintings a day: guess where (🌍) and when (📅) each was painted.
    // The score is the points total of 50,000 (higher wins); the rank emoji
    // before it changes with the score. Unnumbered shares are practice rounds.
    String.raw`
  const m = s.match(/^[^\n]*PaintingGuessr #\d+[ \t]*\n[^\d\n]*?(\d{1,3}(?:,\d{3})*|\d+) *\/ *(\d{1,3}(?:,\d{3})*|\d+) · /mu);
  if (!m) return;
  const n = Number(m[1].replace(/,/g,"")), max = Number(m[2].replace(/,/g,""));
  if (n > max) return;
  return result(n,lines(/^(?:🌍|📅) *[🟩🟨🟧🟥]{1,10}$/u),get(/^(🎯 [\d,]+ km closest)/mu));`,
    [
      example(
        "🖼️ PaintingGuessr #308\n🎨 39,097/50,000 · Gallery Curator\n🌍 🟨🟨🟩🟩🟥\n📅 🟩🟧🟧🟨🟩\n🎯 75 km closest\nhttps://paintingguessr.com/s/ABC123",
        39097,
        "🌍 🟨🟨🟩🟩🟥\n📅 🟩🟧🟧🟨🟩\n🎯 75 km closest",
      ),
      example(
        "🖼️ PaintingGuessr #311\n📚 29,642/50,000 · Art Student\n🌍 🟨🟨🟨🟩🟨\n📅 🟥🟧🟧🟧🟥\n🎯 732 km closest",
        29642,
        "🌍 🟨🟨🟨🟩🟨\n📅 🟥🟧🟧🟧🟥\n🎯 732 km closest",
      ),
      example(
        "🖼️ PaintingGuessr #312\n🏛️ 46,210/50,000 · Art Historian\n🌍 🟩🟩🟩🟩🟨\n📅 🟩🟩🟨🟩🟩\n🎯 1,204 km closest · 🔥 4-day streak\nhttps://paintingguessr.com/s/ABC123",
        46210,
        "🌍 🟩🟩🟩🟩🟨\n📅 🟩🟩🟨🟩🟩\n🎯 1,204 km closest",
      ),
      example(
        "🖼️ PaintingGuessr #313\n🖌️ 8,950/50,000 · Finger Painter\n🌍 🟥🟥🟧🟥🟥\n📅 🟥🟥🟥🟧🟥",
        8950,
        "🌍 🟥🟥🟧🟥🟥\n📅 🟥🟥🟥🟧🟥",
      ),
    ],
    [
      "🖼️ PaintingGuessr (Hard)\n🎨 39,097/50,000 · Gallery Curator\n📅 🟩🟧🟧🟨🟩",
      "🖼️ PaintingGuessr #308\n🎨 51,000/50,000 · Gallery Curator",
      "39,097/50,000",
    ],
  ),
  card(
    "hitoriconquest.com/weekly18x18",
    "Hitori Conquest Weekly 18x18",
    // A new 18x18 Hitori every Monday. The score is the solve time (lower
    // wins), to the hundredth of a second. Archive replays of older weeks
    // say "(archive)" and are not this week's score.
    String.raw`
  const m = s.match(/^[^\n]*Hitori Conquest - Weekly 18x18 #\d+[ \t]*\n[^\d\n]*?((\d+):([0-5]\d)(?:\.(\d{1,2}))?)[ \t]*$/mu);
  if (!m) return;
  const hints = get(/^💡 *(No Hints!|\d+ Hints?)[ \t]*$/mu);
  return result(Math.round((+m[2]*60 + +m[3] + (m[4] ? +("0."+m[4]) : 0))*100)/100,m[1],hints && (hints === "No Hints!" ? "no hints" : hints.toLowerCase()));`,
    [
      example(
        "🧩 Hitori Conquest - Weekly 18x18 #28\n⏱️ 10:26.87\n💡 No Hints!\n\nCan you beat my time?\nhitoriconquest.com/weekly18x18",
        626.87,
        "10:26.87\nno hints",
      ),
      example(
        "🧩 Hitori Conquest - Weekly 18x18 #29\n⏱️ 14:05.3\n💡 2 Hints\n\nCan you beat my time?\nhitoriconquest.com/weekly18x18",
        845.3,
        "14:05.3\n2 hints",
      ),
      example("🧩 Hitori Conquest - Weekly 18x18 #30\n⏱️ 75:00", 4500, "75:00"),
    ],
    [
      "🧩 Hitori Conquest - Weekly 18x18 #27 (archive)\n⏱️ 09:12.40\n💡 No Hints!",
      "🧩 Hitori Conquest - Daily 5x5 #412\n⏱️ 00:21.5\n💡 No Hints!",
      "⏱️ 10:26.87",
    ],
    "seconds",
  ),
  card(
    "peakle.net",
    "Peakle",
    // A daily trivia climb: name things in today's category, each higher than
    // the last. The score is the steps climbed (higher wins); 🏔️ at the end of
    // the row means topped out. The French site says "n°" and "étapes".
    String.raw`
  const n = get(/^Peakle (?:#|n°) ?\d+ [^\d\n]*?(\d+) (?:steps?|étapes?)\b/mu);
  if (n) return result(+n,lines(/^(?:🟩|🟥)+(?:🏔️?)?$/u));`,
    [
      example("Peakle #42 ⛰️ 6 steps (1,800 m)\n🟩🟩🟩🟩🟩🟩🟥\npeakle.net", 6, "🟩🟩🟩🟩🟩🟩🟥"),
      example(
        "Peakle #43 🏔️ Topped out! 10 steps (3,000 m)\n🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🏔️\npeakle.net",
        10,
        "🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🏔️",
      ),
      example("Peakle n°44 ⛰️ 1 étape (300 m)\n🟩🟥\npeakle.net/fr", 1, "🟩🟥"),
      example("Peakle #45 ⛰️ 0 steps (0 m)\n🟥\npeakle.net", 0, "🟥"),
    ],
    ["Peakle #42", "6 steps (1,800 m)"],
  ),
  card(
    "thegravityreport.com/longshot",
    "Long Shot",
    // Daily NBA trivia: name a player for each of seven prompts; rarer answers
    // score more. The score is the points total (higher wins). One emoji per
    // prompt (⬛ = miss). Archive replays say "· archive" and are not today's.
    String.raw`
  if (!/^Long Shot #\d+ 🏀[ \t]*$/mu.test(s)) return;
  const m = s.match(/^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?) pts · ([^\n]+?)(?: · \d+-day streak)?[ \t]*$/mu);
  if (m) return result(Number(m[1].replace(/,/g,"")),lines(/^(?:⚪|🟡|🟢|🔵|🟣|🏀|⬛){7}$/u),m[2]);`,
    [
      example(
        "Long Shot #23 🏀\n312 pts · Downtown · 3-day streak\n🟢🔵⬛🟡🟣🟢⚪\nlongshothoops.com",
        312,
        "🟢🔵⬛🟡🟣🟢⚪\nDowntown",
      ),
      example(
        "Long Shot #24 🏀\n488 pts · 2 Buzzer Beaters 🚨\n🏀🟣🔵🏀🟢🟡⬛",
        488,
        "🏀🟣🔵🏀🟢🟡⬛\n2 Buzzer Beaters 🚨",
      ),
      example(
        "Long Shot #25 🏀\n0 pts · In the paint\n⬛⬛⬛⬛⬛⬛⬛",
        0,
        "⬛⬛⬛⬛⬛⬛⬛\nIn the paint",
      ),
    ],
    [
      "Long Shot #20 🏀 · archive\n312 pts · Downtown\n🟢🔵⬛🟡🟣🟢⚪",
      "312 pts · Downtown",
      "Long Shot #23 🏀",
    ],
  ),
  card(
    "semantle.com",
    "Semantle",
    // Guess the secret word by meaning. The score is the guess count (lower
    // wins); ❌ is a give-up (no result). Semantle Junior, Español and Deutsch
    // are their own puzzles, so only the English daily is read.
    String.raw`
  const m = s.match(/^Semantle #\d+[ \t]*\n(✅|❌) (\d+) Guess(?:es)?[ \t]*$/mu);
  if (!m) return;
  const hints = get(/^💡 (\d+) Hints?[ \t]*$/mu);
  const extra = hints && +hints ? hints+(hints==="1"?" hint":" hints") : null;
  if (m[1] === "❌") return result(null,"Not solved · "+m[2]+(m[2]==="1"?" guess":" guesses"),extra);
  return result(+m[2],m[2]+(m[2]==="1"?" guess":" guesses"),extra);`,
    [
      example(
        "Semantle #1452\n✅ 56 Guesses\n🔝 Guess #12\n🥈 512/1000\n💡 0 Hints\nsemantle.com",
        56,
        "56 guesses",
      ),
      example(
        "Semantle #1453\n✅ 131 Guesses\n🔝 Guess #40\n🥈 0/1000\n💡 2 Hints\nsemantle.com",
        131,
        "131 guesses\n2 hints",
      ),
      example("Semantle #1454\n✅ 1 Guess\n💡 0 Hints\nsemantle.com", 1, "1 guess"),
      example(
        "Semantle #1455\n❌ 212 Guesses\n🔝 Guess #88\n🥈 0/1000\n💡 1 Hint\nsemantle.com",
        null,
        "Not solved · 212 guesses\n1 hint",
      ),
    ],
    [
      "Semantle Junior #300\n✅ 12 Guesses\n💡 0 Hints\nsemantle.com/junior",
      "Semantle Español #900\n✅ 40 Adivinanzas\n💡 0 Hinweise",
      "Semantle #1452",
    ],
  ),
  card(
    "globle-capitals.com",
    "Globle Capitals",
    // Globle's capital-city edition (same owner, its own daily answer). The
    // score is today's guess count, the "= N" that ends the grid (lower wins);
    // "Avg. Guesses" is the player's all-time average, never the score. Long
    // runs wrap the grid eight squares a line. "-- = --" is the share of a
    // player who has not won today (it repeats the last win's date): unread.
    String.raw`
  if (/globle-game\.com/i.test(s)) return;
  if (!/^🔥 *\d+ *\| *Avg\. Guesses:/mu.test(s) && !/#capitals\b/i.test(s)) return;
  const grid = get(/^((?:[⬛🟪🟦🟩🟨🟧🟥]+\n)*[⬛🟪🟦🟩🟨🟧🟥]+ = \d+)[ \t]*$/mu);
  if (grid) return result(Number(grid.match(/= (\d+)$/)[1]), grid);`,
    [
      example(
        "🌎 Dec 20, 2026 🌍\n🔥 1 | Avg. Guesses: 7\n⬛⬛🟨🟨🟧🟦🟥 = 7\n\nhttps://globle-capitals.com\n#globle #capitals",
        7,
        "⬛⬛🟨🟨🟧🟦🟥 = 7",
      ),
      example(
        "🌎 Dec 21, 2026 🌍\n🔥 15 | Avg. Guesses: 6.47\n🟨🟧🟥 = 3\n\nhttps://globle-capitals.com\n#globle #capitals",
        3,
        "🟨🟧🟥 = 3",
      ),
      example(
        "🌎 Dec 21, 2026 🌍\n🔥 2 | Avg. Guesses: 9\n⬛⬛🟪🟦🟩🟨🟨🟧\n🟧🟧🟥 = 11\n\nhttps://globle-capitals.com\n#globle #capitals",
        11,
        "⬛⬛🟪🟦🟩🟨🟨🟧\n🟧🟧🟥 = 11",
      ),
    ],
    [
      "🌎 Dec 20, 2026 🌍\n🔥 1 | Avg. Guesses: 7\n-- = --\n\nhttps://globle-capitals.com\n#globle #capitals",
      "🌎 Dec 20, 2026 🌍\n🔥 3 | Avg. Guesses: 8.4\n⬜🟨⬜🟧🟩 = 5\n\nhttps://globle-game.com\n#globle",
      "🔥 1 | Avg. Guesses: 7",
    ],
  ),
  card(
    "linxicon.com",
    "Linxicon",
    // Join today's two corner words through related words. The score is the
    // total words on the board (lower wins; the game ends at 50); the shortest
    // path is shown beside it. "(Avg. …)" values are lifetime averages. A
    // player can append the path itself between "||" marks: a spoiler, dropped.
    String.raw`
  if (!/^Linxicon #\d+[ \t]*$/m.test(s)) return;
  if (/^I was stumped by today['’]s game!?[ \t]*$/m.test(s)) return result(null, "Stumped");
  const total = get(/^Total words: (\d+)\b/m);
  const path = get(/^Shortest path: (\d+)\b/m);
  if (!total || !path) return;
  return result(+total, get(/^([🟦🟪🟥]+)(?: *\| *🔥 *\d+)?[ \t]*$/mu), total+" words · path "+path);`,
    [
      example(
        "Linxicon #1043\nShortest path: 8 (Avg. 8)\nTotal words: 20 (Avg. 20)\n\n🟦🟦🟦🟪🟪🟥🟥🟥 | 🔥 1\n\nhttps://linxicon.com\n#Linxicon",
        20,
        "🟦🟦🟦🟪🟪🟥🟥🟥\n20 words · path 8",
      ),
      example(
        "Linxicon #1044\nShortest path: 5 (Avg. 6.5)\nTotal words: 12 (Avg. 17.5)\n|| bench -> park -> weekend -> week ||\n🟦🟦🟪🟥🟥 | 🔥 2\n\nhttps://linxicon.com\n#Linxicon",
        12,
        "🟦🟦🟪🟥🟥\n12 words · path 5",
      ),
      example(
        "Linxicon #1045\nI was stumped by today's game!\n | 🔥 0\n\nhttps://linxicon.com\n#Linxicon",
        null,
        "Stumped",
      ),
    ],
    ["Linxicon #1043", "Total words: 20 (Avg. 20)", "Shortest path: 8\nTotal words: 20"],
  ),
  card(
    "chainle.org",
    "Chainle.org",
    // Five rounds of finding the word that links the clues, 1,000 points a
    // round (higher wins). Not chainle.io's Chainle: another site and puzzle
    // bank. "Unlimited · Practice N" shares are not the daily and stay unread.
    String.raw`
  const m = s.match(/^(?:🧩 *)?Chainle\.org · \d{4}-\d{2}-\d{2}[ \t]*\n(\d{1,3}(?:,\d{3})*) \/ 5,000[ \t]*$/mu);
  if (!m) return;
  const total = Number(m[1].replace(/,/g, ""));
  if (total > 5000) return;
  return result(total, lines(/^[🟩⬜]{5}$/u));`,
    [
      example(
        "🧩 Chainle.org · 2026-12-21\n3,810 / 5,000\n\n🟩🟩🟩🟩⬜\n🟩🟩🟩⬜⬜\n🟩🟩⬜⬜⬜\n🟩🟩🟩🟩🟩\n🟩🟩🟩🟩🟩\n\nCan you beat my score? 😏\nhttps://chainle.org/",
        3810,
        "🟩🟩🟩🟩⬜\n🟩🟩🟩⬜⬜\n🟩🟩⬜⬜⬜\n🟩🟩🟩🟩🟩\n🟩🟩🟩🟩🟩",
      ),
      example(
        "🧩 Chainle.org · 2026-12-20\n0 / 5,000\n\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n\nCan you beat my score? 😏\nhttps://chainle.org/zh/",
        0,
        "⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜\n⬜⬜⬜⬜⬜",
      ),
    ],
    [
      "🧩 Chainle.org Unlimited · Practice 7\n2,940 / 5,000\n\n🟩🟩🟩⬜⬜\nhttps://chainle.org/unlimited/",
      "Chainle #94 · 3,810 🔗\n🟩🟨🟧🟥🟩\nhttps://chainle.io",
      "3,810 / 5,000",
    ],
  ),
  card(
    "drawtheplot.com",
    "Draw the Plot",
    // Five charts a day: finish each line (or set the slider), 0–1,000 points
    // a round, total out of 5,000 (higher wins). The total is grouped in the
    // player's locale (4,072 · 4.072 · 4 072). Practice shares stay unread, and
    // so do the site's other games (Guess the Song, Cloudhop, …).
    String.raw`
  if (!/^Draw the Plot · (?!Practice\b)[^\n]*\d{4}[ \t]*$/mu.test(s)) return;
  const total = get(/^(\d{1,3}(?:[,.'   ]\d{3})+|\d{1,4}) \/ 5[,.'   ]?000[ \t]*$/mu);
  if (total === undefined) return;
  const value = Number(total.replace(/\D/g, ""));
  if (value > 5000) return;
  return result(value, lines(/^(?:[🟪🟦🟨] ?){5}$/u));`,
    [
      example(
        "Draw the Plot · December 21, 2026\n🟪 🟦 🟨 🟪 🟨\n4,072 / 5,000\nhttps://drawtheplot.com/draw-the-plot/?date=2026-12-21",
        4072,
        "🟪 🟦 🟨 🟪 🟨",
      ),
      example(
        "Draw the Plot · December 20, 2026\n🟪 🟪 🟪 🟪 🟦\n4.733 / 5.000\nhttps://drawtheplot.com/draw-the-plot/?date=2026-12-20",
        4733,
        "🟪 🟪 🟪 🟪 🟦",
      ),
      example(
        "Draw the Plot · December 14, 2026\n🟨 🟨 🟨 🟨 🟨\n2 696 / 5 000\nhttps://drawtheplot.com/draw-the-plot/?date=2026-12-14",
        2696,
        "🟨 🟨 🟨 🟨 🟨",
      ),
      example(
        "Draw the Plot · December 13, 2026\n🟨 🟨 🟨 🟨 🟨\n640 / 5,000\nhttps://drawtheplot.com/draw-the-plot/?date=2026-12-13",
        640,
        "🟨 🟨 🟨 🟨 🟨",
      ),
    ],
    [
      "Draw the Plot · Practice\n🟪 🟦 🟨 🟪 🟨\n4,072 / 5,000\nhttps://drawtheplot.com/draw-the-plot/",
      "4,072 / 5,000",
      "Draw the Plot · December 21, 2026",
    ],
  ),
  card(
    "geogridgame.com",
    "GeoGrid",
    // Fill a 3×3 grid with countries. Each cell scores the share of players who
    // gave the same answer and an empty one scores 100, so 900 is an empty
    // board and lower wins. "Mode: On" is unlimited guesses, which the site
    // ranks apart: marked ♾️. The USA, Gazette, custom and 1v1 boards are other
    // puzzles and stay unread; their links tell them apart.
    String.raw`
  if (/geogridgame\.com\/(?:usa|gazette|create|challenge)\b/i.test(s)) return;
  const mode = get(/^Board #\d+ \| ♾\uFE0F? Mode: (On|Off)\b/mu);
  const m = s.match(/^((?:[^\nA-Za-z]+\n){3})?Score: (\d{1,3}(?:\.\d+)?)(?: \| Rank: ([\d,]+\/[\d,]+))?[ \t]*$/mu);
  if (!mode || !m || Number(m[2]) > 900) return;
  return result(Number(m[2]), m[1]?.trim(),
    [m[3] && "Rank " + m[3], mode === "On" && "♾️"].filter(Boolean).join(" · "));`,
    [
      example(
        "🔷❌❌\n❌❌❌\n❌❌❌\nScore: 810.4 | Rank: 1,843/1,865\nBoard #992 | ♾️ Mode: Off\nhttps://geogridgame.com/s/AbCdEf1234",
        810.4,
        "🔷❌❌\n❌❌❌\n❌❌❌\nRank 1,843/1,865",
      ),
      example(
        "🇳🇿🇯🇵🇨🇱\n🇫🇯🇰🇷🇨🇦\n🇹🇴🇵🇪🇪🇨\nScore: 96.3 | Rank: 212/1,865\nBoard #992 | ♾️ Mode: On\nhttps://geogridgame.com/board/992",
        96.3,
        "🇳🇿🇯🇵🇨🇱\n🇫🇯🇰🇷🇨🇦\n🇹🇴🇵🇪🇪🇨\nRank 212/1,865 · ♾️",
      ),
      example(
        "🟩⚡️🌈\n🔷🟩❌\n🟩🔷⚡️\nScore: 214\nBoard #992 | ♾️ Mode: Off\nhttps://geogridgame.com",
        214,
        "🟩⚡️🌈\n🔷🟩❌\n🟩🔷⚡️",
      ),
      // The share of one achievement.
      example(
        "🚀🟩🟩\n🟩🟩🟩\n🟩🟩🟩\nScore: 120.5 | Rank: 300/1,865\n🚀 Peak Performance  | ★★\nTop square beats 60% of players\nBoard #992 | ♾️ Mode: On for 23.4% of games\nhttps://geogridgame.com",
        120.5,
        "🚀🟩🟩\n🟩🟩🟩\n🟩🟩🟩\nRank 300/1,865 · ♾️",
      ),
    ],
    [
      "🔷❌❌\n❌❌❌\n❌❌❌\nScore: 810.4 | Rank: 40/52\nBoard #234 | ♾️ Mode: Off\nhttps://geogridgame.com/usa/234",
      "🔷❌❌\n❌❌❌\n❌❌❌\nScore: 810.4\nBoard #12 | ♾️ Mode: Off\nhttps://geogridgame.com/gazette/12",
      "GeoGrid 1v1 Challenge\n🔷💩❌\n❌❌❌\n❌❌❌\nYou: 640.2 | Opponent: 700\nhttps://geogridgame.com",
      "Up for a daily geography challenge? Try this board!\nhttps://geogridgame.com/board/992",
      "Score: 810.4",
    ],
  ),
  card(
    "percentle.gg",
    "Percentle",
    // Seven percentage questions, 100 points each less the distance from the
    // answer: a total out of 700, higher wins. Past editions are marked
    // PRACTICE (UNRANKED) and stay unread.
    String.raw`
  const n = get(/^Percentle #\d+[ \t]*\n(\d{1,3})\/700[ \t]*$/m);
  if (n && +n <= 700) return result(+n, lines(/^[🟦🟩🟨🟧⬛]{7}$/u));`,
    [
      example(
        "Percentle #048\n612/700\n🟦🟩🟨🟦🟩🟧🟦\nhttps://www.percentle.gg",
        612,
        "🟦🟩🟨🟦🟩🟧🟦",
      ),
      example(
        "Percentle #047\n0/700\n⬛⬛⬛⬛⬛⬛⬛\nhttps://www.percentle.gg",
        0,
        "⬛⬛⬛⬛⬛⬛⬛",
      ),
    ],
    [
      "Percentle #048 · PRACTICE (UNRANKED)\n612/700\n🟦🟩🟨🟦🟩🟧🟦\nhttps://www.percentle.gg/play/2026-12-22",
      "Percentle #048",
      "612/700",
    ],
  ),
  card(
    "rockillion.io",
    "Rockillion",
    // Rocket League trivia after Krillion: seven prompts, up to 800 m each for a
    // rare answer, so at most 5,600 m and higher wins. The standing line is
    // missing when the site could not load it, and a link line is optional. The
    // last line (the arena reached) only restates the distance. Free Play runs
    // stay unread.
    String.raw`
  const n = get(/^Rockillion #\d+ · (\d{1,3}(?:,\d{3})*) m[ \t]*$/im);
  if (!n) return;
  const value = Number(n.replace(/,/g, ""));
  if (value > 5600) return;
  const standing = get(/^(Better than \d+%|Top score|Tied for the top score)(?: |$)/im);
  return result(value, [n + " m", standing].filter(Boolean).join(" · "), lines(/^[⬛🟫⬜🟨🟩🟦🟪🟥💎]{7}$/u));`,
    [
      example(
        "Rockillion #10 · 2,830 m\n⬜🟨🟫🟦🟦💎🟫\nBetter than 70% of today’s players\nFarmstead",
        2830,
        "2,830 m · Better than 70%\n⬜🟨🟫🟦🟦💎🟫",
      ),
      // Built from the site's share code: the other endings it can write.
      example(
        "Rockillion #9 · 4,410 m\n🟥💎🟪🟦🟥💎🟨\nTop score that day\nEstadio Vida\nhttps://rockillion.io/",
        4410,
        "4,410 m · Top score\n🟥💎🟪🟦🟥💎🟨",
      ),
      example(
        "Rockillion #10 · 840 m\n⬛🟨⬛🟦⬛⬛⬛\nFirst to finish today\nUtopia Coliseum",
        840,
        "840 m\n⬛🟨⬛🟦⬛⬛⬛",
      ),
      example("Rockillion #10 · 0 m\n⬛⬛⬛⬛⬛⬛⬛\nMannfield", 0, "0 m\n⬛⬛⬛⬛⬛⬛⬛"),
    ],
    [
      "Rockillion Free Play · 2,830 m\n⬜🟨🟫🟦🟦💎🟫\nBetter than 70% of your Free Play runs\nFarmstead",
      "Rockillion #10",
      "Rockillion #10 · 9,999 m",
      "2,830 m",
      "Krillion #81 🦐\n415\n\n🦑🏮🫧🦑🫧🏮",
    ],
  ),
  card(
    "geographido.com/popuhunt",
    "Popuhunt",
    // Name the cities inside the day's circle in 90 seconds: the score is the
    // people living in them, higher wins. The site translates its share into
    // eight languages and groups the number in the player's locale. Only the
    // "today's" wording is read: archive days, member-only unlimited games and
    // Free Play (another page) say something else.
    String.raw`
  if (!/(?:today['’]s|dzisiejszej grze|im heutigen|au défi du jour de|en el reto de hoy de|nella sfida di oggi di|no desafio de hoje de|我在今天的) (?:Popuhunt(?!: Free)|人口猎人：火焰圈)/i.test(s)) return;
  const N = "(\\d{1,3}(?:[,. \\u00a0\\u202f]\\d{3})+|\\d+)";
  const n = get(new RegExp(N + " (?:people|Personen|personnes|personas|persone|pessoas|人)(?![a-z])", "i")) || get(new RegExp("Liczba osób: " + N, "i"));
  if (!n) return;
  const digits = n.replace(/\D/g, "");
  if (digits.length > 10) return;
  return result(Number(digits), digits.replace(/\B(?=(?:\d{3})+$)/g, ",") + " people");`,
    [
      example(
        "I got 43,636,909 people in today’s Popuhunt: Ring of Flames!\nhttps://geographido.com/popuhunt",
        43636909,
        "43,636,909 people",
      ),
      example(
        "I got 81,985,301 people in today’s Popuhunt: Ring of Flames! https://geographido.com/popuhunt",
        81985301,
        "81,985,301 people",
      ),
      // Produced by the site's own share code in its other languages.
      example(
        "Mój wynik w dzisiejszej grze Popuhunt: Ring of Flames to Liczba osób: 43\u00a0636\u00a0909! https://geographido.com/popuhunt",
        43636909,
        "43,636,909 people",
      ),
      example(
        "Ich habe 43.636.909 Personen im heutigen Popuhunt: Ring of Flames geschafft! https://geographido.com/popuhunt",
        43636909,
        "43,636,909 people",
      ),
      example(
        "J’ai fait 43\u202f636\u202f909 personnes au défi du jour de Popuhunt: Ring of Flames ! https://geographido.com/popuhunt",
        43636909,
        "43,636,909 people",
      ),
      example(
        "¡He conseguido 1234 personas en el reto de hoy de Popuhunt: Ring of Flames! https://geographido.com/popuhunt",
        1234,
        "1,234 people",
      ),
      example(
        "Ho fatto 43.636.909 persone nella sfida di oggi di Popuhunt: Ring of Flames! https://geographido.com/popuhunt",
        43636909,
        "43,636,909 people",
      ),
      example(
        "Fiz 1.234 pessoas no desafio de hoje de Popuhunt: Ring of Flames! https://geographido.com/popuhunt",
        1234,
        "1,234 people",
      ),
      example(
        "我在今天的 人口猎人：火焰圈 中得了 43,636,909 人！ https://geographido.com/popuhunt",
        43636909,
        "43,636,909 people",
      ),
      example(
        "I got 0 people in today’s Popuhunt: Ring of Flames! https://geographido.com/popuhunt",
        0,
        "0 people",
      ),
    ],
    [
      "I got 5,120,000 people in an unlimited game of Popuhunt: Ring of Flames! https://geographido.com/popuhunt",
      "I got 5,120,000 people in December 30’s Popuhunt: Ring of Flames! https://geographido.com/popuhunt",
      "I got 5,120,000 people in Popuhunt: Free Play! https://geographido.com/population-hunt",
      "Play Popuhunt: Ring of Flames with me! https://geographido.com/popuhunt",
      "I got 25 / 300 pts in today’s Yearth 2.0! \nRound scores (/100): 3 6 16\nhttps://geographido.com/yearth",
      "43,636,909 people",
    ],
  ),
  card(
    "geographido.com/yearth",
    "Yearth 2.0",
    // Date three globes from their borders, up to 100 points each, so at most
    // 300 and higher wins. Same share code, languages and "today's" rule as
    // Popuhunt above. Antique Yearth (out of 400) is another game on the site.
    String.raw`
  if (!/(?:today['’]s|dzisiejszej grze|im heutigen|au défi du jour de|en el reto de hoy de|nella sfida di oggi di|no desafio de hoje de|我在今天的) (?:Yearth|地球年代) 2\.0/i.test(s)) return;
  const n = get(/(?:^|[^\d.,])(\d{1,3}) \/ 300 (?:pts|pkt|Pkt|ptos|pt|分)/i);
  if (!n || +n > 300) return;
  const rounds = get(/^[^\d\n]+[(（]\/100[)）]: ((?:\d{1,3}|—)(?: (?:\d{1,3}|—)){2})[ \t]*$/mu);
  return result(+n, n + "/300", rounds && rounds.split(" ").join(" · "));`,
    [
      example(
        "I got 25 / 300 pts in today’s Yearth 2.0! \nRound scores (/100): 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      // Produced by the site's own share code in its other languages.
      example(
        "Mój wynik w dzisiejszej grze Yearth 2.0 to 25 / 300 pkt! \nWyniki rundy (/100): 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      example(
        "Ich habe 25 / 300 Pkt. im heutigen Yearth 2.0 geschafft! \nRundenergebnisse (/100): 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      example(
        "J’ai fait 25 / 300 pts au défi du jour de Yearth 2.0 ! \nScores de la manche (/100): 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      example(
        "¡He conseguido 25 / 300 ptos. en el reto de hoy de Yearth 2.0! \nPuntuaciones de la ronda (/100): 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      example(
        "Ho fatto 25 / 300 pt nella sfida di oggi di Yearth 2.0! \nPunteggi del turno (/100): 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      example(
        "Fiz 25 / 300 pts no desafio de hoje de Yearth 2.0! \nPontuações da rodada (/100): 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      example(
        "我在今天的 地球年代 2.0 中得了 25 / 300 分！ \n本轮得分（/100）: 3 6 16\nhttps://geographido.com/yearth",
        25,
        "25/300\n3 · 6 · 16",
      ),
      // No round line when the site has no record of the rounds.
      example(
        "I got 300 / 300 pts in today’s Yearth 2.0! https://geographido.com/yearth",
        300,
        "300/300",
      ),
    ],
    [
      "I got 210 / 300 pts in an unlimited game of Yearth 2.0! https://geographido.com/yearth",
      "I got 210 / 300 pts in December 30’s Yearth 2.0! https://geographido.com/yearth",
      "I got 210 / 400 pts in today’s Antique Yearth! https://geographido.com/antique-yearth",
      "Play Yearth 2.0 with me! https://geographido.com/yearth",
      "I got 301 / 300 pts in today’s Yearth 2.0!",
      "25 / 300",
    ],
  ),
  card(
    "pokedle.com/classic",
    "Pokedle",
    // Guess the day's Pokémon from how its type, color, habitat and so on compare:
    // the score is the number of guesses, lower wins, and there is no losing share.
    // This is the Classic mode: the site's four other daily modes, its Infinite
    // rounds and its leagues are other puzzles and stay unread. The site translates
    // the share into nine languages and writes the newest four guesses only.
    String.raw`
  const heads = [
    /I guessed the #\d+ classic hidden #Pokedle Pok\S+ (?:in (\d{1,4}) tries|FIRST TRY)/i,
    /das #\d+ klassische versteckte #Pokedle[ -]Pok\S+ (?:in (\d{1,4}) Versuchen )?erraten/i,
    /el modo cl\S+ #\d+ en #Pokedle Pok\S+ en (?:(\d{1,4}) intentos|el PRIMER INTENTO)/i,
    /caché #\d+ sur #Pokedle classique (?:en (\d{1,4}) essais|DU PREMIER COUP)/i,
    /il #\d+ Pok\S+ nascosto di #Pokedle Classico (?:in (\d{1,4}) tentativi|AL PRIMO TENTATIVO)/i,
    /#Pok[ée]dle #\d+ na categoria Clássico (?:em (\d{1,4}) tentativas|EM UMA TENTATIVA)/i,
    /(?:첫 번째|(\d{1,4}) 번의) 시도에서 #\d+ 클래식 숨겨진 #Pokedle/i,
    /(?:最初の|(\d{1,4}) 回の)試みで #\d+ のクラシック隠れ #Pokedle/i,
    /#\d+ קלאסי חבוי #Pokedle Pokemon (?:ב-(\d{1,4}) ניסיונות|FIRST)/i,
  ];
  const m = heads.map(re => s.match(re)).find(Boolean);
  if (!m) return;
  const n = m[1] ? Number(m[1]) : 1;
  if (n < 1) return;
  const t = s.match(/^Time to win: (\d{2,}):([0-5]\d)\.\d{3}[ \t]*$/m);
  const time = t && Number(t[1] + t[2]) > 0 && Number(t[1]) + ":" + t[2];
  return result(n, lines(/^[🟩🟧🟥⬜🟨🟦🟪]{7}$/u),
    [n > 4 && "+" + (n - 4) + " more", time].filter(Boolean).join(" · "));`,
    [
      example(
        "I guessed the #1387 classic hidden #Pokedle Pokémon in 9 tries! 🕵️🔎🔄\n\n🟩🟩🟩🟩🟩🟩🟩\n🟩🟩🟥🟥🟩🟩🟩\n🟩🟩🟩🟩🟩🟥🟩\n🟩🟩🟩🟩🟥🟥🟩\n\n+ 5 more guesses...\n\nTime to win: 02:32.345\nPlay at https://pokedle.com 🎮!",
        9,
        "🟩🟩🟩🟩🟩🟩🟩\n🟩🟩🟥🟥🟩🟩🟩\n🟩🟩🟩🟩🟩🟥🟩\n🟩🟩🟩🟩🟥🟥🟩\n+5 more · 2:32",
      ),
      example(
        "I guessed the #1388 classic hidden #Pokedle Pokémon in 4 tries! 🕵️🔎🔄\n\n🟩🟩🟩🟩🟩🟩🟩\n🟩🟩🟩🟩🟥🟥🟩\n🟥🟩🟥🟩🟧🟥🟥\n🟥🟥🟥🟩🟥🟧🟥\n\n\nTime to win: 02:29.531\nPlay at https://pokedle.com 🎮!",
        4,
        "🟩🟩🟩🟩🟩🟩🟩\n🟩🟩🟩🟩🟥🟥🟩\n🟥🟩🟥🟩🟧🟥🟥\n🟥🟥🟥🟩🟥🟧🟥\n2:29",
      ),
      // Built from the site's own share code: a first try has no time to measure,
      // and a setting swaps the grid for random colors.
      example(
        "I guessed the #1388 classic hidden #Pokedle Pokémon FIRST TRY 🏆🎲🃏✨\n\n🟩🟩🟩🟩🟩🟩🟩\n\n\nTime to win: 00:00.000\nPlay at https://pokedle.com 🎮!",
        1,
        "🟩🟩🟩🟩🟩🟩🟩",
      ),
      example(
        "I guessed the #1388 classic hidden #Pokedle Pokémon in 5 tries! 🕵️🔎🔄\n\n🟨🟨🟦🟦⬜⬜🟪\n🟨🟨🟦🟦⬜⬜🟪\n🟨🟦🟦🟦⬜🟪🟪\n🟨🟦🟦⬜⬜🟪🟪\n\n+ 1 more guess.\n\nTime to win: 61:05.020\nPlay at https://pokedle.com 🎮!",
        5,
        "🟨🟨🟦🟦⬜⬜🟪\n🟨🟨🟦🟦⬜⬜🟪\n🟨🟦🟦🟦⬜🟪🟪\n🟨🟦🟦⬜⬜🟪🟪\n+1 more · 61:05",
      ),
      // The other eight languages, with two or more guesses and with one.
      ...(
        [
          [
            "Ich habe das #1388 klassische versteckte #Pokedle-Pokémon in 2 Versuchen erraten! 🕵️🔎🔄",
            "Ich habe das #1388 klassische versteckte #Pokedle Pokémon erraten 🏆🎲🃏✨",
            "Spielen auf https://pokedle.com 🎮!",
          ],
          [
            "Adiviné el modo claśico #1388 en #Pokedle Pokémon en 2 intentos! 🕵️🔎🔄",
            "Adiviné el modo clásico #1388 en #Pokedle Pokémon en el PRIMER INTENTO 🏆🎲🃏✨",
            "Juega a https://pokedle.com 🎮!",
          ],
          [
            "J'ai deviné le Pokémon caché #1388 sur #Pokedle classique en 2 essais! 🕵️🔎🔄",
            "J'ai deviné le Pokémon caché #1388 sur #Pokedle classique DU PREMIER COUP 🏆🎲🃏✨",
            "Jouez sur https://pokedle.com 🎮!",
          ],
          [
            "Ho indovinato il #1388 Pokémon nascosto di #Pokedle Classico in 2 tentativi! 🕵️🔎🔄",
            "Ho indovinato il #1388 Pokémon nascosto di #Pokedle Classico AL PRIMO TENTATIVO 🏆🎲🃏✨",
            "Gioca a https://pokedle.com 🎮!",
          ],
          [
            "Eu adivinhei o Pokémon do #Pokédle #1388 na categoria Clássico em 2 tentativas! 🕵️🔎🔄",
            "Eu adivinhei o Pokémon do #Pokédle #1388 na categoria Clássico EM UMA TENTATIVA 🏆🎲🃏✨",
            "Jogue em https://pokedle.com 🎮!",
          ],
          [
            "나는 2 번의 시도에서 #1388 클래식 숨겨진 #Pokedle 포켓몬을 맞췄습니다! 🕵️🔎🔄",
            "나는 첫 번째 시도에서 #1388 클래식 숨겨진 #Pokedle 포켓몬을 맞췄습니다 🏆🎲🃏✨",
            "https://pokedle.com 에서 플레이하세요 🎮!",
          ],
          [
            "私は 2 回の試みで #1388 のクラシック隠れ #Pokedle ポケモンを当てました! 🕵️🔎🔄",
            "私は最初の試みで #1388 のクラシック隠れ #Pokedle ポケモンを当てました 🏆🎲🃏✨",
            "https://pokedle.com でプレイ 🎮!",
          ],
          [
            "אני מניח ש- #1388 קלאסי חבוי #Pokedle Pokemon ב-2 ניסיונות! 🕵️🔎🔄",
            "אני מניח ש- #1388 קלאסי חבוי #Pokedle Pokemon FIRST 🏆🎲🃏✨",
            "שחקו ב-https://pokedle.com!",
          ],
        ] as const
      ).flatMap(([tries, first, playAt]) => [
        example(
          `${tries}\n\n🟩🟩🟩🟩🟩🟩🟩\n🟥🟩🟧🟥🟩🟥🟩\n\n\nTime to win: 00:41.208\n${playAt}`,
          2,
          "🟩🟩🟩🟩🟩🟩🟩\n🟥🟩🟧🟥🟩🟥🟩\n0:41",
        ),
        example(
          `${first}\n\n🟩🟩🟩🟩🟩🟩🟩\n\n\nTime to win: 00:00.000\n${playAt}`,
          1,
          "🟩🟩🟩🟩🟩🟩🟩",
        ),
      ]),
    ],
    [
      "I guessed the #1388 silhouette hidden #Pokedle Pokémon in 3 tries! 👤🔍👀🌑\n\nPlay at https://pokedle.com 🎮!",
      "I guessed the #1388 flavortext hidden #Pokedle Pokémon FIRST TRY 📖✨👓🌟\n\nPlay at https://pokedle.com 🎮!",
      "J'ai deviné le Pokémon caché #1388 sur #Pokedle silhouette en 2 essais! 👤🔍👀🌑",
      "Pokedle Infinite (Classic): caught in 6 guesses!\n\nPlay at https://pokedle.com 🎮!",
      "🏆 I won today's Pokedle League in 5 guesses!\n\n🟨🟨🟦🟦⬜⬜🟪\n\nPlay at https://pokedle.com 🎮!",
      "#Pokedle #1388",
      "🟩🟩🟩🟩🟩🟩🟩",
      "9",
    ],
  ),
];
