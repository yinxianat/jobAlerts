// QA-owned mock job-board server for the e2e suite (127.0.0.1:4555).
//
// The app is started with SOURCE_API_BASE_OVERRIDE=http://127.0.0.1:4555, so a request for a
// vendor API host arrives here as `/<vendor host><path>` (src/lib/sources/fetcher.js apiOverrideUrl).
//
// Boards are in memory, keyed by `<platform>:<key>`. Tests switch a board's state with
//   PUT  /__boards/<platform>/<key>   {mode, jobs?, generate?, delayMs?, companyName?}
//   GET  /__boards/<platform>/<key>   → {hits, board}
//   POST /__reset
// mode: "ok" (serve jobs) | "404" | "500" | "malformed" (truncated JSON) | "wrongshape" (valid JSON, wrong shape)
// jobs: [{id, title, location?, content?, updatedAt?}]; `generate: N` makes N synthetic jobs.
// Unknown boards: Greenhouse/Lever/Ashby → 404 like the vendors; SmartRecruiters → 200 empty list
// (what SmartRecruiters really returns for an unknown company). Fixture boards from
// tests/fixtures/sources are served for greenhouse/airbnb, lever/palantir, ashby/ramp and
// smartrecruiters/Ubisoft2 unless overridden.
import http from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const PORT = Number(process.env.MOCK_PORT || 4555);
const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.resolve(here, "../../tests/fixtures/sources");
const fx = (p) => readFileSync(path.join(fixtures, p), "utf8");

const boards = new Map();
const hits = new Map();

function syntheticJobs(n, prefix = "Software Engineer", idBase = 900000) {
  return Array.from({ length: n }, (_, i) => ({ id: idBase + i, title: `${prefix} ${i + 1}`, location: "Remote (US)", content: `Job ${i + 1}` }));
}

function jobsOf(board) {
  if (board.generate) return syntheticJobs(board.generate, board.generatePrefix, board.idBase);
  return board.jobs ?? [];
}

function greenhouseBody(board, key) {
  const jobs = jobsOf(board).map((j) => ({
    id: j.id,
    title: j.title,
    absolute_url: `https://job-boards.greenhouse.io/${key}/jobs/${j.id}`,
    location: { name: j.location ?? "Remote (US)" },
    updated_at: j.updatedAt ?? "2026-11-20T10:00:00-05:00",
    first_published: j.firstPublished ?? "2026-11-20T10:00:00-05:00",
    company_name: board.companyName ?? `QA ${key}`,
    content: j.content ?? `&lt;p&gt;${j.title} at ${key}&lt;/p&gt;`,
    departments: [{ name: "Engineering" }],
    offices: [],
  }));
  return { jobs, meta: { total: jobs.length } };
}

function leverBody(board, key, url) {
  const all = jobsOf(board).map((j) => ({
    id: String(j.id),
    text: j.title,
    hostedUrl: `https://jobs.lever.co/${key}/${j.id}`,
    categories: { location: j.location ?? "Remote (US)", team: "Engineering", commitment: "Full-time" },
    createdAt: 1763650000000,
    descriptionPlain: j.content ?? j.title,
    workplaceType: "remote",
  }));
  const skip = Number(url.searchParams.get("skip") || 0);
  const limit = Number(url.searchParams.get("limit") || 100);
  return all.slice(skip, skip + limit);
}

function ashbyBody(board) {
  return {
    apiVersion: "1",
    jobs: jobsOf(board).map((j) => ({
      id: String(j.id),
      title: j.title,
      location: j.location ?? "Remote (US)",
      isListed: true,
      isRemote: true,
      jobUrl: `https://jobs.ashbyhq.com/qa/${j.id}`,
      publishedAt: "2026-11-20T10:00:00.000Z",
      descriptionPlain: j.content ?? j.title,
      department: "Engineering",
    })),
  };
}

function srBody(board, key, url) {
  const all = jobsOf(board).map((j) => ({
    id: String(j.id),
    name: j.title,
    company: { identifier: key, name: board.companyName ?? `QA ${key}` },
    releasedDate: "2026-11-20T10:00:00.000Z",
    location: { city: "Austin", region: "TX", country: "us", remote: true, fullLocation: j.location ?? "Remote (US)" },
    department: { label: "Engineering" },
  }));
  const offset = Number(url.searchParams.get("offset") || 0);
  const limit = Number(url.searchParams.get("limit") || 100);
  return { offset, limit, totalFound: all.length, content: all.slice(offset, offset + limit) };
}

