// Tello builder v1: a one-page website rendered from the same notes the chat answers from.
// Deterministic template, no AI, no per-view cost. The owner can publish it at tello.live/s/<id>,
// unpublish or delete it, and download it as one plain HTML file they own (OwnSite promise:
// solo founders trapped by builders own their website back, no lock-in). All owner text is escaped.
export interface SiteBot {
  id: string; business: string; site_url: string; facts: string; greeting: string; extra: string;
}
const ORIGIN = "https://tello.live";
export const escHtml = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Only http(s) links from owner notes become links; anything else stays plain text. */
export function safeHttpUrl(raw: string): string {
  const t = String(raw || "").trim();
  if (!t || /[\s<>"']/.test(t)) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : "https://" + t);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch { return ""; }
}

export interface SiteSection { label: string; lines: string[]; }
const LABELS = ["What it is", "Services or products", "How to get started", "Prices and what is free", "Hours, area and contact", "Common questions"];
/** Groups the notes under their plain labels. Unlabeled lines go to About. Same notes feed chat + site. */
export function parseSections(facts: string, extra: string): SiteSection[] {
  const out: SiteSection[] = [];
  let cur: SiteSection = { label: "About", lines: [] };
  const push = () => { if (cur.lines.length) out.push(cur); };
  for (const raw of String(facts || "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z][A-Za-z ,/]{2,40}):\s*(.*)$/);
    const known = m && LABELS.find((l) => l.toLowerCase() === m[1].trim().toLowerCase());
    if (known) { push(); cur = { label: known === "What it is" ? "About" : known, lines: m![2] ? [m![2]] : [] }; }
    else cur.lines.push(line.replace(/^[-•*]\s*/, ""));
  }
  push();
  const ex = String(extra || "").split("\n").map((x) => x.trim()).filter(Boolean);
  if (ex.length) out.push({ label: "Good to know", lines: ex });
  // Merge duplicate About sections, keep order.
  const merged: SiteSection[] = [];
  for (const s of out) {
    const prev = merged.find((x) => x.label === s.label);
    if (prev) prev.lines.push(...s.lines); else merged.push({ label: s.label, lines: [...s.lines] });
  }
  return merged.slice(0, 8).map((s) => ({ label: s.label, lines: s.lines.slice(0, 24) }));
}

const linkify = (line: string) => escHtml(line).replace(/(https?:\/\/[^\s<]+)/g, (u) => {
  const href = safeHttpUrl(u.replace(/[.,;:!?)]$/, ""));
  return href ? `<a href="${escHtml(href)}" rel="noopener">${escHtml(u)}</a>` : u;
});

/** The whole one-page site as a single self-contained HTML file. Embed script included, so the
 *  downloaded file keeps its Tello chat wherever the owner hosts it. */
export function renderSite(bot: SiteBot): string {
  const name = escHtml(bot.business || "Our business");
  const sections = parseSections(bot.facts, bot.extra);
  const site = safeHttpUrl(bot.site_url);
  const desc = escHtml((sections[0]?.lines[0] || bot.greeting || "").slice(0, 160));
  const body = sections.length
    ? sections.map((s) => `<section><h2>${escHtml(s.label)}</h2>${s.lines.map((l) => `<p>${linkify(l)}</p>`).join("")}</section>`).join("\n")
    : `<section><h2>About</h2><p>${escHtml(bot.greeting || "Ask Tello below and we will help.")}</p></section>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>${name}</title>
<meta name="description" content="${desc}">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font:16px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;background:#faf8f4;color:#16181b}
main{max-width:720px;margin:0 auto;padding:2.4rem 1.1rem 6rem}
h1{font-size:clamp(2rem,6vw,3rem);line-height:1.08;letter-spacing:-.02em;margin-bottom:.6rem}
.lede{color:#5d636a;font-size:1.08rem;margin-bottom:1.6rem}
section{background:#fff;border:1px solid #e4dfd6;border-radius:16px;padding:1.2rem 1.3rem;margin-top:1rem}
h2{font-size:1.15rem;margin-bottom:.5rem}
p+p{margin-top:.45rem}
a{color:#7a5800}
.door{display:inline-flex;margin-top:1.2rem;background:#ffd23f;color:#1a1400;font-weight:700;text-decoration:none;border-radius:999px;padding:.85rem 1.4rem}
footer{max-width:720px;margin:0 auto;padding:0 1.1rem 2rem;color:#5d636a;font-size:.85rem}
</style>
</head>
<body>
<main>
<h1>${name}</h1>
<p class="lede">${escHtml(bot.greeting || "Hi! Ask Tello anything about us.")}</p>
${body}
<p><a class="door" href="${ORIGIN}/b/${bot.id}">Chat with us</a></p>
${site ? `<p style="margin-top:.8rem"><a href="${escHtml(site)}" rel="noopener">Visit our website</a></p>` : ""}
</main>
<footer>${name} &middot; Chat by <a href="${ORIGIN}/business" rel="noopener">Tello</a>, an AI assistant. It can be wrong; the business confirms quotes, dates and prices.</footer>
<script src="${ORIGIN}/embed/${bot.id}.js" async></script>
</body>
</html>
`;
}

let tablesReady: Promise<void> | null = null;
/** The shared database schema is applied by the ec-rental deploy, so builder tables create
 *  themselves on first use (CREATE IF NOT EXISTS, safe every call, cached per isolate). */
export function ensureBuilderTables(db: D1Database): Promise<void> {
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.prepare("CREATE TABLE IF NOT EXISTS biz_sites (bot_id TEXT PRIMARY KEY, published INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
      try { await db.prepare("ALTER TABLE biz_sites ADD COLUMN files_json TEXT").run(); } catch { /* column already there */ }
      await db.prepare("CREATE TABLE IF NOT EXISTS biz_unanswered (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL, question TEXT NOT NULL, created_at TEXT NOT NULL)").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_biz_unanswered_bot ON biz_unanswered(bot_id, id)").run();
    })().catch((err) => { tablesReady = null; throw err; });
  }
  return tablesReady;
}

