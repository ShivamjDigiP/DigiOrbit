// The grounding check: AI text may only contain numbers that are present in the facts it was given. Dates, ordinals and
// small spelled-out numbers are allowed. Text that judges people (scores, rankings, streaks, lines of code, "% of")
// also fails, so a model that ignores the rules is replaced by rule-built text.
export type Grounding = { ok: boolean; ungrounded: string[]; banned: string[] };

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const DAY_NUM = String.raw`(?:0?[1-9]|[12]\d|3[01])`;

// Parts of the text that are dates or ordinals; removed before numbers are looked for.
const EXEMPT: RegExp[] = [
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/g, // 2026-11-27
  /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, // 27/11/2026
  new RegExp(String.raw`\b${MONTH}\.?\s+${DAY_NUM}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b`, "gi"), // Nov 27, Nov 27th 2026 (a real day, 1 to 31)
  new RegExp(String.raw`\b${DAY_NUM}(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH}\b(?:,?\s+\d{4})?`, "gi"), // 27 Nov 2026
  new RegExp(String.raw`\b${MONTH}\.?\s+\d{4}\b`, "gi"), // Nov 2026
  /\b\d{1,2}(?:st|nd|rd|th)\b/gi, // ordinals: 1st, 22nd
  /\b\d{1,2}:\d{2}\b/g, // clock times
];

const SMALL_WORDS = new Set(["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]);
// Spelled numbers above ten must match a fact, like digits.
const WORD_VALUES: Record<string, number> = { eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000 };

// Number words that are not digits and not in the lists above: always ungrounded, except "dozen" when the facts hold 12.
const VAGUE_NUMBER_WORDS = new Set(["dozen", "dozens", "twice", "thrice", "double", "doubled", "doubling", "triple", "tripled", "half", "hundreds", "thousands", "millions", "billions", "couple", "score", "gross"]);

const BANNED =
  /\b(scores?|scored|scoring|ranks?|ranked|ranking|rankings|ratings?|rated|leaderboards?|streaks?|impact points|top performers?|best performers?|worst performers?|least active|most active|lines? of code|loc|underperform\w*|outperform\w*)\b|\d\s*%|\bpercent(?:age)?\b/i;

const NUM = /\d[\d,]*(?:\.\d+)?/g;
const toNum = (s: string) => Number(s.replace(/,/g, ""));

// Every number the facts carry as a NUMBER (or a string that is only a number). Digits inside titles, ids and links ("PR #482") are NOT
// stats and are never allowed, or a model could quote a number from a title as if it were a count.
export function factNumbers(facts: unknown): Set<number> {
  const out = new Set<number>();
  const add = (n: number) => {
    if (!Number.isFinite(n)) return;
    out.add(n);
    out.add(Math.round(n));
    out.add(Math.round(n * 10) / 10);
  };
  const walk = (v: unknown) => {
    if (typeof v === "number") add(v);
    else if (typeof v === "string") {
      if (/^\s*\d[\d,]*(?:\.\d+)?\s*$/.test(v)) add(toNum(v));
    }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(facts);
  return out;
}

// digits from other scripts (Arabic-Indic, fullwidth, ...) become ASCII digits, so they are checked like any number
function asciiDigits(s: string): string {
  return s.normalize("NFKC").replace(/\p{Nd}/gu, (ch) => {
    const cp = ch.codePointAt(0)!;
    let base = cp;
    while (/\p{Nd}/u.test(String.fromCodePoint(base - 1))) base--;
    return String((cp - base) % 10);
  });
}

export function checkGrounding(rawText: string, facts: unknown): Grounding {
  const text = asciiDigits(rawText);
  const allowed = factNumbers(facts);
  let rest = text;
  for (const re of EXEMPT) rest = rest.replace(re, " ");
  const ungrounded: string[] = [];
  for (const m of rest.match(NUM) ?? []) if (!allowed.has(toNum(m))) ungrounded.push(m);
  for (const w of rest.toLowerCase().match(/[a-z]+/g) ?? []) {
    const v = WORD_VALUES[w];
    if (v !== undefined && !SMALL_WORDS.has(w) && !allowed.has(v)) ungrounded.push(w);
    else if (VAGUE_NUMBER_WORDS.has(w) && !(w === "dozen" && allowed.has(12))) ungrounded.push(w);
  }
  const banned = text.match(new RegExp(BANNED, "gi")) ?? [];
  return { ok: ungrounded.length === 0 && banned.length === 0, ungrounded: [...new Set(ungrounded)], banned: [...new Set(banned.map((b) => b.toLowerCase()))] };
}
