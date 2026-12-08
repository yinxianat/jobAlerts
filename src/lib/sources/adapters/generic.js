/**
 * Generic careers pages, `GENERIC_HTML` (F5, V1-24 / SEC-P2-5 / SEC-P2-11 / ENG-P2-15): a
 * deterministic link pass, and a fast-tier AI extraction for pages with too few job links.
 *
 * - `robots.txt` is checked (through politeFetch, same-host only, cached 24 h) before the page.
 * - Only the page itself is fetched. **Job links are never fetched.**
 * - Candidates are `<a href>` links only (never `src`), `https:` only, on the page's registrable
 *   domain or a known ATS host, at most 200 postings.
 * - `externalId = sha1(canonicalUrl(link))`, with Platform's `src/lib/url-canon.js`; the stored
 *   posting URL is the link exactly as resolved from the page (url-canon output is for comparing).
 * - `contentHash` = SHA-256 of the normalised visible text plus the sorted link list (not the raw
 *   HTML, whose CSRF tokens and build ids change on every fetch). The runner stores it in
 *   `CompanySource.lastContentHash`.
 * - A JavaScript shell with too few links → `needs_browser`.
 * - Fewer than 3 job-like links → `readPage` returns `needsAi: true, complete: true` with what it
 *   found, and `fetchJobs` (the runner's entry point) runs the AI extraction (`extractWithAi`):
 *   reuse of `lastExtractJson` for an unchanged content hash, per-source caps, who pays, the
 *   verbatim-URL rule. **Any AI failure is `SourceError("ai_unavailable")`: FAILED, never OK.**
 * `readPage`/`extractGenericJobs` never call AI, so `probeSource` can use them freely.
 */
import crypto from "node:crypto";
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { assertRobotsAllowed } from "../robots.js";
import { extractAnchors, htmlToText, looksLikeJavaScriptShell, pageTitle } from "../../extract.js";
import { PLATFORM_LABELS } from "../../catalog/index.js";
import { FeatureError } from "../../catalog/error-codes.js";
import { canonicalUrl as canonicalUrlOf, registrableDomain } from "../../url-canon.js";
import { assertOkStatus, finishJob, tryUrl, workplaceFrom } from "./common.js";
import prisma from "../../db.js";
import { runText } from "../../ai/client.js";
import { AiError } from "../../ai/errors.js";
import { userBudgetCents } from "../../ai/budget.js";
import { fenceUntrusted } from "../../ai/untrusted.js";
import { AI_FEATURES } from "../../ai/research-limits.js";
import genericPostingsSchema from "../../ai/schemas/generic-postings.js";
import { AI_ATTEMPT_MS, CHECK_PAGE_RESERVE_MS } from "../../timeouts.js";

export const platform = "GENERIC_HTML";
/** SEC-P2-11: at most this many postings per generic source. */
export const GENERIC_MAX_POSTINGS = 200;
/** V1-24: with at least this many job-like links the deterministic pass is used, no AI. */
export const GENERIC_MIN_JOB_LINKS = 3;
/** SEC-P2-5 (6): an account with an AI budget of $0 may watch at most this many generic pages. */
export const GENERIC_MAX_WATCHES_FREE = 5;
/** Links handed to wave 2's verbatim-URL check, and hashed. */
const MAX_LINKS = 1000;

/**
 * Canonical form of a URL (url-canon, SEC-P2-9), used to compare and dedupe links and to key
 * postings. Null when the URL is not acceptable (non-http(s), userinfo, port, IP literal…).
 * @param {string} raw
 * @returns {Promise<string|null>} async so wave 2 can swap implementations without call-site churn
 */
export async function canonicalPageUrl(raw) {
  return canonicalUrlOf(String(raw ?? ""));
}

/** @param {string} canonical @returns {string} 40 hex chars, a valid platformKey */
export function sha1Hex(canonical) {
  return crypto.createHash("sha1").update(String(canonical)).digest("hex");
}

/** The platformKey of a generic page: sha1 of its canonical URL (fits PLATFORM_KEY_PATTERN). */
export const platformKeyFor = sha1Hex;

/** Generic pages are never recognised from a URL pattern: they are the probe's fallback. */
export function matchUrl() {
  return null;
}

/**
 * The registry contract. A generic page's stored URL is the url-canon form computed by the
 * probe (`canonicalPageUrl`), so this only echoes it.
 * @param {string} _platformKey
 * @param {string} raw
 * @returns {string}
 */