export interface SiteState { built?: boolean; exists: boolean; published: boolean; url: string; }
export async function siteState(db: D1Database, botId: string): Promise<SiteState> {
  try {
    await ensureBuilderTables(db);
    const r = await db.prepare("SELECT published, files_json IS NOT NULL AS built FROM biz_sites WHERE bot_id = ?").bind(botId).first<{ published: number; built: number }>();
    return { exists: !!r, published: !!r?.published, built: !!r?.built, url: `${ORIGIN}/s/${botId}` };
  } catch (err) {
    console.error("[biz-site state]", err instanceof Error ? err.message : err);
    return { exists: false, published: false, url: `${ORIGIN}/s/${botId}` };
  }
}

/** Builder publish (Phase 1, 2026-12-27): the multi-page site the owner built in /builder,
 *  stored as sanitized files and served at /s/<bot-id>[/<page>] with the chat embed injected. */
export interface BuilderFiles { files: Record<string, string>; pics: Record<string, string>; }
export async function saveBuilderSite(db: D1Database, botId: string, data: BuilderFiles): Promise<void> {
  await ensureBuilderTables(db);
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO biz_sites (bot_id, published, files_json, created_at, updated_at) VALUES (?, 1, ?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET published = 1, files_json = excluded.files_json, updated_at = excluded.updated_at")
    .bind(botId, JSON.stringify(data), now, now).run();
}
export async function loadBuilderSite(db: D1Database, botId: string): Promise<BuilderFiles | null> {
  try {
    await ensureBuilderTables(db);
    const r = await db.prepare("SELECT files_json FROM biz_sites WHERE bot_id = ? AND published = 1").bind(botId).first<{ files_json: string | null }>();
    if (!r?.files_json) return null;
    const d = JSON.parse(r.files_json);
    if (!d || typeof d.files !== "object" || !d.files["index.html"]) return null;
    return { files: d.files, pics: d.pics || {} };
  } catch (err) { console.error("[builder-site load]", err instanceof Error ? err.message : err); return null; }
}
/** One line before </body>: the owner's Tello chat on every published page. */
export function withEmbed(html: string, botId: string): string {
  if (html.includes(`/embed/${botId}.js`)) return html;
  const tag = `<script src="${ORIGIN}/embed/${botId}.js" async></script>`;
  return html.includes("</body>") ? html.replace("</body>", tag + "</body>") : html + tag;
}
