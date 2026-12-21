// Website builder: what happens to the files the AI writes before the person ever sees them.
// The AI writes free HTML and CSS, so nothing it writes is trusted:
//  1. Only an allow-list of tags and attributes survives. No scripts, forms, iframes, inline SVG, event handlers,
//     meta refresh, external files, fonts or trackers.
//  2. Links are limited to the site's own pages, #anchors, tel:, mailto: and a few https links that come from the
//     person's own words or page. Pictures only from the pictures the person attached (images/<name>).
//  3. Every phone, email, street address, price, percentage, year, opening time and rating that appears in the text
//     must also appear in what the person gave us (their words, a pasted brief, the page they linked). If it does
//     not, it is replaced with a [bracket] for the owner to fill in.
import { emailGrounded, numbersGrounded, phoneGrounded } from "./landing-render";

export const FILE_RE = /^[a-z0-9][a-z0-9-]{0,40}\.(html|css)$/;
export const IMAGE_RE = /^[a-z0-9][a-z0-9-]{0,30}\.(jpg|png)$/;
export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 60000;

export interface SanitizeCtx {
  /** Everything the person gave us: their words, a pasted brief, text of the page they linked. */
  facts: string;
  /** Names of the .html/.css files in the final site, to check page links. */
  files: Set<string>;
  /** Names of the pictures the person attached. */
  images: Set<string>;
}

const TAGS = new Set(("html head body title meta link style header nav main section article aside footer div span p a ul ol li " +
  "h1 h2 h3 h4 h5 h6 img figure figcaption strong em b i u s small br hr blockquote address table thead tbody tfoot tr th td caption " +
  "dl dt dd details summary q cite abbr time mark sub sup").split(" "));
const VOID = new Set(["meta", "link", "img", "br", "hr"]);
// Tags whose whole content is dropped, not just the tag.
const DROP_WITH_CONTENT = new Set(["script", "noscript", "template", "iframe", "object", "embed", "svg", "math", "audio", "video", "canvas", "textarea", "select", "head-script"]);
const GLOBAL_ATTRS = new Set(["class", "id", "lang", "title", "role", "dir", "style", "aria-label", "aria-labelledby", "aria-describedby", "aria-hidden", "aria-current"]);
const TAG_ATTRS: Record<string, string[]> = {
  a: ["href"], img: ["src", "alt", "width", "height", "loading"], meta: ["charset", "name", "content"], link: ["rel", "href"],
  td: ["colspan", "rowspan", "scope"], th: ["colspan", "rowspan", "scope"], time: ["datetime"], ol: ["start", "type"], details: ["open"], html: ["lang"],
};
const TEXT_ATTRS = new Set(["alt", "title", "content", "aria-label"]);
const MAPS_HOSTS = new Set(["maps.google.com", "www.google.com", "google.com", "maps.apple.com", "goo.gl", "maps.app.goo.gl"]);