export function canonicalUrl(_platformKey, raw) {
  return String(raw ?? "");
}

// ─── Known ATS hosts (job links may live there) ────────────────────────
const ATS_HOST_PATTERNS = [
  /^(boards|job-boards)\.greenhouse\.io$/,
  /^jobs\.(eu\.)?lever\.co$/,
  /^jobs\.ashbyhq\.com$/,
  /^(jobs|careers)\.smartrecruiters\.com$/,
  /^apply\.workable\.com$/,
  /^[a-z0-9-]+\.workable\.com$/,
  /^(www\.)?governmentjobs\.com$/,
  /^(www\.)?usajobs\.gov$/,
  /^[a-z0-9-]+\.wd\d{1,3}\.myworkdayjobs\.com$/,
  /^[a-z0-9-]+\.myworkdaysite\.com$/,
  /^[a-z0-9-]+\.icims\.com$/,
  /^jobs\.jobvite\.com$/,
  /^[a-z0-9-]+\.bamboohr\.com$/,
  /^[a-z0-9-]+\.recruitee\.com$/,
  /^[a-z0-9-]+\.breezy\.hr$/,
  /^[a-z0-9-]+\.applytojob\.com$/,
  /^[a-z0-9-]+\.teamtailor\.com$/,
  /^[a-z0-9-]+\.jobs\.personio\.(de|com)$/,
  /^[a-z0-9-]+\.taleo\.net$/,
  /^recruiting\d?\.ultipro\.com$/,
  /^[a-z0-9-]+\.paylocity\.com$/,
  /^workforcenow\.adp\.com$/,
  /^jobs\.dayforcehcm\.com$/,
  /^careers\.[a-z0-9-]+\.successfactors\.(com|eu)$/,
  /^[a-z0-9-]+\.fa\.[a-z0-9-]+\.oraclecloud\.com$/,
  /^[a-z0-9-]+\.rippling-ats\.com$/,
  /^ats\.rippling\.com$/,
];

/** @param {string} host @returns {boolean} */
export function isKnownAtsHost(host) {
  const h = String(host ?? "").toLowerCase();
  return ATS_HOST_PATTERNS.some((re) => re.test(h));
}

// ─── Job-like links ─────────────────────────────────────────────────
const JOB_WORDS = new Set(["job", "jobs", "career", "careers", "position", "positions", "opening", "openings", "vacancy", "vacancies", "requisition", "requisitions", "req", "reqs", "posting", "postings", "opportunity", "opportunities", "role", "roles", "j", "job-detail", "jobdetail", "jobdetails", "job-details"]);
const NON_POSTING = new Set([
  "search", "results", "benefits", "culture", "teams", "team", "departments", "department", "locations", "location", "faq", "faqs",
  "students", "university", "life", "about", "why", "values", "apply", "login", "signin", "sign-in", "register", "alerts", "job-alerts",
  "saved", "all", "index", "home", "privacy", "terms", "events", "blog", "news", "join-us", "our-team", "how-we-hire", "hiring-process",
  "diversity", "inclusion", "perks", "talent-community", "talentcommunity", "connect", "contact", "sitemap", "jobs", "careers", "openings",
  "positions", "opportunities", "roles", "en", "en-us", "en_us",
]);
const ID_PARAMS = /^(gh_jid|jobid|job_id|jid|requisitionid|requisition_id|reqid|req_id|jobreq|postingid|posting_id|job)$/i;
const GENERIC_TEXT = new Set([
  "apply", "apply now", "apply here", "view", "view job", "view role", "view details", "details", "job details", "learn more", "read more",
  "more", "see more", "see details", "see all", "see all jobs", "view all", "view all jobs", "all jobs", "open positions", "open roles",
  "current openings", "jobs", "careers", "job openings", "next", "previous", "prev", "back", "here", "click here", "search", "search jobs",
  "job search", "home", "login", "log in", "sign in", "share", "save", "save job",
]);

