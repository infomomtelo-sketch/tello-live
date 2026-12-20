// Tello landing page maker (tello.live/landing): the pure parts. Cleans what the AI wrote, drops anything the
// person did not give us (phone, email, prices, years, percentages), and renders one plain, self-contained HTML
// file. No scripts, no form, no tracking, no pictures. All text is escaped. Nothing here touches the network.
import { escHtml, safeHttpUrl } from "./biz-site";

export const LANDING_LOOKS = ["tello", "ocean", "sand", "forest", "night"] as const;
export type LandingLook = (typeof LANDING_LOOKS)[number];
export interface LandingService { title: string; detail: string; }
export interface LandingPage {
  business: string; headline: string; subhead: string; about: string; services: LandingService[];
  cta: string; phone: string; email: string; address: string; hours: string; area: string; website: string; look: LandingLook;
}

const clean = (s: unknown, max: number) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const noEmoji = (s: string) => s.replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/\s+/g, " ").trim();
const text = (s: unknown, max: number) => noEmoji(clean(s, max));

const compact = (s: string) => s.toLowerCase().replace(/[\s,]/g, "");
// Numbers that read as a fact about the business: prices, percentages, years of experience, founding years.
const FACT_NUMBER = /\$\s?\d[\d,.]*|\d+(?:\.\d+)?\s?%|\b\d+\+?\s?(?:years?|yrs?)\b|\b(?:19|20)\d\d\b/gi;

/** True when every price, percentage or year in `value` also appears in what the person gave us. */
export function numbersGrounded(value: string, source: string): boolean {
  const src = compact(source);
  for (const m of value.match(FACT_NUMBER) || []) if (!src.includes(compact(m))) return false;
  return true;
}
const grounded = (value: string, source: string) => (numbersGrounded(value, source) ? value : "");

/** A phone number counts only when its digits appear in the person's words or their page. */
export function phoneGrounded(phone: string, source: string): boolean {
  const d = phone.replace(/\D/g, "");
  return d.length >= 7 && d.length <= 15 && source.replace(/\D/g, "").includes(d);
}
export function emailGrounded(email: string, source: string): boolean {
  return /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(email) && source.toLowerCase().includes(email.toLowerCase());
}

/** `source` is the person's own words plus the text of the page they linked. Nothing outside it survives. */
export function sanitizeLanding(raw: any, source: string, fallbackLook: LandingLook = "tello"): LandingPage | null {
  if (!raw || typeof raw !== "object") return null;
  const business = text(raw.business, 60);
  if (!business) return null;
  const phone = clean(raw.phone, 30), email = clean(raw.email, 80), web = safeHttpUrl(clean(raw.website, 120));
  const services = (Array.isArray(raw.services) ? raw.services : [])
    .map((s: any) => ({ title: grounded(text(s && s.title, 60), source), detail: grounded(text(s && s.detail, 180), source) }))
    .filter((s: LandingService) => s.title).slice(0, 6);
  return {
    business,
    headline: grounded(text(raw.headline, 90), source) || business,
    subhead: grounded(text(raw.subhead, 200), source),
    about: grounded(text(raw.about, 600), source),
    services,
    cta: grounded(text(raw.cta, 30), source) || "Contact us",
    phone: phoneGrounded(phone, source) ? phone : "",
    email: emailGrounded(email, source) ? email : "",
    address: grounded(text(raw.address, 140), source),
    hours: grounded(text(raw.hours, 140), source),
    area: grounded(text(raw.area, 140), source),
    website: web && source.toLowerCase().includes(new URL(web).hostname.replace(/^www\./, "")) ? web : "",
    look: (LANDING_LOOKS as readonly string[]).includes(raw.look) ? raw.look : fallbackLook,
  };
}

export const PALETTE: Record<LandingLook, { bg: string; ink: string; muted: string; card: string; line: string; accent: string; accentInk: string }> = {
  tello: { bg: "#faf8f4", ink: "#16181b", muted: "#5d636a", card: "#ffffff", line: "#e4dfd6", accent: "#1f5c45", accentInk: "#ffffff" },
  ocean: { bg: "#f2f8fb", ink: "#0f2a3a", muted: "#4b6472", card: "#ffffff", line: "#d3e4ee", accent: "#0b6e99", accentInk: "#ffffff" },
  sand: { bg: "#fbf6ec", ink: "#2b2112", muted: "#6b5d48", card: "#ffffff", line: "#eadfca", accent: "#9a5314", accentInk: "#ffffff" },
  forest: { bg: "#f3f6f0", ink: "#16251a", muted: "#506456", card: "#ffffff", line: "#d9e3d4", accent: "#2f6b3a", accentInk: "#ffffff" },
  night: { bg: "#14161a", ink: "#f1ede4", muted: "#b4aea0", card: "#1d2025", line: "#2d3138", accent: "#ffc61a", accentInk: "#1a1400" },
};

