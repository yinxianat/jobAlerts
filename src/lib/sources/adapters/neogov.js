/**
 * NEOGOV (governmentjobs.com) agency feeds (V1-22, ENG-P2-11). Endpoint verified live by the Lead
 * on 2026-12-03 (endpoint table in PLANS/reviews/phase2-brief-review-lead.md §4):
 * `GET https://www.governmentjobs.com/SearchEngine/JobsFeed?agency={key}` → 200 `text/xml` RSS 2.0
 * with the `joblisting:` namespace, the **whole list in one response** (no paging; LA County is
 * 11.2 MB, hence the 16 MB cap). Per item: `guid`/`link`, `title`, `description` (HTML),
 * `pubDate`, `jobId`, `minimumSalary`, `maximumSalary`, `salaryInterval`, `department`,
 * `division`, `location`, … An agency without a feed answers **200** `<Error>…</Error>`, which
 * maps to `not_found` (or `redirected_away` when the agency's careers page 302s to the homepage,
 * which is what an unknown agency does).
 *
 * XML is parsed with fast-xml-parser 5.12.1 (exact pin) with `processEntities:false`, and any
 * DOCTYPE/ENTITY declaration is refused before parsing, so no DTD or entity expansion can run.
 * Entities in values are decoded by our own `decodeEntities` (numeric + a fixed named table).
 */
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { politeFetch } from "../fetcher.js";
import { SourceError } from "../errors.js";
import { cleanLine, decodeEntities, htmlToText } from "../../extract.js";
import { MAX_JSON_BYTES } from "../../url-guard.js";
import { assertOkStatus, finishJob, parseDate, postingUrl, salaryInt, tryUrl, uniqueJobs, workplaceFrom } from "./common.js";

export const platform = "NEOGOV";
/** The only host this adapter ever calls (constant API host, TECHNICAL §5.1). */
export const NEOGOV_HOST = "www.governmentjobs.com";
const ORIGIN = `https://${NEOGOV_HOST}`;
/** Agency keys as they appear in `/careers/{key}` (ENG-P2-11). */
export const NEOGOV_KEY_PATTERN = /^[a-z0-9_-]{1,60}$/;
/** Same cap as JSON (ENG-P2-11): the biggest counties are > 2 MB. */
export const NEOGOV_MAX_BYTES = MAX_JSON_BYTES;

const PERIODS = { year: "YEAR", yearly: "YEAR", annual: "YEAR", annually: "YEAR", month: "MONTH", monthly: "MONTH", hour: "HOUR", hourly: "HOUR", week: "WEEK", weekly: "WEEK", biweekly: "BIWEEKLY", "bi-weekly": "BIWEEKLY", day: "DAY", daily: "DAY" };

/**
 * `governmentjobs.com/careers/{key}` (and its job pages), or the feed URL itself.
 * @param {string} raw
 * @returns {{platformKey:string}|null}
 */
