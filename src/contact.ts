// A lead's contact is whatever the customer left: an email, a phone number, or both ("a@x.com / 559-555-0100").
// These read the parts back out, so a reply or a review request still goes to the email when a phone is there too.

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** The email address inside a lead's contact, or "" when there is none. Whole words only, so an address is never cut short. */
export function emailOf(contact: string): string {
  return String(contact || "").split(/[\s,;:<>()\/]+/).map((w) => w.replace(/[.!?]+$/, "")).find((w) => EMAIL.test(w)) || "";
}

// Words that show a phrase is part of a sentence, not a person's name.
const NOT_NAME = new Set(("a about am an and any appointment are as at available be book booking but by call can cell contact could day do does email " +
  "evening for free from get good great has have hello help here hey hi how i if i'm in info interested is it it's just like looking me mobile " +
  "morning my name need no noon not number of ok okay on or our phone please price quote reach send so sure text thank thanks that the there " +
  "this time to today tomorrow tonight want was we what when where who will with would yeah yes you your " +
  "monday tuesday wednesday thursday friday saturday sunday afternoon week weekend next").split(" "));

const WORD = /^\p{L}[\p{L}'’.-]*$/u;
/** 1 to 3 words that can be a name, or "". `strict` also needs a capital first letter. */
function asName(text: string, strict: boolean): string {
  const words: string[] = [];
  for (const w of text.trim().split(/\s+/)) {
    const bare = w.replace(/\.+$/, "");
    if (!WORD.test(w) || NOT_NAME.has(bare.toLowerCase()) || words.length === 3) break;
    if (strict && !words.length && !/^\p{Lu}/u.test(w)) return "";
    words.push(bare);
  }
  return words.join(" ").slice(0, 60);
}

/** The customer's name, only when they clearly gave it. An empty name is better than part of their question saved as one.
 *  `msgs` is the whole chat. */
export function nameFrom(msgs: { role: string; content: string }[]): string {
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role !== "user") continue;
    const text = msgs[i].content;
    // "My name is ann", "Name: Ann", and, with a capital only, "I'm Ann" / "This is Ann" (not "I'm interested").
    const said = text.match(/\b(?:my name is|my name's|name is|name\s*:)\s*([^,;\n\d@]+)/i);
    if (said) { const n = asName(said[1], false); if (n) return n; }
    const intro = text.match(/\b(?:[Ii] am|[Ii]'m|[Ii]’m|[Tt]his is)\s+([^,;.\n\d@]+)/);
    if (intro) { const n = asName(intro[1], true); if (n) return n; }
    // A message that is just a name beside the contact details ("Ann, ann@x.com"), or the answer to "what is your name?".
    const hasContact = /@|\d{3}[\s.-]?\d{4}/.test(text);
    const asked = msgs[i - 1]?.role === "assistant" && /\bname\b/i.test(msgs[i - 1].content);
    if (!hasContact && !asked) continue;
    const parts = text
      .replace(/[^\s,;]+@[^\s,;]+/g, ",")
      .replace(/\+?\d[\d\s().-]{5,}\d/g, ",")
      .replace(/\b(?:(?:my )?(?:number|email|phone|cell)(?: is)?|(?:call|text|email|reach) me(?: at| on)?|here|thank you|thanks|please|and|or|at)\b/gi, ",")
      .split(/[,;:!?()\/|\n]+|\s-\s|\.\s|\.$/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 1 && parts[0].split(/\s+/).length <= 3 && asName(parts[0], true) === parts[0].replace(/\.+$/, "")) return asName(parts[0], true);
  }
  return "";
}