function isGenericText(text) {
  const t = String(text ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  return !t || GENERIC_TEXT.has(t) || /^\d+$/.test(t) || !/[a-z]/i.test(t) || t.length < 3;
}

/**
 * Whether a link's path or query looks like one posting (not a listing, filter or info page). Pure.
 * @param {URL} u
 * @param {boolean} onAtsHost
 * @returns {boolean}
 */
export function looksLikePostingUrl(u, onAtsHost) {
  const segs = u.pathname.split("/").filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s).toLowerCase();
    } catch {
      return s.toLowerCase();
    }
  });
  const last = segs[segs.length - 1] ?? "";
  for (const key of u.searchParams.keys()) if (ID_PARAMS.test(key) && u.searchParams.get(key)) return true;
  if (!segs.length || NON_POSTING.has(last)) return false;
  if (onAtsHost && segs.length >= 2) return true;
  const at = segs.findIndex((s) => JOB_WORDS.has(s));
  if (at >= 0 && at < segs.length - 1) return true;
  // "/job-1234-senior-engineer", "/careers/senior-engineer-1234"
  return segs.some((s) => /^(job|position|req|requisition|posting|vacancy)[-_]?\d/.test(s));
}

/** SHA-256 hex of the normalised visible text plus the sorted link list (V1-24). Pure. */
export function contentHashOf(visibleText, links) {
  const text = String(visibleText ?? "").replace(/\s+/g, " ").trim();
  const sorted = [...new Set(links)].sort();
  return crypto.createHash("sha256").update(text).update("\n\u0000\n").update(sorted.join("\n")).digest("hex");
}

/**
 * The deterministic link pass over a fetched page. Never fetches anything and never calls AI.
 * @param {string} html
 * @param {string} pageUrl the final URL of the page
 * @returns {Promise<{jobs:object[], links:{url:string, text:string}[], contentHash:string,
 *   needsAi:boolean, jsShell:boolean, pageTitle:string, truncated:boolean}>}
 *   `links`: every allowed (https, same registrable domain or ATS host) anchor as resolved from the
 *   page, deduplicated by canonical form, in page order, at most 1,000; wave 2's AI may only
 *   return URLs from this list. `contentHash` covers the canonical forms, so tracking params
 *   don't change it.
 */
export async function extractGenericJobs(html, pageUrl) {
  const page = tryUrl(pageUrl);
  const pageDomain = page ? registrableDomain(page.hostname) : null;
  const pageCanon = canonicalUrlOf(String(pageUrl ?? "")) ?? String(pageUrl ?? "");
  const byCanon = new Map(); // canonical → {url (as on the page), text, posting}
  for (const a of extractAnchors(html, pageUrl, { max: 5000 })) {
    const u = tryUrl(a.url);
    if (!u || u.protocol !== "https:" || u.username || u.password) continue;
    const host = u.hostname.toLowerCase();
    const onAts = isKnownAtsHost(host);
    if (!onAts && (pageDomain === null || registrableDomain(host) !== pageDomain)) continue;
    const canon = canonicalUrlOf(u.href);
    if (!canon || canon === pageCanon) continue;
    const prior = byCanon.get(canon);
    if (prior) {
      if (isGenericText(prior.text) && !isGenericText(a.text)) prior.text = a.text;
      continue;
    }
    if (byCanon.size >= MAX_LINKS) continue;
    const cu = tryUrl(canon);
    byCanon.set(canon, { url: u.href, text: a.text, posting: !!cu && looksLikePostingUrl(cu, onAts) });
  }
  const links = [...byCanon.values()].map((v) => ({ url: v.url, text: v.text }));
  const candidates = [...byCanon.entries()].filter(([, v]) => v.posting && !isGenericText(v.text));
  const truncated = candidates.length > GENERIC_MAX_POSTINGS;
  const jobs = candidates
    .slice(0, GENERIC_MAX_POSTINGS)
    .map(([canon, v]) => finishJob({ externalId: sha1Hex(canon), title: v.text, url: v.url, workplace: workplaceFrom({ text: v.text }) }))
    .filter(Boolean);
  const text = htmlToText(html, { maxChars: 200_000 });
  return {
    jobs,
    links,
    contentHash: contentHashOf(text, [...byCanon.keys()]),
    needsAi: jobs.length < GENERIC_MIN_JOB_LINKS,
    jsShell: looksLikeJavaScriptShell(html),
    pageTitle: pageTitle(html),
    truncated,
    text,
  };
}

/**
 * Fetch and read a generic page: robots first, then the page once. Deterministic.
 * @param {{url:string}} source the stored (canonical) page URL
 * @param {{signal?:AbortSignal, fetcher?:Function}} [options]
 * @returns {Promise<{jobs:object[], complete:true, totalCount:number, companyName:string|null,
 *   contentHash:string, needsAi:boolean, links:{url:string, text:string}[]}>}
 * @throws {SourceError} blocked (robots or 401/403), needs_browser, not_found, redirected_away,
 *   platform_changed, transient fetch errors
 */