export function matchUrl(raw) {
  const u = tryUrl(raw);
  if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) return null;
  const host = u.hostname.toLowerCase();
  if (host !== NEOGOV_HOST && host !== "governmentjobs.com") return null;
  let key = null;
  const m = /^\/careers\/([^/?#]+)/i.exec(u.pathname);
  if (m) key = m[1];
  else if (/^\/searchengine\/jobsfeed\/?$/i.test(u.pathname)) key = u.searchParams.get("agency");
  key = typeof key === "string" ? key.toLowerCase() : null;
  return key && NEOGOV_KEY_PATTERN.test(key) ? { platformKey: key } : null;
}

/** @param {string} platformKey @returns {string} the agency's careers page, stored as the source URL */
export function canonicalUrl(platformKey) {
  return `${ORIGIN}/careers/${encodeURIComponent(platformKey)}`;
}

const parser = new XMLParser({
  processEntities: false,
  htmlEntities: false,
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  isArray: (_name, jpath) => jpath === "rss.channel.item",
});

/**
 * Parse a feed body. Refuses any DTD before the parser sees it.
 * @param {string} text
 * @param {number} [httpStatus]
 * @returns {{error:string}|{channel:object}}
 * @throws {SourceError} parse_error
 */
export function parseFeed(text, httpStatus) {
  const s = String(text ?? "");
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new SourceError("parse_error", { httpStatus, detail: "xml_dtd_refused" });
  // The parser is lenient (an unclosed tag still parses), so a truncated feed must fail here
  // instead of looking like a shorter list.
  if (XMLValidator.validate(s) !== true) throw new SourceError("parse_error", { httpStatus, detail: "invalid_xml" });
  let doc;
  try {
    doc = parser.parse(s);
  } catch {
    throw new SourceError("parse_error", { httpStatus, detail: "invalid_xml" });
  }
  if (doc && typeof doc === "object" && Object.prototype.hasOwnProperty.call(doc, "Error")) return { error: cleanLine(doc.Error, 200) };
  const channel = doc?.rss?.channel;
  if (!channel || typeof channel !== "object") throw new SourceError("parse_error", { httpStatus, detail: "no_rss_channel" });
  return { channel };
}

/** Case-insensitive field read; a text node may arrive as a string or (rarely) a number. */
function field(item, name) {
  for (const [k, v] of Object.entries(item)) {
    if (k.toLowerCase() === name.toLowerCase()) {
      if (typeof v === "string") return v;
      if (typeof v === "number") return String(v);
      if (v && typeof v === "object" && typeof v["#text"] === "string") return v["#text"];
      return "";
    }
  }
  return "";
}

function salaryOf(item) {
  const min = salaryInt(field(item, "minimumSalary"));
  const max = salaryInt(field(item, "maximumSalary"));
  const interval = field(item, "salaryInterval").trim().toLowerCase();
  return { salaryMin: min, salaryMax: max, salaryPeriod: PERIODS[interval] ?? (interval ? interval.toUpperCase().slice(0, 30) : null) };
}

function jobFrom(item, key) {
  if (!item || typeof item !== "object") return null;
  const link = field(item, "link") || field(item, "guid");
  const jobId = field(item, "jobId").trim() || (/\/jobs\/(\d{1,20})/.exec(link)?.[1] ?? "");
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(jobId)) return null;
  const location = field(item, "location");
  // Values arrive entity-encoded (processEntities:false): decode once, then strip tags.
  const description = htmlToText(decodeEntities(field(item, "description"))) || htmlToText(decodeEntities(field(item, "examplesofduties")));
  return finishJob({
    externalId: jobId,
    title: field(item, "title"),
    url: postingUrl(decodeEntities(link), `${canonicalUrl(key)}/jobs/${encodeURIComponent(jobId)}`),
    locationText: location,
    locations: location ? [{ name: cleanLine(location, 200) }] : null,
    workplace: workplaceFrom({ text: location }),
    department: field(item, "department") || field(item, "division") || null,
    descriptionText: description,
    ...salaryOf(item),
    postedAt: parseDate(field(item, "pubDate")),
  });
}

/**
 * After a 200 `<Error>`: an unknown agency's careers page 302s to the homepage
 * (redirected_away); a real agency with its feed switched off keeps its page (not_found).
 */
async function classifyFeedError(key, { signal, fetcher, detail }) {
  let page;
  try {
    page = await fetcher(canonicalUrl(key), { signal, accept: "html" });
  } catch {
    return new SourceError("not_found", { detail });
  }
  const final = tryUrl(page?.url);
  const stillAgency = final && final.hostname.toLowerCase() === NEOGOV_HOST && final.pathname.toLowerCase().startsWith(`/careers/${key}`);
  if (final && !stillAgency) return new SourceError("redirected_away", { detail: `${detail};host:${final.hostname}`.slice(0, 200), vars: { host: final.hostname.toLowerCase() } });
  return new SourceError("not_found", { detail });
}

/**
 * @param {{platformKey:string}} source
 * @param {{signal?:AbortSignal, fetcher?:Function}} [options]
 * @returns {Promise<{jobs:object[], complete:boolean, totalCount:number, companyName:string|null}>}
 * @throws {SourceError}
 */
export async function fetchJobs({ platformKey }, { signal, fetcher = politeFetch } = {}) {
  if (typeof platformKey !== "string" || !NEOGOV_KEY_PATTERN.test(platformKey)) throw new SourceError("not_found", { detail: "invalid_platform_key" });
  const key = platformKey;
  const res = await fetcher(`${ORIGIN}/SearchEngine/JobsFeed?agency=${encodeURIComponent(key)}`, { signal, accept: "xml", maxBytes: NEOGOV_MAX_BYTES });
  assertOkStatus(res);
  const feed = parseFeed(res.text, res.status);
  if ("error" in feed) throw await classifyFeedError(key, { signal, fetcher, detail: "feed_error" });
  const items = Array.isArray(feed.channel.item) ? feed.channel.item : [];
  const jobs = uniqueJobs(items.map((item) => jobFrom(item, key)));
  const title = typeof feed.channel.title === "string" ? cleanLine(feed.channel.title, 160).replace(/\s+jobs$/i, "") : "";
  return { jobs, complete: true, totalCount: jobs.length, companyName: title || null };
}
