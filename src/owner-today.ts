// What needs a business owner today: customers waiting for a reply, booking requests to answer, and questions Tello could not
// answer. The morning email and the briefing on the owner's private page both read from here, so they always agree.
import { bookingSummary, ensureBookingTables } from "./booking";
import { ensureBuilderTables } from "./biz-site";
import { scrubPhiText } from "./no-phi";

export interface WaitingLead { id: number; name: string; contact: string; message: string; created_at: string }

const one = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** The customer's own last line of a lead, short, with anything that looks like health details removed. */
export function snippetOf(message: string): string {
  const lines = message.split("\n"), cust = lines.filter((x) => x.startsWith("Customer: ")).pop();
  return one(scrubPhiText(cust ? cust.slice(10) : message.replace(/^Message to the team:\s*/, "")), 140);
}

/** Phone numbers and email addresses are shown on screen but never read aloud or sent to the voice service. */
export function withoutContacts(s: string): string {
  return s.replace(/[^\s@,]+@[^\s@,]+\.[a-z]{2,}/gi, "their email")
    .replace(/(\+?1[\s.-]?)?(\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b|\b\d{3}[\s.-]\d{4}\b/g, "their number");
}

export async function ensureNeedsTables(db: D1Database): Promise<void> {
  await ensureBookingTables(db);
  await ensureBuilderTables(db);
}

export async function ownerNeeds(db: D1Database, botId: string, now = Date.now()) {
  const leads = (await db.prepare("SELECT l.id, l.name, l.contact, l.message, l.created_at FROM biz_leads l LEFT JOIN biz_lead_done d ON d.lead_id = l.id WHERE l.bot_id = ? AND d.lead_id IS NULL ORDER BY l.id DESC LIMIT 20").bind(botId).all<WaitingLead>()).results;
  let bookings: { name: string; when: string; url: string }[] = [];
  try { bookings = (await bookingSummary({ DB: db } as never, botId)).items.filter((b) => b.status === "requested"); }
  catch (err) { console.error("[owner-today bookings]", err instanceof Error ? err.message : err); }
  // Only the last week's questions, so an old one the owner has left alone does not bring an email every morning.
  let questions: string[] = [];
  try {
    await ensureBuilderTables(db);
    questions = (await db.prepare("SELECT question FROM biz_unanswered WHERE bot_id = ? AND created_at > ? ORDER BY id DESC LIMIT 20").bind(botId, new Date(now - 7 * 86400e3).toISOString()).all<{ question: string }>()).results.map((r) => one(r.question, 160));
  } catch (err) { console.error("[owner-today questions]", err instanceof Error ? err.message : err); }
  return { leads, bookings, questions };
}
