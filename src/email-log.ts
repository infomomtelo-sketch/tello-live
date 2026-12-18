// Owner-email delivery log: a failed lead/setup/briefing email must never vanish silently.
// Rows are written for every owner-facing send; the manage page Today briefing surfaces recent failures.
export async function ensureEmailLog(db: D1Database): Promise<void> {
  await db.prepare("CREATE TABLE IF NOT EXISTS biz_email_log (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL, kind TEXT NOT NULL, ok INTEGER NOT NULL, created_at TEXT NOT NULL)").run();
}
export async function logEmail(db: D1Database, botId: string, kind: string, ok: boolean): Promise<void> {
  try {
    await ensureEmailLog(db);
    await db.prepare("INSERT INTO biz_email_log (bot_id, kind, ok, created_at) VALUES (?, ?, ?, ?)").bind(botId, kind, ok ? 1 : 0, new Date().toISOString()).run();
  } catch (err) { console.error("[email-log]", kind, err instanceof Error ? err.message : err); }
}
export async function recentEmailFailures(db: D1Database, botId: string): Promise<{ kind: string; created_at: string }[]> {
  try {
    await ensureEmailLog(db);
    const since = new Date(Date.now() - 7 * 86400e3).toISOString();
    return (await db.prepare("SELECT kind, created_at FROM biz_email_log WHERE bot_id = ? AND ok = 0 AND created_at > ? ORDER BY id DESC LIMIT 10").bind(botId, since).all<{ kind: string; created_at: string }>()).results || [];
  } catch { return []; }
}
