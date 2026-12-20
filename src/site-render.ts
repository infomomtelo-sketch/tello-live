// Tello website builder (tello.live/builder): the pure parts. Cleans what the AI wrote, drops anything the person
// did not give us (phone, email, prices, years, percentages), and renders a small multi-page site as plain files
// (HTML + one CSS file + a README). No scripts, no forms, no tracking, no pictures. All text is escaped.
import { escHtml, safeHttpUrl } from "./biz-site";
import { LANDING_LOOKS, PALETTE, emailGrounded, numbersGrounded, phoneGrounded, type LandingLook } from "./landing-render";

export interface SiteItem { title: string; detail: string; }
export interface SiteFaq { q: string; a: string; }
export interface SiteSpec {
  business: string; headline: string; subhead: string; cta: string; look: LandingLook;
  highlights: SiteItem[]; servicesIntro: string; services: SiteItem[]; about: string[]; faq: SiteFaq[];
  phone: string; email: string; address: string; hours: string; area: string; website: string;
}

const clean = (s: unknown, max: number) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const text = (s: unknown, max: number) => clean(s, max).replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/\s+/g, " ").trim();
const grounded = (v: string, source: string) => (numbersGrounded(v, source) ? v : "");
const arr = (v: unknown) => (Array.isArray(v) ? v : []);

/** `source` is the person's own words plus the text of the page they linked. Nothing outside it survives. */
export function sanitizeSite(raw: any, source: string, fallbackLook: LandingLook = "tello"): SiteSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const business = text(raw.business, 60);
  if (!business) return null;
  const item = (s: any, td: number) => ({ title: grounded(text(s && s.title, 60), source), detail: grounded(text(s && s.detail, td), source) });
  const web = safeHttpUrl(clean(raw.website, 120));
  const phone = clean(raw.phone, 30), email = clean(raw.email, 80);
  return {
    business,
    headline: grounded(text(raw.headline, 90), source) || business,
    subhead: grounded(text(raw.subhead, 200), source),
    cta: grounded(text(raw.cta, 30), source) || "Contact us",
    look: (LANDING_LOOKS as readonly string[]).includes(raw.look) ? raw.look : fallbackLook,
    highlights: arr(raw.highlights).map((s) => item(s, 140)).filter((s) => s.title).slice(0, 3),
    servicesIntro: grounded(text(raw.servicesIntro, 240), source),
    services: arr(raw.services).map((s) => item(s, 220)).filter((s) => s.title).slice(0, 8),
    about: arr(raw.about).map((p) => grounded(text(p, 500), source)).filter(Boolean).slice(0, 4),
    faq: arr(raw.faq).map((f: any) => ({ q: grounded(text(f && f.q, 120), source), a: grounded(text(f && f.a, 400), source) })).filter((f) => f.q && f.a).slice(0, 5),
    phone: phoneGrounded(phone, source) ? phone : "",
    email: emailGrounded(email, source) ? email : "",
    address: grounded(text(raw.address, 140), source),
    hours: grounded(text(raw.hours, 140), source),
    area: grounded(text(raw.area, 140), source),
    website: web && source.toLowerCase().includes(new URL(web).hostname.replace(/^www\./, "")) ? web : "",
  };
}

export interface SitePageDef { file: string; label: string; }
/** Which pages this site has. Home and Contact always; the others only when the person's facts give them content. */
export function sitePages(s: SiteSpec): SitePageDef[] {
  const pages: SitePageDef[] = [{ file: "index.html", label: "Home" }];
  if (s.services.length) pages.push({ file: "services.html", label: "Services" });
  if (s.about.length) pages.push({ file: "about.html", label: "About" });
  if (s.faq.length) pages.push({ file: "faq.html", label: "FAQ" });
  pages.push({ file: "contact.html", label: "Contact" });
  return pages;
}

const PLACEHOLDER = "[Add your phone or email]";

function css(look: LandingLook): string {
  const c = PALETTE[look] || PALETTE.tello;
  return `*{box-sizing:border-box;margin:0;padding:0}
body{font:17px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:${c.bg};color:${c.ink}}
.wrap{max-width:900px;margin:0 auto;padding:0 20px}
header{border-bottom:1px solid ${c.line};padding:14px 0}
header .wrap{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 22px}
.brand{font-weight:700;font-size:1.1rem}
nav{display:flex;flex-wrap:wrap;gap:6px 18px}
nav a{color:${c.ink};text-decoration:none;padding:6px 0;border-bottom:2px solid transparent}
nav a[aria-current="page"]{border-bottom-color:${c.accent};font-weight:700}
.hero{padding:56px 0 36px}
h1{font-size:clamp(2rem,6vw,3.1rem);line-height:1.08;letter-spacing:-.02em}
h2{font-size:1.4rem;margin-bottom:14px}
h3{font-size:1.05rem;margin-bottom:4px}
.sub{color:${c.muted};font-size:1.15rem;margin-top:14px;max-width:36em}
.btn{display:inline-block;margin-top:26px;background:${c.accent};color:${c.accentInk};font-weight:700;text-decoration:none;border-radius:999px;padding:14px 28px}
section{padding:26px 0}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(230px,1fr))}
.card{background:${c.card};border:1px solid ${c.line};border-radius:16px;padding:18px}
.card p{color:${c.muted}}
p+p{margin-top:12px}
a{color:${c.accent}}
.btn,.btn:visited{color:${c.accentInk}}
.ph{color:${c.muted};font-style:italic}
details{background:${c.card};border:1px solid ${c.line};border-radius:14px;padding:4px 16px;margin-top:10px}
summary{cursor:pointer;font-weight:700;padding:12px 0}
details p{padding-bottom:12px;color:${c.muted}}
.rows p{margin-top:8px}
footer{padding:28px 0 40px;border-top:1px solid ${c.line};color:${c.muted};font-size:.9rem;margin-top:20px}
:focus-visible{outline:2px solid ${c.accent};outline-offset:2px}
`;
}