export async function readPage({ url }, { signal, fetcher = politeFetch } = {}) {
  const start = tryUrl(url);
  if (!start || start.protocol !== "https:") throw new SourceError("url_blocked", { detail: "generic_not_https" });
  await assertRobotsAllowed(start.href, { signal, fetcher });
  const res = await fetcher(start.href, { signal, accept: "html" });
  assertOkStatus(res, { api: false });
  const final = tryUrl(res.url) ?? start;
  if (final.hostname.toLowerCase() !== start.hostname.toLowerCase()) {
    // Imported lazily: index.js imports this module.
    const { detectFromUrl, detectUnsupported } = await import("./index.js");
    const to = detectFromUrl(final.href)?.platform ?? detectUnsupported(final.href);
    if (to) throw new SourceError("platform_changed", { detail: `to:${to}`, vars: { from: PLATFORM_LABELS.GENERIC_HTML, to: PLATFORM_LABELS[to] } });
    const startDomain = registrableDomain(start.hostname);
    if (startDomain === null || registrableDomain(final.hostname) !== startDomain) {
      throw new SourceError("redirected_away", { detail: `host:${final.hostname}`.slice(0, 200), vars: { host: final.hostname.toLowerCase() } });
    }
  }
  const read = await extractGenericJobs(res.text, final.href);
  if (read.jsShell && read.needsAi) throw new SourceError("needs_browser", { detail: "javascript_shell" });
  return {
    jobs: read.jobs,
    complete: true,
    totalCount: read.jobs.length,
    companyName: read.pageTitle || null,
    contentHash: read.contentHash,
    needsAi: read.needsAi,
    links: read.links,
    pageText: read.text.slice(0, AI_PAGE_TEXT_CHARS),
  };
}

// ─── F5 AI extraction (V1-24 AI part, SEC-P2-5, ENG-P2-15) ───────────────

/** Page text sent to the model (fenced as untrusted data). */
export const AI_PAGE_TEXT_CHARS = 30_000;
/** Links listed in the prompt (the only URLs the model may return). */
export const AI_PROMPT_LINKS = 500;
/**
 * "At most once per 24 h per source" (SEC-P2-5 (2)). The window is 22 h, not 24 h, so a daily
 * 06:00 check that ran a few seconds earlier than yesterday's isn't refused every other day.
 */
export const GENERIC_AI_MIN_GAP_MS = 22 * 60 * 60 * 1000;
/** At most this many extractions per source per 30 days (SEC-P2-5 (2)). */
export const GENERIC_AI_MAX_PER_30D = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Bump when the prompt or stored shape changes. */
export const GENERIC_EXTRACT_VERSION = 1;

const EXTRACT_SYSTEM = [
  "You extract the open job postings listed on one company careers page.",
  "Return JSON {postings:[{title, url, location}]}: one entry per distinct job posting the page lists.",
  "`url` must be copied exactly, character for character, from the LINKS block; never build, shorten or guess a URL. If a posting has no link in LINKS, leave it out.",
  "`location` is the posting's location as written on the page, or null. Do not include navigation, category, search or benefits links.",
  "If the page lists no postings, return {postings: []}.",
].join(" ");

function aiFail(detail) {
  return new SourceError("ai_unavailable", { detail });
}

/**
 * Jobs from AI postings, keeping only URLs that appear verbatim among the page's links.
 * @param {{title:string, url:string, location:string|null}[]} postings
 * @param {Set<string>} linkSet
 * @returns {{jobs:object[], dropped:number, kept:{title:string, url:string, location:string|null}[]}}
 */
export function jobsFromPostings(postings, linkSet) {
  const kept = [];
  const seen = new Set();
  let dropped = 0;
  for (const p of postings ?? []) {
    const url = typeof p?.url === "string" ? p.url : "";
    if (!linkSet.has(url)) {
      dropped += 1;
      continue;
    }
    const canon = canonicalUrlOf(url);
    if (!canon || seen.has(canon)) continue;
    seen.add(canon);
    kept.push({ title: String(p.title ?? ""), url, location: p.location ?? null });
  }
  const jobs = kept
    .slice(0, GENERIC_MAX_POSTINGS)
    .map((p) => finishJob({ externalId: sha1Hex(canonicalUrlOf(p.url)), title: p.title, url: p.url, locationText: p.location, workplace: workplaceFrom({ text: `${p.title} ${p.location ?? ""}` }) }))
    .filter(Boolean);
  return { jobs, dropped, kept: kept.slice(0, GENERIC_MAX_POSTINGS) };
}

