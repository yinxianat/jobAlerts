/**
 * Dependency-free HTML helpers for job sources: entity decoding, HTML → plain text for
 * posting descriptions, and the link/marker scan the probe uses on a careers page.
 * Entity table and attribute handling adapted from AhaReading src/lib/entities.js and
 * src/lib/extract.js on 2026-11-27 (only what phase 1 needs; no article blocks).
 * Output is plain text: callers render it as text, never as HTML (plan §23).
 */

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  mdash: "—", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  laquo: "«", raquo: "»", middot: "·", bull: "•", deg: "°", times: "×", divide: "÷",
  copy: "©", reg: "®", trade: "™", sect: "§", para: "¶", euro: "€", pound: "£", yen: "¥", cent: "¢", plusmn: "±",
  frac12: "½", frac14: "¼", frac34: "¾", larr: "←", rarr: "→", le: "≤", ge: "≥", ne: "≠", minus: "−",
  shy: "", zwj: "", zwnj: "",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É",
  agrave: "à", egrave: "è", ograve: "ò", acirc: "â", ecirc: "ê", ocirc: "ô", auml: "ä", euml: "ë",
  ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", ccedil: "ç", ntilde: "ñ", oslash: "ø", aring: "å",
};

/**
 * Decode HTML entities (named subset + all numeric forms).
 * @param {string} text
 * @returns {string}
 */
export function decodeEntities(text) {
  return String(text ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (match, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      // Surrogates, out-of-range and NUL would produce invalid strings.
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "�";
      return String.fromCodePoint(code);
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : match;
  });
}

// NUL and other C0 controls (except tab/newline) never reach the database.
function stripControls(text) {
  return String(text).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

const DROP_WITH_CONTENT = /<(script|style|noscript|template|svg|iframe|object|head)\b[\s\S]*?<\/\1\s*>/gi;
const BLOCK_BREAK = /<\/?(p|div|section|article|main|h[1-6]|ul|ol|dl|dt|dd|blockquote|pre|tr|table|hr|header|footer)\b[^>]*>/gi;

/**
 * Convert an HTML fragment (a posting description) to readable plain text: block tags
 * become line breaks, list items get "• ", entities are decoded, whitespace is tidied.
 * @param {string|null|undefined} html
 * @param {{maxChars?: number}} [options] cap on the result (default 30,000, plan §6)
 * @returns {string}
 */
export function htmlToText(html, { maxChars = 30_000 } = {}) {
  if (!html) return "";
  let s = String(html).replace(/<!--[\s\S]*?-->/g, "").replace(DROP_WITH_CONTENT, " ");
  s = s.replace(/<br\s*\/?>/gi, "\n").replace(/<li\b[^>]*>/gi, "\n• ").replace(/<\/li\s*>/gi, "\n").replace(BLOCK_BREAK, "\n\n");
  s = s.replace(/<[^>]*>/g, "");
  s = stripControls(decodeEntities(s));
  s = s
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s.length > maxChars ? s.slice(0, maxChars) : s;
}

/**
 * Plain text that may contain entities but no markup (Lever/Ashby `descriptionPlain`).
 * @param {string|null|undefined} text
 * @param {{maxChars?: number}} [options]
 * @returns {string}
 */
export function cleanPlainText(text, { maxChars = 30_000 } = {}) {
  if (!text) return "";
  const s = stripControls(decodeEntities(text)).replace(/[ \t ]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return s.length > maxChars ? s.slice(0, maxChars) : s;
}

/**
 * A short single-line field (title, location): entities decoded, tags and controls removed.
 * @param {unknown} value
 * @param {number} [maxChars]
 * @returns {string}
 */
export function cleanLine(value, maxChars = 300) {
  if (value === null || value === undefined) return "";
  const s = stripControls(decodeEntities(String(value).replace(/<[^>]*>/g, " "))).replace(/\s+/g, " ").trim();
  return s.length > maxChars ? s.slice(0, maxChars) : s;
}

/**
 * Every absolute or root-relative URL referenced by `href`/`src` attributes, resolved
 * against the page URL. Used by the probe to find an embedded job board.
 * @param {string} html
 * @param {string} baseUrl
 * @returns {string[]} unique absolute http(s) URLs, at most 2,000
 */
export function extractLinks(html, baseUrl) {
  const out = new Set();
  const re = /\b(?:href|src|data-src)\s*=\s*["']([^"'<>\s]{1,2048})["']/gi;
  let m;
  while ((m = re.exec(String(html ?? ""))) && out.size < 2000) {
    try {
      const u = new URL(decodeEntities(m[1]), baseUrl);
      if (u.protocol === "https:" || u.protocol === "http:") out.add(u.href);
    } catch {
      // not a URL
    }
  }
  return [...out];
}

function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'<>]+))`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

/**
 * Every `<a href>` link with its visible text, resolved against the page URL (F5 generic pages,
 * SEC-P2-11). Only anchors: never `src`/`data-src`. Scripts, styles and comments are removed
 * first, so a link inside a script string is not a link.
 * @param {string} html
 * @param {string} baseUrl
 * @param {{max?:number}} [options] at most this many anchors (default 2,000)
 * @returns {{url:string, text:string}[]} in page order; `url` is absolute http(s); `text` is the
 *   anchor's text, else its `aria-label`/`title`, single-line and at most 300 chars
 */
export function extractAnchors(html, baseUrl, { max = 2000 } = {}) {
  const s = String(html ?? "").replace(/<!--[\s\S]*?-->/g, " ").replace(DROP_WITH_CONTENT, " ");
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m;
  while ((m = re.exec(s)) && out.length < max) {
    const href = attr(m[1], "href");
    if (!href || href.length > 2048) continue;
    let u;
    try {
      u = new URL(decodeEntities(href.trim()), baseUrl);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    const text = cleanLine(m[2], 300) || cleanLine(attr(m[1], "aria-label"), 300) || cleanLine(attr(m[1], "title"), 300);
    out.push({ url: u.href, text });
  }
  return out;
}

/**
 * Greenhouse's embed script names the board in a query parameter rather than a link path
 * (`boards.greenhouse.io/embed/job_board/js?for=acme`).
 * @param {string} html
 * @returns {string|null} the board token, if present
 */
export function greenhouseEmbedToken(html) {
  const m = /(?:job-)?boards(?:-api)?\.greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([A-Za-z0-9._-]{1,100})/i.exec(String(html ?? ""));
  return m ? m[1] : null;
}

/**
 * Heuristic: an HTML page with almost no visible text but a script bundle is a client-side
 * app shell that needs a browser to render its listings (plan §8.2 step 4).
 * @param {string} html
 * @returns {boolean}
 */
export function looksLikeJavaScriptShell(html) {
  const s = String(html ?? "");
  const scripts = (s.match(/<script\b/gi) || []).length;
  const text = htmlToText(s, { maxChars: 5000 });
  return scripts > 0 && text.replace(/\s+/g, "").length < 200;
}

/**
 * Title of an HTML page (for the company-name guess on an unknown page).
 * @param {string} html
 * @returns {string}
 */
export function pageTitle(html) {
  const og = /<meta\b[^>]*property=["']og:site_name["'][^>]*content=["']([^"']{1,200})["']/i.exec(String(html ?? ""));
  if (og) return cleanLine(og[1], 120);
  const t = /<title\b[^>]*>([\s\S]{0,400}?)<\/title>/i.exec(String(html ?? ""));
  return t ? cleanLine(t[1], 120) : "";
}