/** The whole site as plain files: one HTML file per page, style.css and README.txt. */
export function renderSite(s: SiteSpec): Record<string, string> {
  const pages = sitePages(s), name = escHtml(s.business);
  const tel = s.phone ? "tel:" + s.phone.replace(/[^\d+]/g, "") : "";
  const ctaHref = tel || (s.email ? "mailto:" + encodeURI(s.email) : "contact.html");
  const shell = (file: string, title: string, desc: string, body: string) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escHtml(title)}</title>
<meta name="description" content="${escHtml(desc.slice(0, 160))}">
<link rel="stylesheet" href="style.css">
</head>
<body>
<!-- Made with Tello (tello.live/builder). You own these files: edit them and host them anywhere. Check every fact before you publish. -->
<header><div class="wrap"><span class="brand">${name}</span><nav aria-label="Main">${pages.map((p) => `<a href="${p.file}"${p.file === file ? ' aria-current="page"' : ""}>${p.label}</a>`).join("")}</nav></div></header>
<main class="wrap">
${body}
</main>
<footer><div class="wrap">&copy; ${name}</div></footer>
</body>
</html>
`;
  const cards = (items: SiteItem[]) => `<div class="grid">${items.map((i) => `<div class="card"><h3>${escHtml(i.title)}</h3>${i.detail ? `<p>${escHtml(i.detail)}</p>` : ""}</div>`).join("")}</div>`;
  const files: Record<string, string> = {};

  files["index.html"] = shell("index.html", s.business, s.subhead || s.headline,
    `<div class="hero"><h1>${escHtml(s.headline)}</h1>${s.subhead ? `<p class="sub">${escHtml(s.subhead)}</p>` : ""}<a class="btn" href="${escHtml(ctaHref)}">${escHtml(s.cta)}</a></div>` +
    (s.highlights.length ? `<section>${cards(s.highlights)}</section>` : ""));

  if (s.services.length) files["services.html"] = shell("services.html", "Services | " + s.business, s.servicesIntro || "Our services",
    `<section><h2>Services</h2>${s.servicesIntro ? `<p>${escHtml(s.servicesIntro)}</p><br>` : ""}${cards(s.services)}</section>`);

  if (s.about.length) files["about.html"] = shell("about.html", "About | " + s.business, s.about[0],
    `<section><h2>About us</h2>${s.about.map((p) => `<p>${escHtml(p)}</p>`).join("")}</section>`);

  if (s.faq.length) files["faq.html"] = shell("faq.html", "Questions | " + s.business, "Common questions",
    `<section><h2>Common questions</h2>${s.faq.map((f) => `<details><summary>${escHtml(f.q)}</summary><p>${escHtml(f.a)}</p></details>`).join("")}</section>`);

  const rows: string[] = [];
  if (s.phone) rows.push(`<p><strong>Phone</strong> <a href="${escHtml(tel)}">${escHtml(s.phone)}</a></p>`);
  if (s.email) rows.push(`<p><strong>Email</strong> <a href="mailto:${escHtml(encodeURI(s.email))}">${escHtml(s.email)}</a></p>`);
  if (!s.phone && !s.email) rows.push(`<p class="ph">${PLACEHOLDER}</p>`);
  if (s.address) rows.push(`<p><strong>Address</strong> ${escHtml(s.address)}</p>`);
  if (s.hours) rows.push(`<p><strong>Hours</strong> ${escHtml(s.hours)}</p>`);
  if (s.area) rows.push(`<p><strong>Serving</strong> ${escHtml(s.area)}</p>`);
  if (s.website) rows.push(`<p><strong>Website</strong> <a href="${escHtml(s.website)}" rel="noopener">${escHtml(s.website.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a></p>`);
  files["contact.html"] = shell("contact.html", "Contact | " + s.business, "Get in touch with " + s.business, `<section><h2>Get in touch</h2><div class="rows">${rows.join("")}</div></section>`);

  files["style.css"] = css(s.look);
  files["README.txt"] = `${s.business} website, made with Tello (tello.live/builder)

These are plain files. You own them.

1. Open index.html in your browser to look at the site.
2. Replace anything in [brackets] and check every fact, price and detail. Tello can be wrong.
3. To put it online, upload all of these files, keeping them together in one folder, to any web host that serves static files. Your host will tell you how.
4. To change the words, edit the .html files in any text editor.

Tello does not host or save your site. Keep this folder somewhere safe.
`;
  return files;
}
