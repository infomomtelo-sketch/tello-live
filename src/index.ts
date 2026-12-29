/**
 * tello.live Worker. The front page is the Tello chat (public/hub.html); /api/public/tello-hub/* is its API.
 * Pages for /business, /make and the rest are ported one at a time (see README.md).
 */
import { type HubEnv } from "./tello-hub";
import { handleVideoMaker } from "./video-maker";
import { handleLandingMaker } from "./landing-maker";
import { handleOutreachDraft } from "./outreach-draft";
import { handleSiteBuilder } from "./site-builder";
import { handleVideoSharePost, handleVideoShareGet } from "./video-share";
import { handleVideoRequest } from "./video-request";
import { handleVideoPay } from "./video-pay";
import { handleBizBots, handleBotStripeEvent } from "./biz-bots";
import { ensureBuilderTables, renderSite, loadBuilderSite, withEmbed } from "./biz-site";
import { ensureAnyWebhook, handleStripeWebhook, type BillingEnv } from "./billing";
import { runGreenBriefings } from "./biz-green";
import { sendWeeklyStats } from "./biz-stats";
import { handleConnector } from "./connector";

interface Env extends HubEnv, BillingEnv {
  ASSETS: Fetcher;
  PHOTOS?: R2Bucket;
  CHAT_LIMITER?: RateLimit;
  RESEND_API_KEY?: string;
  EMAIL_FROM: string;
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const clientIp = (request: Request) => request.headers.get("CF-Connecting-IP") || "unknown";
/** True when the caller is under the limit. A missing binding (local dev) never blocks. */
async function underLimit(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  if (!limiter) return true;
  return (await limiter.limit({ key })).success;
}

async function sendEmail(env: Env, to: string, subject: string, html: string, text: string, replyTo?: string): Promise<boolean> {
  if (!env.RESEND_API_KEY) { console.warn("RESEND_API_KEY not set; email to " + to + " not sent"); return false; }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!res.ok) console.error("Resend " + res.status + ": " + (await res.text()));
  return res.ok;
}

