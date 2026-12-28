// Booking requests (free). A customer picks an open time on the business's chat page and leaves a name and email. The
// owner gets an email with a private link to confirm, suggest another time or decline. Email only, no texting.
// Nothing is emailed to the address a customer typed until the owner acts, so the form cannot be used to mail strangers.
// Times are stored as the business's own wall-clock time ("2027-01-05T14:30") with its time zone.
import { logEmail } from "./email-log";
import { PHI_REFUSAL, looksLikePhi } from "./no-phi";

type Notify = (to: string, subject: string, html: string, text: string, replyTo?: string) => Promise<boolean>;
interface Env { DB: D1Database; }
export interface BookingBot { id: string; business: string; owner_email: string; }
export interface BookingSettings { enabled: boolean; days: number[]; opens: string; closes: string; tz: string; }
interface Booking { id: number; bot_id: string; owner_key: string; customer_key: string; name: string; email: string; note: string; slot: string; tz: string; status: string; created_at: string; }

const ORIGIN = "https://tello.live";
export const ZONES: Record<string, string> = {
  "America/Los_Angeles": "Pacific Time", "America/Denver": "Mountain Time", "America/Phoenix": "Arizona Time",
  "America/Chicago": "Central Time", "America/New_York": "Eastern Time", "America/Anchorage": "Alaska Time", "Pacific/Honolulu": "Hawaii Time",
};
const DEFAULTS: BookingSettings = { enabled: false, days: [1, 2, 3, 4, 5], opens: "09:00", closes: "17:00", tz: "America/Los_Angeles" };
const HORIZON_DAYS = 14, STEP = 30, LEAD_MINUTES = 60, PER_BOT_DAY = 20, PER_EMAIL_OPEN = 3;
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const key = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join(""); };

let ready: Promise<void> | null = null;
/** The shared database's schema is not applied by this Worker's deploy, so the tables create themselves on first use. */
export function ensureBookingTables(db: D1Database): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await db.prepare("CREATE TABLE IF NOT EXISTS biz_booking_settings (bot_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, days TEXT NOT NULL, opens TEXT NOT NULL, closes TEXT NOT NULL, tz TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
      await db.prepare("CREATE TABLE IF NOT EXISTS biz_bookings (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL, owner_key TEXT NOT NULL UNIQUE, customer_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT NOT NULL, note TEXT NOT NULL, slot TEXT NOT NULL, tz TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_biz_bookings_bot ON biz_bookings(bot_id, slot)").run();
    })().catch((err) => { ready = null; throw err; });
  }
  return ready;
}

export async function bookingSettings(env: Env, botId: string): Promise<BookingSettings> {
  await ensureBookingTables(env.DB);
  const r = await env.DB.prepare("SELECT enabled, days, opens, closes, tz FROM biz_booking_settings WHERE bot_id = ?").bind(botId).first<{ enabled: number; days: string; opens: string; closes: string; tz: string }>();
  if (!r) return { ...DEFAULTS };
  return { enabled: !!r.enabled, days: r.days.split(",").filter(Boolean).map(Number), opens: r.opens, closes: r.closes, tz: ZONES[r.tz] ? r.tz : DEFAULTS.tz };
}
export async function bookingOn(env: Env, botId: string): Promise<boolean> {
  try { return (await bookingSettings(env, botId)).enabled; } catch (err) { console.error("[booking]", err instanceof Error ? err.message : err); return false; }
}
/** Extra instruction for the chat while a business takes booking requests. */
export const BOOKING_PROMPT = `\n\nBOOKING: this business takes booking requests on this chat page. When the customer wants to book, schedule or make an appointment, tell them to tap "Book a time", pick a day and time, and leave their name and email. Do not collect the details in the chat instead. It is a request: the time is not booked until the business confirms it by email, so never say or imply that a time is booked or available.`;