const esc = (s: string) => s.replace(/&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

// ───────── facts the text may state ─────────
const compact = (s: string) => s.toLowerCase().replace(/[\s,]/g, "");
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const STREET = /\b\d{1,5}\s+(?:[NSEW]\.?\s+)?[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)*\s+(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Ln|Lane|Way|Ct|Court|Pkwy|Parkway|Hwy|Highway|Pl|Place|Cir|Circle)\b\.?/g;
const CLAIM = /\$\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?\s?%|\b\d+\+?\s?(?:years?|yrs?)\b|\b(?:since|est\.?|established|founded(?: in)?)\s+(?:19|20)\d\d\b|\b\d{1,2}(?::\d{2})?\s?(?:am|pm|a\.m\.|p\.m\.)(?!\w)|\b(?:[1-5]|five)[- ]stars?\b|\b\d(?:\.\d)?\s?\/\s?5\b|[★⭐]/gi;
// A year after a copyright sign is not a claim about the business.
const COPYRIGHT_YEAR = /(?:©|&copy;|copyright)\s*(?:19|20)\d\d/gi;

export function groundText(text: string, facts: string): string {
  if (!text) return text;
  const held: string[] = [];
  let t = text.replace(COPYRIGHT_YEAR, (m) => { held.push(m); return "\u0001" + (held.length - 1) + "\u0002"; });
  t = t.replace(EMAIL, (m) => (emailGrounded(m, facts) ? m : "[Add your email]"));
  t = t.replace(PHONE, (m) => (phoneGrounded(m, facts) ? m : "[Add your phone number]"));
  t = t.replace(STREET, (m) => (compact(facts).includes(compact(m.replace(/\.$/, ""))) ? m : "[Add your address]"));
  const src = compact(facts);
  t = t.replace(CLAIM, (m) => {
    if (/[★⭐]/.test(m)) return "";
    if (/(?:am|pm|a\.m\.|p\.m\.)$/i.test(m)) return timeOk(m, src) ? m : "[Add detail]";
    if (/star|\/\s?5/i.test(m)) return src.includes(compact(m)) ? m : "[Add detail]";
    return numbersGrounded(m, facts) ? m : "[Add detail]";
  });
  return t.replace(/\u0001(\d+)\u0002/g, (_, i) => held[+i]);
}
// Times like "9am" are not covered by numbersGrounded, so check them here.
function timeOk(m: string, src: string): boolean {
  if (!/(?:am|pm|a\.m\.|p\.m\.)$/i.test(m)) return true;
  const mm = m.toLowerCase().replace(/\s/g, "").replace(/\./g, "");
  const hour = mm.replace(/(am|pm)$/, "");
  const ap = mm.slice(-2);
  const s2 = src.replace(/\./g, "");
  return s2.includes(mm) || new RegExp("(^|[^0-9])" + hour.replace(":", ":?") + "(?:[:.]00)?" + ap).test(s2);
}

// ───────── CSS ─────────
export function sanitizeCss(css: string, ctx: Pick<SanitizeCtx, "images">): string {
  let c = String(css || "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/<\/?[a-z!][^>]*>?/gi, "").replace(/</g, "");
  c = c.replace(/@import[^;]*;?/gi, "").replace(/@charset[^;]*;?/gi, "").replace(/@namespace[^;]*;?/gi, "");
  // @font-face loads files from elsewhere
  c = c.replace(/@font-face\s*\{[^}]*\}/gi, "");
  c = c.replace(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi, (_m, _q, u: string) => {
    const m = /^images\/([a-z0-9-]+\.(?:jpg|png))$/.exec(u.trim());
    return m && ctx.images.has(m[1]) ? 'url("images/' + m[1] + '")' : "none";
  });
  // whole declarations that can run code or pull files
  c = c.replace(/[^;{}]*(?:expression\s*\(|behavior\s*:|-moz-binding|javascript:|vbscript:|image-set\s*\(|element\s*\()[^;}]*;?/gi, "");
  return c.trim().slice(0, MAX_FILE_BYTES);
}

// ───────── HTML ─────────
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[!?][^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function safeUrl(tag: string, attr: string, raw: string, ctx: SanitizeCtx): string | null {
  const v = raw.trim();
  if (!v || /[\u0000-\u001f\u007f\s]/.test(v)) return null;
  if (tag === "img" && attr === "src") {
    const m = /^images\/([a-z0-9-]+\.(?:jpg|png))$/.exec(v);
    return m && ctx.images.has(m[1]) ? v : null;
  }
  if (tag === "link") { const m = /^(?:images\/)?([a-z0-9-]+\.(?:css|jpg|png))$/.exec(v); return m && (ctx.files.has(m[1]) || (v.startsWith("images/") && ctx.images.has(m[1]))) ? v : null; }
  // tag === "a"
  if (v.startsWith("#")) return /^#[A-Za-z0-9_-]*$/.test(v) ? v : null;
  if (/^tel:/i.test(v)) { const num = v.slice(4); return /^\+?[\d().-]{7,20}$/.test(num) && phoneGrounded(num, ctx.facts) ? "tel:" + num : null; }
  if (/^mailto:/i.test(v)) { const em = v.slice(7).split("?")[0]; return emailGrounded(em, ctx.facts) ? "mailto:" + em : null; }
  const page = /^([a-z0-9-]+\.html)(#[A-Za-z0-9_-]*)?$/.exec(v);
  if (page) return ctx.files.has(page[1]) ? v : null;
  const ext = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[^\s"'<>]*)?$/i.exec(v);
  if (ext) {
    const host = ext[1].toLowerCase(), bare = host.replace(/^www\./, "");
    const f = ctx.facts.toLowerCase();
    if (f.includes(bare)) return v;
    if (MAPS_HOSTS.has(host) && /\/maps|[?&]q=|^\/\?q=|maps\.apple|goo\.gl/i.test((ext[2] || "/") + host)) return v;
  }
  return null;
}

/** Cleans one HTML page. Anything not on the allow-list is removed; every fact in the text is checked. */
export function sanitizeHtml(html: string, ctx: SanitizeCtx): string {
  const src = String(html || "").slice(0, MAX_FILE_BYTES * 2);
  let out = "", last = 0, m: RegExpExecArray | null;
  TOKEN.lastIndex = 0;
  const text = (s: string) => { if (s) out += esc(groundText(unesc(s), ctx.facts)); };
  while ((m = TOKEN.exec(src))) {
    text(src.slice(last, m.index));
    last = TOKEN.lastIndex;
    if (!m[2]) continue; // comment, doctype, CDATA, processing instruction
    const closing = m[1] === "/", name = m[2].toLowerCase();
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing) { const end = new RegExp("</" + name + "\\s*>", "i"); const rest = src.slice(last); const e = end.exec(rest); last = e ? last + e.index + e[0].length : src.length; TOKEN.lastIndex = last; }
      continue;
    }
    if (name === "style") {
      if (closing) continue;
      const rest = src.slice(last), e = /<\/style\s*>/i.exec(rest), body = e ? rest.slice(0, e.index) : rest;
      last = e ? last + e.index + e[0].length : src.length; TOKEN.lastIndex = last;
      out += "<style>" + sanitizeCss(body, ctx) + "</style>";
      continue;
    }
    if (!TAGS.has(name)) continue; // unknown tag: drop the tag, keep its text
    if (closing) { if (!VOID.has(name)) out += "</" + name + ">"; continue; }
    const allowed = new Set([...GLOBAL_ATTRS, ...(TAG_ATTRS[name] || [])]);
    let attrs = "", hasAlt = false, href = "", relSeen = false, dropTag = false;
    let a: RegExpExecArray | null; ATTR.lastIndex = 0;
    const seen = new Set<string>();
    while ((a = ATTR.exec(m[3]))) {
      const k = a[1].toLowerCase(), raw = a[2] ?? a[3] ?? a[4] ?? "";
      if (seen.has(k)) continue; seen.add(k);
      if (k.startsWith("on") || !(allowed.has(k) || k.startsWith("aria-"))) continue;
      let v = raw;
      if (k === "style") { v = sanitizeCss(v.replace(/[{}]/g, ""), ctx).replace(/\s+/g, " "); if (!v) continue; }
      else if (k === "href" || k === "src") {
        const u = safeUrl(name, k, v, ctx);
        if (u === null) { if (name === "img" || name === "link") dropTag = true; else { href = "#"; attrs += ' href="#"'; } continue; }
        v = u; if (k === "href") href = u;
      } else if (name === "link" && k === "rel") { if (!/^(stylesheet|icon)$/i.test(v.trim())) dropTag = true; relSeen = true; v = v.trim().toLowerCase(); }
      else if (name === "meta" && k === "name") v = v.slice(0, 40);
      else if (TEXT_ATTRS.has(k)) v = groundText(unesc(v), ctx.facts).slice(0, 300);
      else if (k === "class" || k === "id" || k === "role" || k === "lang" || k === "dir" || k === "scope" || k === "loading" || k === "type" || k === "start" || k === "colspan" || k === "rowspan" || k === "width" || k === "height" || k === "datetime") v = v.replace(/[^\w\s:.+-]/g, "").slice(0, 120);
      if (k === "alt") hasAlt = true;
      attrs += " " + k + '="' + escAttr(v) + '"';
    }
    if (dropTag) continue;
    if (name === "link" && !relSeen) continue;
    if (name === "meta" && /http-equiv/i.test(m[3])) continue;
    if (name === "a") {
      if (!seen.has("href")) { /* anchor without a link: keep as plain text container */ }
      if (/^https:/.test(href)) attrs += ' rel="noopener noreferrer"';
    }
    if (name === "img" && !hasAlt) attrs += ' alt=""';
    out += "<" + name + attrs + ">";
  }
  text(src.slice(last));
  return out;
}
function unesc(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

/** Makes sure a page can be opened on its own: doctype, viewport, charset, title and the shared stylesheet. */
export function finishPage(html: string, ctx: Pick<SanitizeCtx, "files">): string {
  let h = html.trim();
  if (!/<html[\s>]/i.test(h)) h = '<html lang="en"><head></head><body>' + h + "</body></html>";
  if (!/<head[\s>]/i.test(h)) h = h.replace(/<html([^>]*)>/i, "<html$1><head></head>");
  if (!/<body[\s>]/i.test(h)) h = h.replace(/<\/head>/i, "</head><body>") + "</body>";
  let add = "";
  if (!/<meta[^>]+charset/i.test(h)) add += '<meta charset="UTF-8">';
  if (!/<meta[^>]+name="viewport"/i.test(h)) add += '<meta name="viewport" content="width=device-width, initial-scale=1">';
  if (ctx.files.has("style.css") && !/<link[^>]+style\.css/i.test(h)) add += '<link rel="stylesheet" href="style.css">';
  if (!/<title[\s>]/i.test(h)) add += "<title>Website</title>";
  if (add) h = h.replace(/<head([^>]*)>/i, "<head$1>" + add);
  return "<!DOCTYPE html>\n" + h + "\n";
}
