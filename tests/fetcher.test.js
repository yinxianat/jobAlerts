import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { politeFetch, _resetPoliteness, hostGapMs, activeAllowList, ATS_API_HOSTS } from "#lib/sources/fetcher.js";
import { SourceError } from "#lib/sources/errors.js";

const PUBLIC = "93.184.216.34";
const lookup = vi.fn(async () => [{ address: PUBLIC, family: 4 }]);
const json = (body = "{}", status = 200, headers = {}) => ({ status, headers: { "content-type": "application/json", ...headers }, body: Buffer.from(body) });

afterEach(() => {
  _resetPoliteness();
  delete process.env.SOURCE_FETCH_ALLOWLIST;
  delete process.env.RAILWAY_ENVIRONMENT;
  vi.unstubAllEnvs();
});

describe("politeFetch", () => {
  it("gaps: 250 ms for the ATS API hosts, 1 s for anything else", () => {
    for (const h of ATS_API_HOSTS) expect(hostGapMs(h)).toBe(250);
    expect(hostGapMs("www.example.com")).toBe(1000);
    expect(hostGapMs("data.usajobs.gov")).toBe(1000);
  });

  it("serialises requests to one host and waits the gap between them", async () => {
    const starts = [];
    const transport = vi.fn(async () => {
      starts.push(Date.now());
      return json();
    });
    await Promise.all([1, 2, 3].map(() => politeFetch("https://api.lever.co/v0/postings/x", { accept: "json", transport, lookup })));
    expect(starts).toHaveLength(3);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(240);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(240);
  });

  it("different hosts do not wait for each other", async () => {
    const t0 = Date.now();
    const transport = vi.fn(async () => json());
    await Promise.all(["https://a.example/", "https://b.example/", "https://c.example/"].map((u) => politeFetch(u, { accept: "json", transport, lookup })));
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("sends the bot UA; drops a custom UA and API keys except for data.usajobs.gov", async () => {
    const transport = vi.fn(async () => json());
    await politeFetch("https://api.lever.co/x", { accept: "json", transport, lookup, headers: { "User-Agent": "me@example.test", "Authorization-Key": "k", Authorization: "Bearer x" } });
    const h1 = transport.mock.calls[0][2].headers;
    expect(h1["user-agent"]).toMatch(/^CareerPlansBot\/1\.0/);
    expect(h1).not.toHaveProperty("authorization-key");
    expect(h1).not.toHaveProperty("authorization");
    await politeFetch("https://data.usajobs.gov/api/search?Organization=AF00", { accept: "json", transport, lookup, headers: { "User-Agent": "me@example.test", "Authorization-Key": "k" } });
    const h2 = transport.mock.calls[1][2].headers;
    expect(h2["user-agent"]).toBe("me@example.test");
    expect(h2["authorization-key"]).toBe("k");
  });

  it("USAJOBS never follows a redirect off data.usajobs.gov", async () => {
    const transport = vi.fn(async () => ({ status: 302, headers: { location: "https://evil.example/" } }));
    const err = await politeFetch("https://data.usajobs.gov/api/search", { accept: "json", transport, lookup, headers: { "Authorization-Key": "k" } }).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.code).toBe("url_blocked");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("includes BASE_URL in the bot UA when set", async () => {
    vi.stubEnv("BASE_URL", "https://careerplans.example");
    const transport = vi.fn(async () => json());
    await politeFetch("https://x.example/", { accept: "json", transport, lookup });
    expect(transport.mock.calls[0][2].headers["user-agent"]).toBe("CareerPlansBot/1.0 (+https://careerplans.example/bot)");
  });

  it("returns non-2xx statuses for the adapter; retries a 429 with a short Retry-After once", async () => {
    let n = 0;
    const transport = vi.fn(async () => (++n === 1 ? json("{}", 429, { "retry-after": "0" }) : json('{"ok":1}')));
    const out = await politeFetch("https://api.ashbyhq.com/x", { accept: "json", transport, lookup });
    expect(out).toMatchObject({ status: 200, text: '{"ok":1}' });
    const t2 = vi.fn(async () => json("{}", 429, { "retry-after": "120" }));
    expect(await politeFetch("https://api.smartrecruiters.com/x", { accept: "json", transport: t2, lookup })).toMatchObject({ status: 429 });
    expect(t2).toHaveBeenCalledTimes(1);
  });

  it("maps guard failures to source codes", async () => {
    expect(await politeFetch("http://169.254.169.254/latest", { transport: vi.fn() }).catch((e) => e.code)).toBe("url_blocked");
    const slow = vi.fn(async () => {
      throw Object.assign(new Error("t"), { code: "ETIMEDOUT" });
    });
    expect(await politeFetch("https://x.example/", { transport: slow, lookup }).catch((e) => e.code)).toBe("timeout");
    const reset = vi.fn(async () => {
      throw Object.assign(new Error("r"), { code: "ECONNRESET" });
    });
    expect(await politeFetch("https://x.example/", { transport: reset, lookup }).catch((e) => e.code)).toBe("network");
    const pdf = vi.fn(async () => ({ status: 200, headers: { "content-type": "application/pdf" }, body: Buffer.from("x") }));
    expect(await politeFetch("https://x.example/", { transport: pdf, lookup }).catch((e) => e.code)).toBe("parse_error");
  });

  it("an aborted signal stops the politeness wait", async () => {
    const transport = vi.fn(async () => json());
    await politeFetch("https://h.example/", { accept: "json", transport, lookup });
    const ctrl = new AbortController();
    const p = politeFetch("https://h.example/", { accept: "json", transport, lookup, signal: ctrl.signal });
    ctrl.abort();
    expect(await p.catch((e) => e.code)).toBe("timeout");
  });
});

describe("SOURCE_FETCH_ALLOWLIST (Brief v1 change 22)", () => {
  async function withServer(fn) {
    const server = http.createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end('{"jobs":[]}');
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      return await fn(server.address().port);
    } finally {
      server.close();
    }
  }

  it("outside production, an allow-listed loopback port is reachable", async () => {
    await withServer(async (port) => {
      vi.stubEnv("NODE_ENV", "test");
      process.env.SOURCE_FETCH_ALLOWLIST = `127.0.0.1:${port}`;
      const out = await politeFetch(`http://127.0.0.1:${port}/v1/boards/x/jobs`, { accept: "json" });
      expect(out.status).toBe(200);
    });
  });

  it("production plus the allow-list → url_blocked", async () => {
    await withServer(async (port) => {
      process.env.SOURCE_FETCH_ALLOWLIST = `127.0.0.1:${port}`;
      vi.stubEnv("NODE_ENV", "production");
      expect(activeAllowList().size).toBe(0);
      expect(await politeFetch(`http://127.0.0.1:${port}/`, { accept: "json" }).catch((e) => e.code)).toBe("url_blocked");
      vi.stubEnv("NODE_ENV", "test");
      process.env.RAILWAY_ENVIRONMENT = "production";
      expect(await politeFetch(`http://127.0.0.1:${port}/`, { accept: "json" }).catch((e) => e.code)).toBe("url_blocked");
    });
  });

  it("a non-loopback allow-list entry is ignored", () => {
    vi.stubEnv("NODE_ENV", "test");
    process.env.SOURCE_FETCH_ALLOWLIST = "10.0.0.5:80,192.168.1.1:443";
    expect(activeAllowList().size).toBe(0);
  });
});