const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** The business's wall-clock time at a moment, as "YYYY-MM-DDTHH:MM". */
export function wallClock(tz: string, at: number): string {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
const asUtc = (slot: string) => new Date(slot + ":00Z");
const fmt = (slot: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(asUtc(slot));
const dayLabel = (slot: string) => fmt(slot, { weekday: "long", month: "long", day: "numeric" });
const timeLabel = (slot: string) => fmt(slot, { hour: "numeric", minute: "2-digit" });
export const whenLabel = (slot: string, tz: string) => `${dayLabel(slot)} at ${timeLabel(slot)} (${ZONES[tz] || tz})`;

/** Open times for the next two weeks, leaving out confirmed times and times already offered to someone. */
export function openSlots(s: BookingSettings, taken: Set<string>, now = Date.now()): { date: string; label: string; times: { value: string; label: string }[] }[] {
  const earliest = wallClock(s.tz, now + LEAD_MINUTES * 60e3), today = wallClock(s.tz, now).slice(0, 10);
  const out: { date: string; label: string; times: { value: string; label: string }[] }[] = [];
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const d = new Date(Date.parse(today + "T00:00:00Z") + i * 86400e3);
    if (!s.days.includes(d.getUTCDay())) continue;
    const date = d.toISOString().slice(0, 10), times: { value: string; label: string }[] = [];
    for (let m = minutes(s.opens); m + STEP <= minutes(s.closes); m += STEP) {
      const value = `${date}T${hhmm(m)}`;
      if (value >= earliest && !taken.has(value)) times.push({ value, label: timeLabel(value) });
    }
    if (times.length) out.push({ date, label: dayLabel(date + "T12:00"), times });
  }
  return out;
}
async function takenSlots(env: Env, botId: string): Promise<Set<string>> {
  const { results } = await env.DB.prepare("SELECT slot FROM biz_bookings WHERE bot_id = ? AND status IN ('confirmed','suggested')").bind(botId).all<{ slot: string }>();
  return new Set(results.map((r) => r.slot));
}
const isOpen = (days: ReturnType<typeof openSlots>, slot: string) => days.some((d) => d.times.some((t) => t.value === slot));

async function send(env: Env, notify: Notify | undefined, botId: string, to: string, subject: string, lines: string[], link: { label: string; url: string } | null, replyTo: string): Promise<boolean> {
  const html = lines.map((l) => `<p>${esc(l)}</p>`).join("") + (link ? `<p><a href="${link.url}">${esc(link.label)}</a></p>` : "");
  const text = lines.join("\n\n") + (link ? `\n\n${link.label}: ${link.url}` : "");
  let ok = false;
  try { ok = !!(notify && await notify(to, subject, html, text, replyTo)); } catch (err) { console.error("[booking email]", err instanceof Error ? err.message : err); }
  await logEmail(env.DB, botId, "booking", ok);
  return ok;
}
const ownerUrl = (b: { owner_key: string }) => `${ORIGIN}/api/biz/booking/o/${b.owner_key}`;
const customerUrl = (b: { customer_key: string }) => `${ORIGIN}/api/biz/booking/c/${b.customer_key}`;

/** GET /api/public/bots/<id>/slots */
export async function handleSlots(env: Env, botId: string): Promise<Response> {
  const s = await bookingSettings(env, botId);
  if (!s.enabled) return json({ error: "This business is not taking booking requests here." }, 404);
  return json({ zone: ZONES[s.tz], days: openSlots(s, await takenSlots(env, botId)) });
}

/** POST /api/public/bots/<id>/book */
export async function handleBook(env: Env, bot: BookingBot, body: Record<string, unknown>, notify?: Notify): Promise<Response> {
  const s = await bookingSettings(env, bot.id);
  if (!s.enabled) return json({ error: "This business is not taking booking requests here." }, 404);
  const name = clean(body.name, 60), email = clean(body.email, 120).toLowerCase(), note = clean(body.note, 300), slot = clean(body.slot, 16);
  if (!name) return json({ error: "Please enter your name." }, 400);
  if (!EMAIL.test(email)) return json({ error: "Please enter a valid email. The business replies there." }, 400);
  if (looksLikePhi(name + " " + note)) return json({ error: PHI_REFUSAL }, 400);
  if (!isOpen(openSlots(s, await takenSlots(env, bot.id)), slot)) return json({ error: "That time is no longer open. Please pick another.", retry: true }, 409);
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const day = await env.DB.prepare("SELECT COUNT(*) AS n FROM biz_bookings WHERE bot_id = ? AND created_at > ?").bind(bot.id, since).first<{ n: number }>();
  if ((day?.n ?? 0) >= PER_BOT_DAY) return json({ error: "This business has received a lot of requests today. Please contact them directly." }, 429);
  const mine = await env.DB.prepare("SELECT slot FROM biz_bookings WHERE bot_id = ? AND email = ? AND status IN ('requested','suggested')").bind(bot.id, email).all<{ slot: string }>();
  if (mine.results.some((r) => r.slot === slot)) return json({ success: true, when: whenLabel(slot, s.tz) });
  if (mine.results.length >= PER_EMAIL_OPEN) return json({ error: "You already have requests waiting. The business will answer by email." }, 429);
  const b = { owner_key: key(), customer_key: key() }, now = new Date().toISOString(), when = whenLabel(slot, s.tz);
  await env.DB.prepare("INSERT INTO biz_bookings (bot_id, owner_key, customer_key, name, email, note, slot, tz, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?)")
    .bind(bot.id, b.owner_key, b.customer_key, name, email, note, slot, s.tz, now, now).run();
  await send(env, notify, bot.id, bot.owner_email, `Booking request: ${when}`,
    [`A customer asked ${bot.business} for a time.`, `When: ${when}`, `Name: ${name}`, `Email: ${email}`, ...(note ? [`Note: ${note}`] : []), "Nothing is booked until you answer. Keep this link private."],
    { label: "Confirm, suggest another time or decline", url: ownerUrl(b) }, email);
  return json({ success: true, when });
}

/** The owner's saved open days and hours, from the manage page. */
export async function saveBookingSettings(env: Env, botId: string, body: Record<string, unknown>): Promise<Response> {
  await ensureBookingTables(env.DB);
  const days = [...new Set((Array.isArray(body.days) ? body.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const opens = clean(body.opens, 5), closes = clean(body.closes, 5), tz = clean(body.tz, 40), enabled = !!body.enabled;
  const time = /^([01]\d|2[0-3]):(00|30)$/;
  if (!time.test(opens) || !time.test(closes) || minutes(closes) - minutes(opens) < STEP) return json({ error: "Choose an opening time and a later closing time." }, 400);
  if (!ZONES[tz]) return json({ error: "Choose your time zone." }, 400);
  if (enabled && !days.length) return json({ error: "Choose at least one open day." }, 400);
  await env.DB.prepare("INSERT INTO biz_booking_settings (bot_id, enabled, days, opens, closes, tz, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET enabled = excluded.enabled, days = excluded.days, opens = excluded.opens, closes = excluded.closes, tz = excluded.tz, updated_at = excluded.updated_at")
    .bind(botId, enabled ? 1 : 0, days.join(","), opens, closes, tz, new Date().toISOString()).run();
  return json({ success: true });
}

/** What the manage page shows: the settings and every request still ahead. */
export async function bookingSummary(env: Env, botId: string) {
  const settings = await bookingSettings(env, botId);
  const { results } = await env.DB.prepare("SELECT * FROM biz_bookings WHERE bot_id = ? AND status IN ('requested','suggested','confirmed') ORDER BY slot LIMIT 60").bind(botId).all<Booking>();
  const items = results.filter((b) => b.slot >= wallClock(b.tz, Date.now()))
    .map((b) => ({ name: b.name, email: b.email, note: b.note, status: b.status, when: whenLabel(b.slot, b.tz), url: ownerUrl(b) }));
  return { settings, items, zones: ZONES };
}

function page(title: string, body: string, status = 200): Response {
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>*{box-sizing:border-box;margin:0;padding:0}body{font:16px/1.55 system-ui,-apple-system,'Segoe UI',sans-serif;background:#050d24;color:#fff;padding:24px 16px}main{max-width:480px;margin:0 auto;background:#0d1c4d;border:1px solid #243579;border-radius:16px;padding:22px}h1{font-size:1.35rem;line-height:1.25;margin-bottom:12px}p{margin-bottom:10px;color:#c7cdea;overflow-wrap:anywhere}p b{color:#fff}form{margin-top:12px}select,button{font:inherit;width:100%;min-height:48px;border-radius:12px;padding:0 14px}select{background:#0a1740;color:#fff;border:1px solid #243579;margin-bottom:8px}button{border:0;background:#7ed99a;color:#07122e;font-weight:700;cursor:pointer}button.ghost{background:transparent;color:#fff;border:1px solid #4a5ca8}.msg{background:#12205a;border-radius:12px;padding:10px 14px;color:#fff}a{color:#7ed99a}</style></head>
<body><main>${body}</main></body></html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } });
}
const button = (action: string, label: string, ghost = false) => `<form method="post"><input type="hidden" name="action" value="${action}"><button${ghost ? ' class="ghost"' : ""}>${label}</button></form>`;
const MESSAGES: Record<string, string> = {
  confirmed: "Confirmed. The agreed time was emailed to both of you.",
  suggested: "Sent. The customer was emailed your new time.",
  declined: "Declined. The customer was told by email.",
  taken: "That time is already confirmed or offered to someone else. Suggest another time.",
  passed: "That time has passed. Pick another.",
  changed: "This request changed in the meantime. Its current state is below.",
  mailfail: "Saved, but an email did not go through. Please write to the other person yourself.",
};

/** Moves a booking from one of the given states, once; a second tap or a stale page changes nothing. */
async function move(env: Env, b: Booking, from: string[], status: string, slot = b.slot): Promise<boolean> {
  const holds = status === "confirmed" || status === "suggested";
  const r = await env.DB.prepare(`UPDATE biz_bookings SET status = ?, slot = ?, updated_at = ? WHERE id = ? AND slot = ? AND status IN (${from.map(() => "?").join(",")})`
    + (holds ? " AND NOT EXISTS (SELECT 1 FROM biz_bookings o WHERE o.bot_id = ? AND o.slot = ? AND o.id <> ? AND o.status IN ('confirmed','suggested'))" : ""))
    .bind(status, slot, new Date().toISOString(), b.id, b.slot, ...from, ...(holds ? [b.bot_id, slot, b.id] : [])).run();
  return !!r.meta.changes;
}

/** /api/biz/booking/o/<key> for the owner, /api/biz/booking/c/<key> for the customer. Links from email only open a page;
 *  every change needs a tap (POST), so a mail scanner that opens links cannot confirm anything. */
export async function handleBookingPage(request: Request, env: Env, url: URL, allow: () => Promise<boolean>, notify?: Notify): Promise<Response | null> {
  const m = url.pathname.match(/^\/api\/biz\/booking\/(o|c)\/([a-f0-9]{48})$/);
  if (!m) return null;
  await ensureBookingTables(env.DB);
  const owner = m[1] === "o";
  const b = await env.DB.prepare(`SELECT * FROM biz_bookings WHERE ${owner ? "owner_key" : "customer_key"} = ?`).bind(m[2]).first<Booking>();
  const bot = b && await env.DB.prepare("SELECT id, business, owner_email FROM biz_bots WHERE id = ?").bind(b.bot_id).first<BookingBot>();
  if (!b || !bot) return page("Booking not found", "<h1>This booking was not found.</h1><p>It may have been removed by the business.</p>", 404);
  const s = await bookingSettings(env, bot.id), when = whenLabel(b.slot, b.tz), past = b.slot < wallClock(b.tz, Date.now());
  // Times the owner can offer instead: their open times, not the one already asked for, not ones held by others.
  const offers = async () => { const taken = await takenSlots(env, bot.id); taken.add(b.slot); return openSlots({ ...s, tz: b.tz }, taken); };

  if (request.method === "POST") {
    if (!(await allow())) return page("Please wait", "<h1>Too many requests. Please wait a minute and try again.</h1>", 429);
    const form = await request.formData().catch(() => null), action = clean(form?.get("action"), 20);
    const done = (code: string) => new Response(null, { status: 303, headers: { Location: `${url.pathname}?m=${code}`, "Cache-Control": "no-store" } });
    const agreed = async (slot: string) => {
      const at = whenLabel(slot, b.tz);
      const one = await send(env, notify, bot.id, b.email, `Booked: ${bot.business}, ${at}`, [`Hello ${b.name},`, `Your time with ${bot.business} is confirmed.`, `When: ${at}`, "To change or cancel it, reply to this email."], null, bot.owner_email);
      const two = await send(env, notify, bot.id, bot.owner_email, `Booked: ${b.name}, ${at}`, [`Confirmed for ${bot.business}.`, `When: ${at}`, `Name: ${b.name}`, `Email: ${b.email}`, ...(b.note ? [`Note: ${b.note}`] : [])], { label: "View or cancel this booking", url: ownerUrl(b) }, b.email);
      return done(one && two ? "confirmed" : "mailfail");
    };
    if (owner && action === "confirm") {
      if (past) return done("passed");
      if (!(await move(env, b, ["requested"], "confirmed"))) return done((await takenSlots(env, bot.id)).has(b.slot) ? "taken" : "changed");
      return agreed(b.slot);
    }
    if (owner && action === "suggest") {
      const slot = clean(form?.get("slot"), 16);
      if (!isOpen(await offers(), slot)) return done("taken");
      if (!(await move(env, b, ["requested", "suggested"], "suggested", slot))) return done("changed");
      const ok = await send(env, notify, bot.id, b.email, `${bot.business} suggested another time`, [`Hello ${b.name},`, `${bot.business} cannot do ${when} and suggests another time.`, `New time: ${whenLabel(slot, b.tz)}`, "It is not booked until you accept."], { label: "Accept or decline this time", url: customerUrl(b) }, bot.owner_email);
      return done(ok ? "suggested" : "mailfail");
    }
    if (owner && action === "decline") {
      if (!(await move(env, b, ["requested", "suggested", "confirmed"], "declined"))) return done("changed");
      const ok = await send(env, notify, bot.id, b.email, `${bot.business}: ${when} is not booked`, [`Hello ${b.name},`, `${bot.business} cannot take the time you had for ${when}.`, "Reply to this email to arrange something else."], null, bot.owner_email);
      return done(ok ? "declined" : "mailfail");
    }
    if (!owner && action === "accept") {
      if (past) return done("passed");
      if (!(await move(env, b, ["suggested"], "confirmed"))) return done("changed");
      return agreed(b.slot);
    }
    if (!owner && action === "refuse") {
      if (!(await move(env, b, ["suggested"], "cancelled"))) return done("changed");
      await send(env, notify, bot.id, bot.owner_email, `${b.name} declined ${when}`, [`${b.name} (${b.email}) declined the time you suggested for ${bot.business}: ${when}.`, "Nothing is booked. Reply to this email to write to them."], null, b.email);
      return done("refused");
    }
    return done("changed");
  }

  const code = url.searchParams.get("m") || "";
  let note = !owner && code === "confirmed" ? "Confirmed. The time was emailed to you." : !owner && code === "refused" ? "Declined. The business was told." : MESSAGES[code] || "";
  if (!owner && code === "mailfail") note = "Saved, but an email did not go through. Please contact the business.";
  const banner = note ? `<p class="msg">${esc(note)}</p>` : "";
  const state = b.status === "requested" ? "Waiting for your answer" : b.status === "suggested" ? (owner ? "Waiting for the customer to accept your time" : "Suggested by the business")
    : b.status === "confirmed" ? "Confirmed" : b.status === "declined" ? "Not booked (declined)" : "Not booked (cancelled)";
  let body = `<h1>${esc(owner ? "Booking request" : bot.business)}</h1>${banner}<p><b>${esc(when)}</b></p><p>Status: <b>${esc(state)}</b></p>`;
  if (owner) {
    body += `<p>${esc(b.name)}<br><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></p>${b.note ? `<p>${esc(b.note)}</p>` : ""}`;
    if (b.status === "requested" && !past) body += button("confirm", "Confirm this time");
    if (b.status === "requested" || b.status === "suggested") {
      const days = await offers();
      if (days.length) body += `<form method="post"><input type="hidden" name="action" value="suggest"><select name="slot" aria-label="Another time">${days.map((d) => `<optgroup label="${esc(d.label)}">${d.times.map((t) => `<option value="${t.value}">${esc(fmt(t.value, { weekday: "short", month: "short", day: "numeric" }))}, ${esc(t.label)}</option>`).join("")}</optgroup>`).join("")}</select><button class="ghost">Suggest this time instead</button></form>`;
      body += button("decline", "Decline", true);
    }
    if (b.status === "confirmed" && !past) body += button("decline", "Cancel this booking and email the customer", true);
  } else if (b.status === "suggested" && !past) body += button("accept", "Accept this time") + button("refuse", "Decline", true);
  return page(owner ? "Booking request" : "Your booking", body);
}