const PLACEHOLDER = "[Add your phone or email]";

/** The whole landing page as one self-contained HTML file the owner can host anywhere. */
export function renderLanding(p: LandingPage): string {
  const c = PALETTE[p.look] || PALETTE.tello;
  const name = escHtml(p.business);
  const tel = p.phone ? "tel:" + p.phone.replace(/[^\d+]/g, "") : "";
  const href = tel || (p.email ? "mailto:" + encodeURI(p.email) : p.website || "#contact");
  const desc = escHtml((p.subhead || p.about || p.business).slice(0, 160));
  const rows: string[] = [];
  if (p.phone) rows.push(`<p><strong>Phone</strong> <a href="${escHtml(tel)}">${escHtml(p.phone)}</a></p>`);
  if (p.email) rows.push(`<p><strong>Email</strong> <a href="mailto:${escHtml(encodeURI(p.email))}">${escHtml(p.email)}</a></p>`);
  if (!p.phone && !p.email) rows.push(`<p class="ph">${PLACEHOLDER}</p>`);
  if (p.address) rows.push(`<p><strong>Address</strong> ${escHtml(p.address)}</p>`);
  if (p.hours) rows.push(`<p><strong>Hours</strong> ${escHtml(p.hours)}</p>`);
  if (p.area) rows.push(`<p><strong>Serving</strong> ${escHtml(p.area)}</p>`);
  if (p.website) rows.push(`<p><strong>Website</strong> <a href="${escHtml(p.website)}" rel="noopener">${escHtml(p.website.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a></p>`);
  const services = p.services.length
    ? `<section><h2>What we do</h2><div class="grid">${p.services.map((s) => `<div class="card"><h3>${escHtml(s.title)}</h3>${s.detail ? `<p>${escHtml(s.detail)}</p>` : ""}</div>`).join("")}</div></section>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${name}</title>
<meta name="description" content="${desc}">
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font:17px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:${c.bg};color:${c.ink}}
.wrap{max-width:860px;margin:0 auto;padding:0 20px}
header{padding:18px 0;border-bottom:1px solid ${c.line};font-weight:700;font-size:1.1rem}
.hero{padding:56px 0 40px}
h1{font-size:clamp(2rem,6vw,3.2rem);line-height:1.08;letter-spacing:-.02em}
.sub{color:${c.muted};font-size:1.15rem;margin-top:14px;max-width:34em}
.btn{display:inline-block;margin-top:26px;background:${c.accent};color:${c.accentInk};font-weight:700;text-decoration:none;border-radius:999px;padding:14px 28px}
section{padding:28px 0}
h2{font-size:1.35rem;margin-bottom:14px}
h3{font-size:1.05rem;margin-bottom:4px}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(230px,1fr))}
.card{background:${c.card};border:1px solid ${c.line};border-radius:16px;padding:18px}
.card p{color:${c.muted}}
#contact p+p{margin-top:6px}
a{color:${c.accent}}
.btn,.btn:visited{color:${c.accentInk}}
.ph{color:${c.muted};font-style:italic}
footer{padding:28px 0 40px;border-top:1px solid ${c.line};color:${c.muted};font-size:.9rem}
:focus-visible{outline:2px solid ${c.accent};outline-offset:2px}
</style>
</head>
<body>
<!-- Made with Tello (tello.live/landing). You own this file: edit it and host it anywhere. Check every fact before you publish. -->
<header><div class="wrap">${name}</div></header>
<main class="wrap">
<div class="hero"><h1>${escHtml(p.headline)}</h1>${p.subhead ? `<p class="sub">${escHtml(p.subhead)}</p>` : ""}<a class="btn" href="${escHtml(href)}">${escHtml(p.cta)}</a></div>
${p.about ? `<section><h2>About us</h2><p>${escHtml(p.about)}</p></section>` : ""}
${services}
<section id="contact"><h2>Get in touch</h2>${rows.join("")}</section>
</main>
<footer><div class="wrap">&copy; ${name}</div></footer>
</body>
</html>
`;
}
