// Tello cold email drafter (tello.live/outreach): POST /api/public/outreach-draft.
// DRAFT ONLY. Tello writes a first email and two follow-ups for the owner to send from their own mailbox to
// people they chose. Tello sends nothing, stores nothing and reads no lists. The compliance footer (sender,
// postal address, ad label, opt-out) is built here in code, never by the AI, so it cannot be left out or
// reworded away. Facts come only from the form. Same limiter, daily AI budget and No-PHI check as the landing maker.
import { textRun } from "./ai-text";
import { looksLikePhi, PHI_REFUSAL } from "./no-phi";

const MAX_BODY = 20000;
const hits = new Map<string, number[]>();
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const clean = (s: unknown, max: number) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const noEmoji = (s: string) => s.replace(/\p{Extended_Pictographic}\uFE0F?/gu, "");

function limited(ip: string): boolean {
  const now = Date.now(), list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (list.length >= 8) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list);
  if (hits.size > 500) for (const k of hits.keys()) { hits.delete(k); if (hits.size < 250) break; }
  return false;
}

const SYSTEM = `You write short, honest cold emails for small business owners. The owner will send them by hand from their own email to people they picked.
Return ONLY one JSON object, nothing before or after it, in exactly this shape:
{"emails":[{"subject":"","body":""},{"subject":"","body":""},{"subject":"","body":""}]}
Email 1 is the first message. Email 2 is a short follow-up for 4 days later. Email 3 is a last short follow-up for 8 days later.

Rules:
- Use ONLY facts the owner gave you. NEVER invent numbers, prices, years in business, results, customers, reviews, awards, licenses or claims. If a detail is missing, stay general.
- Write the body as plain short paragraphs. Start with "Hi [first name]," exactly like that. Do not write a closing line such as Thanks or Best, a signature, an address, an unsubscribe line or an opt-out line: those are added for you.
- Email 1: 70 to 120 words. Say who the owner is in one line, what they offer, why it may matter to this kind of customer, and one easy next step (a reply or a short call). One ask only.
- Emails 2 and 3: under 60 words each. New angle or a simple reminder. Never pretend the person replied, never guilt them.
- Subject lines: plain and honest, under 60 characters, matching what the email says. Never start with "Re:" or "Fwd:". No ALL CAPS, no exclamation marks, no emojis.
- Never claim to know the reader, to have spoken before, or to have seen their website, posts or news. Never say "as we discussed", "our call", "I saw your" or "I noticed your".
- No hype or pressure words: guarantee, risk-free, act now, limited time, urgent, free money. No health or medical claims.
- Match the tone the owner asked for (friendly or professional). Plain words.`;

function parseAi(out: { response: string }): any {
  const raw = String(out && out.response || "");
  const a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(raw.slice(a, b + 1)); } catch { return null; }
}

const BAD_CLAIM = /\b(as we (discussed|talked)|our (call|conversation|meeting)|i (saw|noticed|read|came across) your|guarantee[ds]?|risk[- ]free|act now|limited time|urgent(ly)?)\b/i;
const FOOTERISH = /\b(unsubscribe|opt[- ]out|opt out|no thanks|stop receiving|remove you|postal address|mailing address)\b/i;

/** Keep only sentences that are safe and grounded: no invented figures, links or claims, no footer text of the AI's own. */
export function cleanBody(raw: string, source: string): string {
  const src = source.toLowerCase();
  const paras = noEmoji(String(raw || "")).replace(/\r/g, "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of paras) {
    const kept: string[] = [];
    for (const s of p.split(/(?<=[.!?])\s+/)) {
      const t = s.trim(); if (!t) continue;
      if (BAD_CLAIM.test(t) || FOOTERISH.test(t)) continue;
      const nums = t.match(/[$€£]?\d[\d,.]*%?/g) || [];
      if (nums.some((n) => !src.includes(n.toLowerCase()))) continue;
      const links = t.match(/(?:https?:\/\/|www\.)\S+/gi) || [];
      if (links.some((l) => !src.includes(l.toLowerCase().replace(/[.,;!?)]+$/, "")))) continue;
      kept.push(t.replace(/!+/g, ".").replace(/\.\.+/g, "."));
    }
    if (kept.length) out.push(kept.join(" "));
  }
  // The footer adds the sign-off, so drop any closing line the AI wrote ("Thanks for your time,", "All the best,").
  while (out.length > 1 && /^(thanks|thank you|best|all the best|regards|kind regards|warm regards|cheers|sincerely|talk soon)\b[^.!?\n]{0,30},?$/i.test(out[out.length - 1])) out.pop();
  return out.join("\n\n").trim();
}

