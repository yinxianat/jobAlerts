/**
 * Display helpers for phase-2 research (UX §9.2, §9.3; Brief P2-5, V1-26, V1-27, R10).
 * Pure: no React, no fetch. Components render what these return as React text only
 * (never HTML, markdown or linkify), and links only through `verifiedLink`, which
 * takes a URL field from the API (a tool-result or probe string, never model text).
 *
 * API contract: PLANS/reviews/phase2-build-research.md §2.
 */
import { RESEARCH_SLOW_UI_MS } from "../timeouts.js";
import { US_STATES } from "../catalog/locations.js";
import { safeHref } from "./format.js";
import { PENSION_LABEL, PLATFORM_LABEL, SECTOR_LABEL } from "./status.js";

/** V1-26: research work shows "usually under a minute" and "taking longer" at 90 s. */
export const RESEARCH_EXPECTED_TEXT = "usually under a minute";
export const RESEARCH_SLOW_MS = RESEARCH_SLOW_UI_MS;

/** The server's provenance enum → the ProvenanceChip kind (null = no chip). */
export function provenanceKind(value) {
  if (value === "MEASURED") return "measured";
  if (value === "CITED") return "cited";
  if (value === "AI_JUDGMENT") return "ai_judgment";
  return null;
}

/**
 * A link from a verified URL field: `{href, host}`, or null when the URL is null or not http(s).
 * Visible text is always the host (V1-27).
 * @param {unknown} url
 * @param {unknown} [host] the API's host field, used when given
 * @returns {{href:string, host:string}|null}
 */
export function verifiedLink(url, host) {
  const href = safeHref(url);
  if (!href) return null;
  let h = typeof host === "string" && host ? host : "";
  if (!h) {
    try {
      h = new URL(href).host;
    } catch {
      h = "";
    }
  }
  return { href, host: h.replace(/^www\./, "") };
}

const STAGES = {
  gather: { step: 1, text: "searching the web" },
  extract: { step: 2, text: "reading what we found" },
  probe: { step: 3, text: "checking hiring pages" },
  verify: { step: 4, text: "verifying the results" },
};

/**
 * The WorkProgress step line for a research item's `progress = {stage}`.
 * @param {any} progress
 * @returns {string}
 */
export function researchStageLine(progress) {
  const s = progress && typeof progress === "object" ? STAGES[progress.stage] : null;
  return s ? `Step ${s.step} of 4: ${s.text}` : "";
}

export const UNVERIFIED_PAGE = "Couldn't verify a hiring page. Paste one if you know it.";

/**
 * Why a hiring page (search) or candidate (relink) is greyed. `reason` is the search field,
 * `whyNot` the relink one.
 * @param {{reason?:string|null, whyNot?:string|null, probeMessage?:string|null}} page
 * @returns {string}
 */
export function unverifiedCopy(page) {
  const why = page?.whyNot ?? page?.reason ?? null;
  if (why === "probe_quota") return "You've checked a lot of pages this hour. Try again later.";
  if (why === "probe_timeout") return "This page took too long to check.";
  if (why === "same_page") return "That's the same page that stopped working.";
  if (why === "other_company") return "That page belongs to another company in CareerPlans.";
  const extra = typeof page?.probeMessage === "string" && page.probeMessage.trim() ? ` ${page.probeMessage.trim()}` : "";
  return `${UNVERIFIED_PAGE}${extra}`;
}

function strings(list, max, cap = 200) {
  return (Array.isArray(list) ? list : [])
    .filter((t) => typeof t === "string" && t.trim())
    .slice(0, max)
    .map((t) => t.slice(0, cap));
}

/**
 * One hiring page (search) or relink candidate, ready to render.
 * @param {any} p
 */
export function pageView(p) {
  const verified = Boolean(p?.verified && p?.probeWorkItemId);
  const link = verifiedLink(p?.url, p?.host);
  const count = Number.isFinite(p?.jobCount) ? p.jobCount : null;
  return {
    probeWorkItemId: verified ? String(p.probeWorkItemId) : null,
    verified,
    link,
    host: link?.host || (typeof p?.host === "string" ? p.host : ""),
    platform: p?.platform ? PLATFORM_LABEL[p.platform] || p.platform : null,
    jobCount: count,
    countText: count == null ? null : `${count} open ${count === 1 ? "role" : "roles"}`,
    sampleTitles: strings(p?.sampleTitles, 3),
    nameMismatch: typeof p?.nameMismatch === "string" && p.nameMismatch ? p.nameMismatch.slice(0, 200) : null,
    provenance: verified ? provenanceKind(p?.provenance) || "measured" : null,
    unverifiedText: verified ? null : unverifiedCopy(p),
    reason: typeof p?.reason === "string" && p.whyNot !== undefined ? p.reason.slice(0, 160) : null,
    existingCompanyId: typeof p?.existingCompanyId === "string" ? p.existingCompanyId : null,
  };
}