/** Deterministic jobs plus AI jobs, deduplicated by externalId (deterministic first). */
function mergeJobs(a, b) {
  const seen = new Set();
  const out = [];
  for (const j of [...a, ...b]) {
    if (seen.has(j.externalId)) continue;
    seen.add(j.externalId);
    out.push(j);
  }
  return out.slice(0, GENERIC_MAX_POSTINGS);
}

/**
 * Who pays for this extraction (SEC-P2-5 (3)). The first extraction is charged to the user who
 * added the source; if that user has no AI budget (or is gone), to the earliest active watcher
 * who has one. Later extractions are background spend (userId null), only while some active
 * watcher has a budget > 0.
 * @param {{id:string, addedById:string|null, lastAiExtractAt:Date|null}} source
 * @returns {Promise<{userId:string|null}|null>} null = nobody may pay
 */
export async function genericExtractPayer(source) {
  const watches = await prisma.sourceWatch.findMany({
    where: { sourceId: source.id, hidden: false, paused: false },
    select: { userId: true, user: { select: { role: true, aiDailyBudgetCents: true, status: true } } },
    orderBy: { createdAt: "asc" },
  });
  const funded = watches.filter((w) => w.user && w.user.status !== "DISABLED" && userBudgetCents(w.user) > 0);
  if (!source.lastAiExtractAt) {
    if (source.addedById) {
      const adder = await prisma.user.findUnique({ where: { id: source.addedById }, select: { role: true, aiDailyBudgetCents: true, status: true } });
      if (adder && adder.status !== "DISABLED" && userBudgetCents(adder) > 0) return { userId: source.addedById };
    }
    return funded.length ? { userId: funded[0].userId } : null;
  }
  return funded.length ? { userId: null } : null;
}

/**
 * Per-source caps (SEC-P2-5 (2)): AiCall rows for `source.generic` with this source as subject
 * that reached the model (budget-blocked ones don't count).
 * @param {string} sourceId
 * @param {number} [now]
 * @returns {Promise<string|null>} the cap that is hit, or null
 */
export async function genericExtractCapHit(sourceId, now = Date.now()) {
  const where = { feature: AI_FEATURES.genericExtract, subjectId: sourceId, outcome: { not: "budget_blocked" } };
  const recent = await prisma.aiCall.count({ where: { ...where, createdAt: { gt: new Date(now - GENERIC_AI_MIN_GAP_MS) } } });
  if (recent > 0) return "extract_cap_24h";
  const month = await prisma.aiCall.count({ where: { ...where, createdAt: { gt: new Date(now - 30 * DAY_MS) } } });
  return month >= GENERIC_AI_MAX_PER_30D ? "extract_cap_30d" : null;
}

/**
 * Fill in a needs-AI page's postings: reuse the stored extraction for an unchanged content hash,
 * otherwise one fast-tier call within the caps, paid by `genericExtractPayer`. Stores
 * `lastExtractJson` (with the hash it belongs to) and `lastAiExtractAt` after a successful call.
 * @param {object} page a readPage result with needsAi
 * @param {{platformKey:string}} source
 * @param {{signal?:AbortSignal, deadlineAt?:number, now?:number}} options
 * @returns {Promise<object>} the page result with AI jobs merged in, `needsAi:false`, `ai:"reused"|"extracted"`
 * @throws {SourceError} ai_unavailable for every AI-side reason (never an OK with too few jobs)
 */