function route(u) {
  const p = u.pathname;
  let m;
  if ((m = /^\/boards-api\.greenhouse\.io\/v1\/boards\/([^/]+)\/jobs$/.exec(p))) return { platform: "greenhouse", key: decodeURIComponent(m[1]) };
  if ((m = /^\/api(?:\.eu)?\.lever\.co\/v0\/postings\/([^/]+)$/.exec(p))) return { platform: "lever", key: decodeURIComponent(m[1]) };
  if ((m = /^\/api\.ashbyhq\.com\/posting-api\/job-board\/([^/]+)$/.exec(p))) return { platform: "ashby", key: decodeURIComponent(m[1]) };
  if ((m = /^\/api\.smartrecruiters\.com\/v1\/companies\/([^/]+)\/postings$/.exec(p))) return { platform: "smartrecruiters", key: decodeURIComponent(m[1]) };
  return null;
}

function fixtureFor(platform, key) {
  if (platform === "greenhouse" && key === "airbnb") return fx("greenhouse/jobs.json");
  if (platform === "lever" && key === "palantir") return fx("lever/page.json");
  if (platform === "ashby" && key === "ramp") return fx("ashby/board.json");
  if (platform === "smartrecruiters" && key === "Ubisoft2") return fx("smartrecruiters/page.json");
  return null;
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "content-type": type });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  if (u.pathname === "/__health") return send(res, 200, { ok: true });
  if (u.pathname === "/__reset" && req.method === "POST") {
    boards.clear();
    hits.clear();
    return send(res, 200, { ok: true });
  }
  let m;
  if ((m = /^\/__boards\/([^/]+)\/([^/]+)$/.exec(u.pathname))) {
    const id = `${m[1]}:${decodeURIComponent(m[2])}`;
    if (req.method === "PUT") {
      let raw = "";
      for await (const c of req) raw += c;
      boards.set(id, JSON.parse(raw || "{}"));
      return send(res, 200, { ok: true });
    }
    return send(res, 200, { hits: hits.get(id) ?? 0, board: boards.get(id) ?? null });
  }

  const r = route(u);
  if (!r) return send(res, 404, { error: "mock: unknown path", path: u.pathname });
  const id = `${r.platform}:${r.key}`;
  hits.set(id, (hits.get(id) ?? 0) + 1);
  const board = boards.get(id);
  if (board?.delayMs) await sleep(board.delayMs);
  if (!board) {
    const f = fixtureFor(r.platform, r.key);
    if (f) return send(res, 200, f);
    if (r.platform === "smartrecruiters") return send(res, 200, { offset: 0, limit: 100, totalFound: 0, content: [] });
    if (r.platform === "ashby") return send(res, 404, "Not Found", "text/plain");
    if (r.platform === "lever") return send(res, 404, { ok: false, error: "Document not found" });
    return send(res, 404, { status: 404, error: "Job not found" });
  }
  switch (board.mode ?? "ok") {
    case "404":
      if (r.platform === "ashby") return send(res, 404, "Not Found", "text/plain");
      return send(res, 404, { status: 404, error: "Job not found" });
    case "500":
      return send(res, 500, "<html><body>Internal Server Error</body></html>", "text/html");
    case "malformed":
      return send(res, 200, '{"jobs": [{"id": 1, "title": "Trunc');
    case "wrongshape":
      return send(res, 200, { postings: "nope" });
    default:
      break;
  }
  if (r.platform === "greenhouse") return send(res, 200, greenhouseBody(board, r.key));
  if (r.platform === "lever") return send(res, 200, leverBody(board, r.key, u));
  if (r.platform === "ashby") return send(res, 200, ashbyBody(board));
  return send(res, 200, srBody(board, r.key, u));
});

server.listen(PORT, "127.0.0.1", () => console.log(`[mock-boards] listening on 127.0.0.1:${PORT}`));
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