/**
 * A company-search candidate card.
 * @param {any} c
 */
export function candidateView(c) {
  const pages = (Array.isArray(c?.hiringPages) ? c.hiringPages : []).map(pageView);
  const place = [typeof c?.hqCity === "string" ? c.hqCity : "", typeof c?.hqState === "string" ? c.hqState : ""].filter(Boolean).join(", ");
  const sector = c?.sectorGuess && c.sectorGuess !== "UNKNOWN" ? SECTOR_LABEL[c.sectorGuess] || null : null;
  const existing = typeof c?.existingCompanyId === "string" ? c.existingCompanyId : pages.find((p) => p.existingCompanyId)?.existingCompanyId || null;
  return {
    key: String(c?.key ?? ""),
    name: typeof c?.name === "string" && c.name ? c.name.slice(0, 120) : "Unnamed employer",
    whyThisOne: typeof c?.whyThisOne === "string" && c.whyThisOne.trim() ? c.whyThisOne.slice(0, 300) : null,
    place,
    sector,
    agency: c?.agency && typeof c.agency.name === "string" ? c.agency.name : null,
    website: verifiedLink(c?.website),
    watching: Boolean(c?.watching),
    existingCompanyId: existing,
    pages,
    selectable: pages.filter((p) => p.verified),
  };
}

/**
 * The body for POST /api/companies from one candidate's selected pages (1..5 ids, in card order).
 * @param {{selectable:Array<{probeWorkItemId:string}>}} candidate
 * @param {Set<string>|string[]} selected
 * @returns {string[]}
 */
export function selectedProbeIds(candidate, selected) {
  const set = selected instanceof Set ? selected : new Set(selected || []);
  return (candidate?.selectable || []).map((p) => p.probeWorkItemId).filter((id) => id && set.has(id)).slice(0, 5);
}

// ── Facts (F2) ─────────────────────────────────────────────────────────────

export const FACT_FIELDS = ["sector", "pension", "retirementSystem", "hqCity", "hqState", "website"];

export const FACT_LABEL = {
  sector: "Sector",
  pension: "Pension",
  retirementSystem: "Retirement system",
  hqCity: "HQ city",
  hqState: "HQ state",
  website: "Website",
};

const PENSION_VALUE = { DEFINED_BENEFIT: "Defined-benefit pension", HYBRID: "Hybrid pension", NONE: "No pension", UNKNOWN: "Unknown" };

/**
 * Display text for a fact value (enum labels, state names). Website shows its host.
 * @param {string} field
 * @param {unknown} value
 */
export function factValueText(field, value) {
  if (value == null || value === "") return "Unknown";
  const v = String(value);
  if (field === "sector") return v === "UNKNOWN" ? "Unknown" : SECTOR_LABEL[v] || v;
  if (field === "pension") return PENSION_VALUE[v] || PENSION_LABEL[v] || v;
  if (field === "hqState") return US_STATES[v] ? `${US_STATES[v]} (${v})` : v;
  if (field === "website") return verifiedLink(v)?.host || v;
  return v;
}

/**
 * One facts table row.
 * @param {any} r `{field, value, provenance, quote, sourceUrl, sourceHost}`
 */
export function factRowView(r) {
  const field = typeof r?.field === "string" ? r.field : "";
  return {
    field,
    label: FACT_LABEL[field] || field,
    value: factValueText(field, r?.value),
    websiteLink: field === "website" ? verifiedLink(r?.value) : null,
    provenance: provenanceKind(r?.provenance),
    quote: typeof r?.quote === "string" && r.quote.trim() ? r.quote.slice(0, 300) : null,
    source: verifiedLink(r?.sourceUrl, r?.sourceHost),
    basis: typeof r?.basis === "string" ? r.basis : null,
  };
}

/** Facts rows in a stable order (known fields first). */
export function factRows(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r.field === "string");
  const rank = (f) => {
    const i = FACT_FIELDS.indexOf(f);
    return i === -1 ? FACT_FIELDS.length : i;
  };
  return [...list].sort((a, b) => rank(a.field) - rank(b.field)).map(factRowView);
}

/**
 * The informational "What changed" list: fields whose value differs between the previous
 * facts and the current ones.
 * @param {Array<any>|null|undefined} before
 * @param {Array<any>|null|undefined} after
 * @returns {Array<{field:string, label:string, from:string, to:string, source:{href:string,host:string}|null}>}
 */