/** Serves /media/* with Range support (Safari will not play video without it). */
async function handleMedia(request: Request, env: { ASSETS: Fetcher }, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith("/media/") || (request.method !== "GET" && request.method !== "HEAD")) return null;
  const res = await env.ASSETS.fetch(new Request(url.toString(), { method: "GET" }));
  if (!res.ok) return res;
  const type = res.headers.get("Content-Type") || "application/octet-stream";
  const body = await res.arrayBuffer();
  const size = body.byteLength;
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=86400" };
  const m = (request.headers.get("Range") || "").match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (m[1] === "" && m[2] === "")) return new Response(request.method === "HEAD" ? null : body, { headers: { ...headers, "Content-Length": String(size) } });
  let start: number, end: number;
  if (m[1] === "") { start = Math.max(0, size - parseInt(m[2])); end = size - 1; }
  else { start = parseInt(m[1]); end = m[2] === "" ? size - 1 : Math.min(parseInt(m[2]), size - 1); }
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  return new Response(request.method === "HEAD" ? null : body.slice(start, end + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) } });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const get = request.method === "GET" || request.method === "HEAD";

    if (url.protocol === "http:" && get && /(^|\.)tello\.live$/.test(url.hostname)) { url.protocol = "https:"; return Response.redirect(url.toString(), 301); }
    if (url.hostname === "www.tello.live" && get) { url.hostname = "tello.live"; return Response.redirect(url.toString(), 301); }
    if (get && (url.pathname === "/ask" || url.pathname === "/hub" || url.pathname === "/hub.html")) { url.pathname = "/"; return Response.redirect(url.toString(), 301); }
    if (url.pathname.startsWith("/media/")) { const m = await handleMedia(request, env, url); if (m) return m; }
    // Shared videos: /v/<key>.mp4 from R2, Range support (see video-share.ts).
    if (get && url.pathname.startsWith("/v/")) { const v = await handleVideoShareGet(request, env, url); if (v) return v; }
    // Business pages: the hosted chat for one business is /b/<id>, served by the same static page for every id.
    if (get && /^\/b\/[a-f0-9]{10}$/.test(url.pathname)) return env.ASSETS.fetch(new Request(new URL("/b", url).toString(), request));
    // Tello builder v1: the owner's one-page website, rendered from the same notes the chat answers from.
    const sitePage = url.pathname.match(/^\/s\/([a-f0-9]{10})(?:\/([a-z0-9][a-z0-9-]{0,40}\.(?:html|css))|\/images\/([a-z0-9][a-z0-9-]{0,30}\.(?:jpg|png)))?$/);
    if (get && sitePage) {
      // Builder-published multi-page site first; the notes one-pager is the fallback.
      const built = await loadBuilderSite(env.DB, sitePage[1]);
      if (built) {
        const head = request.method === "HEAD";
        if (sitePage[3]) {
          const data = built.pics[sitePage[3]];
          if (data) {
            const bytes = Uint8Array.from(atob(data.split(",")[1]), (c) => c.charCodeAt(0));
            return new Response(head ? null : bytes, { headers: { "Content-Type": data.startsWith("data:image/png") ? "image/png" : "image/jpeg", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
          }
        } else {
          const name = sitePage[2] || "index.html";
          const file = built.files[name];
          if (file) return new Response(head ? null : (name.endsWith(".css") ? file : withEmbed(file, sitePage[1])), { headers: { "Content-Type": name.endsWith(".css") ? "text/css; charset=utf-8" : "text/html; charset=utf-8", "Cache-Control": "public, max-age=60", "X-Content-Type-Options": "nosniff" } });
        }
        return new Response(head ? null : "Page not found. <a href=\"/s/" + sitePage[1] + "\">Back to the home page</a>", { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }
      try {
        await ensureBuilderTables(env.DB);
        const bot = await env.DB.prepare("SELECT b.id, b.business, b.site_url, b.facts, b.greeting, b.extra FROM biz_bots b JOIN biz_sites s ON s.bot_id = b.id WHERE b.id = ? AND s.published = 1").bind(sitePage[1]).first<any>();
        if (bot) return new Response(request.method === "HEAD" ? null : renderSite(bot), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=60", "X-Content-Type-Options": "nosniff" } });
      } catch (err) { console.error("[site]", err instanceof Error ? err.message : err); }
      return new Response(request.method === "HEAD" ? null : "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>Website not published — Tello</title></head><body style=\"margin:0;font:16px/1.55 system-ui,sans-serif;background:#faf8f4;color:#16181b\"><main style=\"max-width:560px;margin:0 auto;padding:48px 20px\"><h1 style=\"font-size:1.5rem\">This website is not published.</h1><p>The owner has not published it yet, or it was taken down. <a href=\"/\">Back to Tello</a></p></main></body></html>", { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
    }
    if (get && url.pathname === "/business.html") { url.pathname = "/business"; return Response.redirect(url.toString(), 301); }
    // The website builder inside tello.live is OwnSite's own page, served here so owners never leave tello.live.
    // The page is passed through untouched: its sign-in, chat and error messages are OwnSite's own.
    if (get && url.pathname === "/build") {
      try {
        const r = await fetch("https://ownsite.app/", { cf: { cacheTtl: 300, cacheEverything: true } } as RequestInit);
        if (r.ok) return new Response(request.method === "HEAD" ? null : r.body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Robots-Tag": "noindex" } });
        console.error("[build] ownsite.app answered " + r.status);
      } catch (err) { console.error("[build]", err instanceof Error ? err.message : err); }
      // Say so plainly instead of silently redirecting to ownsite.app: the owner can retry here, open the
      // builder there (same query, so a ?from=tello handoff survives), or go back. A silent redirect also
      // changes the builder's sign-in return address, which is picked from the hostname.
      const search = url.search.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
      const builder = "https://ownsite.app/" + search;
      const page = "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0, viewport-fit=cover\">"
        + "<title>Website builder unavailable — Tello</title><meta name=\"robots\" content=\"noindex\"></head>"
        + "<body style=\"margin:0;font:16px/1.55 system-ui,sans-serif;background:#faf8f4;color:#16181b\">"
        + "<main style=\"max-width:560px;margin:0 auto;padding:48px 20px calc(48px + env(safe-area-inset-bottom,0px))\">"
        + "<h1 style=\"font-size:1.5rem;margin:0 0 .6rem\">The website builder did not load.</h1>"
        + "<p style=\"margin:0 0 1.4rem\">It is powered by OwnSite, and OwnSite did not answer just now. Nothing was lost. Try again in a moment, or open the builder at ownsite.app.</p>"
        + "<p style=\"display:flex;flex-wrap:wrap;gap:.7rem;margin:0\">"
        + "<a href=\"/build" + search + "\" style=\"background:#ffd23f;color:#050505;font-weight:700;text-decoration:none;border-radius:999px;padding:.8rem 1.3rem\">Try again</a>"
        + "<a href=\"" + builder + "\" style=\"border:1px solid #c9c2b4;color:#16181b;font-weight:700;text-decoration:none;border-radius:999px;padding:.8rem 1.3rem\">Open ownsite.app</a>"
        + "<a href=\"/\" style=\"color:#5d636a;font-weight:600;text-decoration:none;padding:.8rem .4rem\">Back to Tello</a></p>"
        + "</main></body></html>";
      return new Response(request.method === "HEAD" ? null : page, { status: 502, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
    }
    // The chat is the front page.
    if (get && url.pathname === "/") return env.ASSETS.fetch(new Request(new URL("/hub", url).toString(), request));

    // The read-only connector for Claude: /mcp, its OAuth sign-in and discovery (connector.ts).
    try {
      const connector = await handleConnector(request, env, url, (key) => underLimit(env.CHAT_LIMITER, key),
        (to, subject, html, text) => sendEmail(env, to, subject, html, text, "support@tello.live"), (p) => ctx.waitUntil(p));
      if (connector) return connector;
    } catch (err) {
      console.error("[connector]", err instanceof Error ? err.message : err);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }

    if (url.pathname === "/api/stripe/webhook" && request.method === "POST") {
      try { return await handleStripeWebhook(request, env, (event) => handleBotStripeEvent(env, event)); }
      catch (err) { console.error("[stripe-webhook]", err instanceof Error ? err.message : err); return json({ error: "Webhook failed" }, 500); }
    }

    // Which keys and bindings this Worker has, without showing any of them. The deploy checks it after every deploy.
    if (url.pathname === "/api/health" && get) {
      let db = false;
      try { db = !!(await env.DB.prepare("SELECT 1 AS ok FROM biz_bots LIMIT 1").all()); } catch (err) { console.error("[health]", err instanceof Error ? err.message : err); }
      return json({ ok: db, db, ai: !!env.AI, photos: !!env.PHOTOS, anthropic: !!env.ANTHROPIC_API_KEY, email: !!env.RESEND_API_KEY, stripe: !!env.STRIPE_SECRET_KEY });
    }

    if (url.pathname.startsWith("/api/") || /^\/embed\//.test(url.pathname)) {
      const allow = () => underLimit(env.CHAT_LIMITER, "ip:" + clientIp(request));
      const notify = (to: string, subject: string, html: string, text: string, replyTo?: string) => sendEmail(env, to, subject, html, text, replyTo || "support@tello.live");
      try {
        // The hub chat (/api/public/tello-hub/*), business assistants (/api/public/bots*, /api/biz/*) and /embed/<id>.js.
        const biz = await handleBizBots(request, env, url, allow, notify);
        if (biz) return biz;
        const video = await handleVideoRequest(request, env, url, allow, notify);
        if (video) return video;
        const pay = await handleVideoPay(request, env, url, allow, notify);
        if (pay) return pay;
        const maker = await handleVideoMaker(request, env, url);
        if (maker) return maker;
        const landing = await handleLandingMaker(request, env, url);
        if (landing) return landing;
        const outreach = await handleOutreachDraft(request, env, url);
        if (outreach) return outreach;
        const siteb = await handleSiteBuilder(request, env, url);
        if (siteb) return siteb;
        const share = await handleVideoSharePost(request, env, url);
        if (share) return share;
      } catch (err) {
        console.error("[api]", err instanceof Error ? err.message : err);
        return json({ error: "Something went wrong. Please try again." }, 500);
      }
      return json({ error: "Not found." }, 404);
    }
    return env.ASSETS.fetch(request);
  },

  // Daily cron (wrangler.toml [triggers]): each Green Tello owner's morning briefing.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const notify = (to: string, subject: string, html: string, text: string, replyTo?: string) => sendEmail(env, to, subject, html, text, replyTo || "support@tello.live");
    // Stripe sends Green Tello plan changes to this Worker's own endpoint, created here once (or on the first checkout).
    ctx.waitUntil(ensureAnyWebhook(env, "https://tello.live").catch((err) => console.error("[stripe-webhook-setup]", err instanceof Error ? err.message : err)));
    ctx.waitUntil(runGreenBriefings(env, notify, "https://tello.live")
      .then((n) => console.log("[green-briefings] sent", n))
      .catch((err) => console.error("[green-briefings]", err instanceof Error ? err.message : err)));
    ctx.waitUntil(sendWeeklyStats(env, notify).catch((err) => console.error("[weekly-stats]", err instanceof Error ? err.message : err)));
  },
};