export async function extractWithAi(page, { platformKey }, { signal, deadlineAt, now = Date.now() } = {}) {
  const row = await prisma.companySource.findFirst({
    where: { platform: platform, platformKey },
    select: { id: true, addedById: true, lastExtractJson: true, lastAiExtractAt: true },
  });
  if (!row) throw aiFail("source_row_missing");
  const linkSet = new Set(page.links.map((l) => l.url));
  const stored = row.lastExtractJson;
  if (stored && stored.v === GENERIC_EXTRACT_VERSION && stored.contentHash === page.contentHash && Array.isArray(stored.postings)) {
    const { jobs } = jobsFromPostings(stored.postings, linkSet);
    const merged = mergeJobs(page.jobs, jobs);
    return { ...page, jobs: merged, totalCount: merged.length, needsAi: false, ai: "reused" };
  }

  const cap = await genericExtractCapHit(row.id, now);
  if (cap) throw aiFail(cap);
  const payer = await genericExtractPayer(row);
  if (!payer) throw aiFail(row.lastAiExtractAt ? "no_watcher_budget" : "no_payer_budget");
  const aiDeadline = Number.isFinite(deadlineAt) ? Math.min(deadlineAt - CHECK_PAGE_RESERVE_MS, Date.now() + AI_ATTEMPT_MS.fast) : Date.now() + AI_ATTEMPT_MS.fast;
  if (aiDeadline - Date.now() < 10_000) throw aiFail("no_time_for_ai");

  const linkLines = page.links.slice(0, AI_PROMPT_LINKS).map((l) => `${l.url}${l.text ? ` | ${l.text}` : ""}`).join("\n");
  const { rule, data } = fenceUntrusted([{ label: "page", text: page.pageText ?? "" }, { label: "links", text: linkLines }]);
  let res;
  try {
    res = await runText({
      tier: "fast", feature: AI_FEATURES.genericExtract, userId: payer.userId, subjectId: row.id,
      system: `${EXTRACT_SYSTEM}\n\n${rule}`,
      messages: [{ role: "user", content: `Extract the job postings from this careers page. The LINKS block lists every link URL on the page.\n\n${data}` }],
      maxTokens: 8000, effort: "low", outputSchema: genericPostingsSchema, signal, deadlineAt: aiDeadline,
    });
  } catch (err) {
    throw aiFail(err instanceof AiError ? `ai:${err.code}` : "ai:error");
  }
  const postings = Array.isArray(res?.json?.postings) ? res.json.postings : null;
  if (!postings) throw aiFail("ai:no_postings");
  const { jobs, dropped, kept } = jobsFromPostings(postings, linkSet);
  // Everything the model returned was invented: that's an AI failure, not "0 jobs".
  if (postings.length > 0 && kept.length === 0) throw aiFail(`ai:all_urls_unverified:${dropped}`);
  await prisma.companySource.update({
    where: { id: row.id },
    data: { lastExtractJson: { v: GENERIC_EXTRACT_VERSION, contentHash: page.contentHash, postings: kept, dropped }, lastAiExtractAt: new Date(now) },
  });
  const merged = mergeJobs(page.jobs, jobs);
  return { ...page, jobs: merged, totalCount: merged.length, needsAi: false, ai: "extracted" };
}

/**
 * The adapter contract the runner calls. A page with ≥ 3 job links is returned as read; one that
 * needs AI goes through `extractWithAi`, whose every failure is `ai_unavailable` (V1-24).
 * The runner's item deadline for GENERIC_HTML checks should be GENERIC_AI_CHECK_MS (120 s).
 * @param {{platformKey:string, url:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function, deadlineAt?:number}} [options]
 * @returns {Promise<object>} see readPage
 * @throws {SourceError}
 */
export async function fetchJobs(source, options = {}) {
  const result = await readPage(source, options);
  if (!result.needsAi) return result;
  return extractWithAi(result, source, options);
}

// ─── The $0-account limit (SEC-P2-5 (6)) ───────────────────────────────

/**
 * An account whose AI budget is $0 may watch at most GENERIC_MAX_WATCHES_FREE generic pages.
 * **Call it inside the transaction that makes a GENERIC_HTML SourceWatch visible**: the add path
 * (`companies/service.js` addCompany / addCompanySource), `/replace` and relink confirm, and
 * un-hiding a watch, right next to `assertSourceRoom`. Only for a GENERIC_HTML page. It locks the
 * user's row (FOR UPDATE) so parallel adds are serialised.
 * @param {object} db transaction client
 * @param {{userId:string, budgetCents:number, exceptSourceId?:string|null}} input `budgetCents` from
 *   `userBudgetCents(user)` (src/lib/ai/budget.js); `exceptSourceId` is a page a replace will hide
 * @returns {Promise<void>}
 * @throws {FeatureError} 409 source_limit with the generic-page message
 */
export async function assertGenericWatchRoom(db, { userId, budgetCents, exceptSourceId = null }) {
  if (Number(budgetCents) > 0) return;
  await db.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  const mine = await db.sourceWatch.count({
    where: { userId, hidden: false, source: { platform: "GENERIC_HTML" }, ...(exceptSourceId ? { sourceId: { not: exceptSourceId } } : {}) },
  });
  if (mine >= GENERIC_MAX_WATCHES_FREE) {
    throw new FeatureError(409, "source_limit", `You can watch up to ${GENERIC_MAX_WATCHES_FREE} careers pages that aren't on a job platform. Remove one to add another.`, { limit: "generic_html" });
  }
}