export function factsChanges(before, after) {
  const prev = new Map((Array.isArray(before) ? before : []).filter((r) => r?.field).map((r) => [r.field, r]));
  const next = new Map((Array.isArray(after) ? after : []).filter((r) => r?.field).map((r) => [r.field, r]));
  const fields = [...new Set([...prev.keys(), ...next.keys()])].sort((a, b) => {
    const ia = FACT_FIELDS.indexOf(a);
    const ib = FACT_FIELDS.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  const out = [];
  for (const f of fields) {
    const a = prev.get(f);
    const b = next.get(f);
    if ((a?.value ?? null) === (b?.value ?? null)) continue;
    out.push({
      field: f,
      label: FACT_LABEL[f] || f,
      from: a ? factValueText(f, a.value) : "Unknown",
      to: b ? factValueText(f, b.value) : "Unknown",
      source: b ? verifiedLink(b.sourceUrl, b.sourceHost) : null,
    });
  }
  return out;
}

/**
 * The pending-admin proposal lines: "Pension: Defined-benefit pension → Hybrid pension".
 * @param {any} proposal
 */
export function proposalLines(proposal) {
  return (Array.isArray(proposal?.fields) ? proposal.fields : [])
    .filter((p) => p && typeof p.field === "string")
    .map((p) => ({
      field: p.field,
      label: FACT_LABEL[p.field] || p.field,
      from: factValueText(p.field, p.from),
      to: factValueText(p.field, p.to ?? p.value),
      quote: typeof p.quote === "string" && p.quote.trim() ? p.quote.slice(0, 300) : null,
      provenance: provenanceKind(p.provenance),
      source: verifiedLink(p.sourceUrl, p.sourceHost),
    }));
}

/** UX §9.3: "A new value was found for Pension. An administrator will review it." */
export function proposalSentence(proposal) {
  const labels = proposalLines(proposal).map((l) => l.label);
  if (!labels.length) return "";
  const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `A new value was found for ${list}. An administrator will review it.`;
}

// ── Relink (F3) ────────────────────────────────────────────────────────────

/** V1-19: "Find fresh link" only on these source statuses. */
export const RELINK_STATUSES = Object.freeze(["BROKEN", "OUTDATED", "PLATFORM_CHANGED", "NEEDS_BROWSER"]);

/**
 * The source status a flag code sets (plan §10.4), for flags that don't carry the status
 * (Today). Mirrors `SOURCE_ERRORS[code].status` for the relink codes; tests pin it.
 */
export const RELINK_CODE_STATUS = Object.freeze({
  not_found: "BROKEN",
  redirected_away: "OUTDATED",
  platform_changed: "PLATFORM_CHANGED",
  needs_browser: "NEEDS_BROWSER",
});

/**
 * Whether "Find fresh link" is offered for a source or flag.
 * @param {{status?:string|null, code?:string|null}} s
 */
export function relinkOffered(s) {
  const status = s?.status || RELINK_CODE_STATUS[s?.code] || null;
  return RELINK_STATUSES.includes(status);
}

// ── AI judgment on matches (F6, R10) ───────────────────────────────────────

/**
 * What to show for an AI-judged match, or null when `method !== "AI"`.
 * Dealbreakers only when the match is hidden (by the AI or the rules).
 * @param {{method?:string, aiReasons?:any, hidden?:boolean}} match
 * @returns {{reasons:string[], dealbreakers:string[]}|null}
 */
export function aiJudgmentView(match) {
  if (match?.method !== "AI") return null;
  const ar = match.aiReasons && typeof match.aiReasons === "object" ? match.aiReasons : {};
  const text = (r) => (typeof r === "string" ? r : r && typeof r === "object" && typeof r.reason === "string" ? r.reason : "");
  const reasons = (Array.isArray(ar.reasons) ? ar.reasons : []).map(text).filter((t) => t.trim()).slice(0, 3).map((t) => t.slice(0, 160));
  const hidden = Boolean(match.hidden || ar.hide);
  const dealbreakers = hidden
    ? (Array.isArray(ar.dealbreakers) ? ar.dealbreakers : []).map(text).filter((t) => t.trim()).slice(0, 5).map((t) => t.slice(0, 160))
    : [];
  return { reasons, dealbreakers };
}

// ── Admin ──────────────────────────────────────────────────────────────────

/**
 * A company id from a pasted `/companies/{id}` link, or the id itself (admin facts lookup).
 * @param {unknown} input
 * @returns {string|null}
 */
export function companyIdFrom(input) {
  const v = String(input || "").trim();
  const m = /\/companies\/([A-Za-z0-9_-]{1,64})(?:[/?#]|$)/.exec(v);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
}