export function cleanSubject(raw: string): string {
  let s = noEmoji(clean(raw, 120)).replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").replace(/!+/g, "").trim();
  if (s === s.toUpperCase() && /[A-Z]{4,}/.test(s)) s = s.charAt(0) + s.slice(1).toLowerCase();
  return s.slice(0, 70);
}

/** The block every email carries. Built in code: sender, postal address, ad label, opt-out. */
export function footer(sender: string, business: string, address: string, replyTo: string): string {
  const who = sender && sender.toLowerCase() !== business.toLowerCase() ? sender + ", " + business : business;
  return "Thanks,\n" + (sender || business) + "\n\n--\n" + who + "\n" + address + "\n\nThis is an advertisement. If you would rather not get emails from me, reply \"no thanks\" (or write to " + replyTo + ") and I will stop right away.";
}

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;
/** A real postal address has a street number, letters and a ZIP or a state: enough to catch placeholders. */
export function plausibleAddress(a: string): boolean {
  return a.length >= 12 && /\d/.test(a) && /[a-z]{3}/i.test(a) && /(\b\d{5}(-\d{4})?\b|\b[A-Z]{2}\b)/.test(a) && !/\[|\]|your address|example/i.test(a);
}

async function post(request: Request, env: any): Promise<Response> {
  if (limited(request.headers.get("CF-Connecting-IP") || "x")) return json({ error: "Too many requests. Please wait a few minutes and try again." }, 429);
  let b: any;
  try { const raw = await request.text(); if (raw.length > MAX_BODY) return json({ error: "That is too long." }, 413); b = JSON.parse(raw); } catch { return json({ error: "Bad request." }, 400); }
  if (b && b.website) return json({ error: "Bad request." }, 400); // honeypot
  const f = {
    business: clean(b.business, 80), sender: clean(b.sender, 60), offer: clean(b.offer, 600), audience: clean(b.audience, 300),
    tone: b.tone === "professional" ? "professional" : "friendly", replyTo: clean(b.replyTo, 120), address: clean(b.address, 160),
  };
  if (!f.business || f.offer.length < 10 || f.audience.length < 4) return json({ error: "Add your business name, what you offer and who you want to reach." }, 400);
  if (!EMAIL.test(f.replyTo)) return json({ error: "Add the email address people should reply to." }, 400);
  if (!plausibleAddress(f.address)) return json({ error: "Add your real postal address (street, city, state, ZIP). The law requires one in every marketing email." }, 400);
  if (looksLikePhi([f.business, f.offer, f.audience].join(" "))) return json({ error: PHI_REFUSAL }, 400);
  if (!(env && env.AI)) return json({ error: "The AI helper is not switched on yet." }, 503);

  const source = [f.business, f.sender, f.offer, f.audience, f.replyTo].join(" ");
  const brief = "Business: " + f.business + "\nOffer: " + f.offer + "\nWho the owner wants to reach: " + f.audience + "\nTone: " + f.tone;
  let emails: { subject: string; body: string }[] = [];
  for (let attempt = 0; attempt < 2 && emails.length < 3; attempt++) {
    try {
      const out = await textRun(env, { messages: [{ role: "system", content: SYSTEM }, { role: "user", content: brief + (attempt ? "\n\nReturn only the JSON object, nothing else." : "") }], max_tokens: 1200, temperature: 0.5 }, 60_000);
      const parsed = parseAi(out);
      const list = parsed && Array.isArray(parsed.emails) ? parsed.emails : [];
      emails = list.slice(0, 3).map((e: any) => ({ subject: cleanSubject(e && e.subject), body: cleanBody(e && e.body, source) })).filter((e: any) => e.subject && e.body.length > 30);
    } catch (e: any) { console.error("outreach ai", e && e.message); }
  }
  if (emails.length < 3) return json({ error: "The AI helper did not give a usable draft just now. Please try again in a minute." }, 503);
  const foot = footer(f.sender, f.business, f.address, f.replyTo);
  const labels = ["First email", "Follow-up, about 4 days later", "Last follow-up, about 8 days later"];
  return json({ emails: emails.map((e, i) => ({ label: labels[i], subject: e.subject, body: (/^hi \[first name\]/i.test(e.body) ? e.body : "Hi [first name],\n\n" + e.body) + "\n\n" + foot })) });
}

export async function handleOutreachDraft(request: Request, env: any, url: URL): Promise<Response | null> {
  if (url.pathname !== "/api/public/outreach-draft") return null;
  if (request.method !== "POST") return json({ error: "Use POST." }, 405);
  return post(request, env);
}
