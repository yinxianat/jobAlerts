import { describe, it, expect, vi } from "vitest";
// Adapted from AhaReading tests/url-guard.test.js on 2026-11-27: safeFetch → guardedRequest (Brief v1 change 19).
import { isPrivateAddress, parsePublicUrl, resolvePublicAddresses, assertPublicUrl, guardedRequest, pinnedLookup, parseLoopbackAllowList, UrlGuardError, MAX_JSON_BYTES, MAX_BYTES, FETCH_TIMEOUT_MS, JSON_TYPES } from "#lib/url-guard.js";

const PUBLIC_V4 = "93.184.216.34";
const lookupTo = (...addresses) => vi.fn(async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));

describe("isPrivateAddress — IPv4", () => {
  const blocked = [
    "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.1.2.3",
    "169.254.169.254", "169.254.0.1", "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.168.255.255",
    "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.51.100.7", "203.0.113.9", "224.0.0.1", "239.255.255.250", "240.0.0.1", "255.255.255.255",
  ];
  const allowed = [PUBLIC_V4, "8.8.8.8", "1.1.1.1", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "192.169.0.1", "11.0.0.1"];
  for (const ip of blocked) it(`blocks ${ip}`, () => expect(isPrivateAddress(ip)).toBe(true));
  for (const ip of allowed) it(`allows ${ip}`, () => expect(isPrivateAddress(ip)).toBe(false));
});

describe("isPrivateAddress — IPv6", () => {
  const blocked = [
    "::", "::1", "0:0:0:0:0:0:0:1", "fc00::1", "fd12:3456:789a::1", "fe80::1", "fe80::1%en0", "febf::1", "fec0::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "::ffff:7f00:1", "::ffff:192.168.1.1", "::127.0.0.1",
    "64:ff9b::a00:1", "2001:db8::1", "2002:7f00:1::", "2002:0a00:0001::1", "2001:0000:4136:e378::1", "100::1", "not-an-ip", "",
  ];
  const allowed = ["2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:93.184.216.34", "::ffff:5db8:d822", "2002:5db8:d822::1"];
  for (const ip of blocked) it(`blocks ${ip || "(empty)"}`, () => expect(isPrivateAddress(ip)).toBe(true));
  for (const ip of allowed) it(`allows ${ip}`, () => expect(isPrivateAddress(ip)).toBe(false));
});

describe("parsePublicUrl", () => {
  const code = (fn) => {
    try {
      fn();
      return "ok";
    } catch (e) {
      return e instanceof UrlGuardError ? e.code : `other:${e.message}`;
    }
  };

  it("accepts http/https on default ports and 80/443", () => {
    for (const u of ["https://example.com/a", "http://example.com", "https://example.com:443/x", "http://example.com:80/"]) {
      expect(code(() => parsePublicUrl(u))).toBe("ok");
    }
  });

  it("rejects non-http schemes", () => {
    for (const u of ["file:///etc/passwd", "ftp://example.com", "gopher://example.com", "javascript:alert(1)", "data:text/html,hi", "ws://example.com"]) {
      expect(code(() => parsePublicUrl(u))).toBe("url_blocked");
    }
  });

  it("rejects other ports and credentials", () => {
    for (const u of ["http://example.com:5432", "https://example.com:8443", "http://example.com:22", "https://user:pass@example.com/"]) {
      expect(code(() => parsePublicUrl(u))).toBe("url_blocked");
    }
  });

  it("rejects private literals incl. tricky encodings", () => {
    for (const u of ["http://127.0.0.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://2130706433/", "http://0x7f.1/", "http://0/", "http://169.254.169.254/latest/meta-data", "http://[fd00::1]/", "http://10.1.2.3/"]) {
      expect(code(() => parsePublicUrl(u))).toBe("url_blocked");
    }
  });

  it("rejects garbage and overlong input", () => {
    expect(code(() => parsePublicUrl("not a url"))).toBe("url_blocked");
    expect(code(() => parsePublicUrl(""))).toBe("url_blocked");
    expect(code(() => parsePublicUrl(`https://example.com/${"a".repeat(2100)}`))).toBe("url_blocked");
    expect(code(() => parsePublicUrl(42))).toBe("url_blocked");
  });
});

describe("DNS checks", () => {
  it("resolves with all:true and accepts only all-public answers", async () => {
    const lookup = lookupTo(PUBLIC_V4, "2606:4700:4700::1111");
    await expect(resolvePublicAddresses("example.com", { lookup })).resolves.toHaveLength(2);
    expect(lookup).toHaveBeenCalledWith("example.com", expect.objectContaining({ all: true }));
  });

  it("rejects a host if ANY record is private (rebinding/mixed answers)", async () => {
    await expect(resolvePublicAddresses("evil.test", { lookup: lookupTo(PUBLIC_V4, "127.0.0.1") })).rejects.toMatchObject({ code: "url_blocked" });
    await expect(resolvePublicAddresses("evil.test", { lookup: lookupTo("::ffff:10.0.0.5") })).rejects.toMatchObject({ code: "url_blocked" });
    await expect(assertPublicUrl("http://localhost/", { lookup: lookupTo("127.0.0.1", "::1") })).rejects.toMatchObject({ code: "url_blocked" });
  });

  it("DNS failure → url_unreachable", async () => {
    const lookup = vi.fn(async () => {
      throw Object.assign(new Error("nx"), { code: "ENOTFOUND" });
    });
    await expect(resolvePublicAddresses("nope.invalid", { lookup })).rejects.toMatchObject({ code: "url_unreachable" });
  });

  it("pinnedLookup only ever answers with vetted public addresses", () => {
    const lookup = pinnedLookup([{ address: PUBLIC_V4, family: 4 }]);
    const one = vi.fn();
    lookup("example.com", {}, one);
    expect(one).toHaveBeenCalledWith(null, PUBLIC_V4, 4);
    const all = vi.fn();
    lookup("example.com", { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [{ address: PUBLIC_V4, family: 4 }]);
    const bad = vi.fn();
    pinnedLookup([{ address: "127.0.0.1", family: 4 }])("x", {}, bad);
    expect(bad.mock.calls[0][0]).toBeInstanceOf(Error);
  });
});

describe("guardedRequest", () => {
  const html = (body, extra = {}) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8", ...extra }, body: Buffer.from(body) });

  it("fetches a public page via the vetted addresses", async () => {
    const transport = vi.fn(async () => html("<p>hi</p>"));
    const out = await guardedRequest("https://example.com/a#frag", { lookup: lookupTo(PUBLIC_V4), transport });
    expect(out).toMatchObject({ url: "https://example.com/a", text: "<p>hi</p>" });
    expect(transport.mock.calls[0][1]).toEqual([{ address: PUBLIC_V4, family: 4 }]);
  });

  it("re-checks every redirect hop and blocks a redirect to a private address", async () => {
    const transport = vi.fn(async (url) =>
      url.hostname === "example.com" ? { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } } : html("secret")
    );
    await expect(guardedRequest("https://example.com/", { lookup: lookupTo(PUBLIC_V4), transport })).rejects.toMatchObject({ code: "url_blocked" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("blocks a redirect to a hostname that resolves privately", async () => {
    const lookup = vi.fn(async (host) => [{ address: host === "internal.example" ? "10.0.0.7" : PUBLIC_V4, family: 4 }]);
    const transport = vi.fn(async () => ({ status: 301, headers: { location: "http://internal.example/admin" } }));
    await expect(guardedRequest("https://example.com/", { lookup, transport })).rejects.toMatchObject({ code: "url_blocked" });
  });

  it("blocks redirects to non-http schemes and other ports", async () => {
    for (const location of ["file:///etc/passwd", "http://example.org:6379/", "gopher://x/"]) {
      const transport = vi.fn(async () => ({ status: 307, headers: { location } }));
      await expect(guardedRequest("https://example.com/", { lookup: lookupTo(PUBLIC_V4), transport })).rejects.toMatchObject({ code: "url_blocked" });
    }
  });

  it("follows up to 3 redirects, then gives up", async () => {
    let n = 0;
    const transport = vi.fn(async () => ({ status: 302, headers: { location: `/hop${++n}` } }));
    await expect(guardedRequest("https://example.com/", { lookup: lookupTo(PUBLIC_V4), transport })).rejects.toMatchObject({ code: "url_unreachable", detail: "too_many_redirects" });
    expect(transport).toHaveBeenCalledTimes(4);

    let m = 0;
    const ok = vi.fn(async () => (++m <= 3 ? { status: 302, headers: { location: `/hop${m}` } } : html("done")));
    await expect(guardedRequest("https://example.com/", { lookup: lookupTo(PUBLIC_V4), transport: ok })).resolves.toMatchObject({ url: "https://example.com/hop3" });
  });

  it("rejects non-text content types and error statuses", async () => {
    const pdf = vi.fn(async () => ({ status: 200, headers: { "content-type": "application/pdf" }, body: Buffer.from("%PDF") }));
    await expect(guardedRequest("https://example.com/x.pdf", { lookup: lookupTo(PUBLIC_V4), transport: pdf })).rejects.toMatchObject({ code: "url_not_readable" });
    // Error statuses are returned (adapters map them before parsing, ENG-21), whatever their type.
    const e404 = vi.fn(async () => ({ status: 404, headers: { "content-type": "text/plain" }, body: Buffer.from("Not Found") }));
    await expect(guardedRequest("https://example.com/x", { lookup: lookupTo(PUBLIC_V4), transport: e404, allowedTypes: JSON_TYPES })).resolves.toMatchObject({ status: 404, text: "Not Found" });
  });

  it("maps transport timeouts and resets to url_unreachable", async () => {
    const t = vi.fn(async () => {
      throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
    });
    await expect(guardedRequest("https://example.com/", { lookup: lookupTo(PUBLIC_V4), transport: t })).rejects.toMatchObject({ code: "url_unreachable" });
  });

  it("never touches the network for a blocked literal", async () => {
    const transport = vi.fn();
    await expect(guardedRequest("http://127.0.0.1:80/", { transport })).rejects.toMatchObject({ code: "url_blocked" });
    await expect(guardedRequest("http://[::ffff:a9fe:a9fe]/", { transport })).rejects.toMatchObject({ code: "url_blocked" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("real transport refuses a local server without an allow-list", async () => {
    // A local server is loopback, so the guard must refuse it even when DNS is "public".
    const http = await import("node:http");
    const server = http.createServer((req, res) => res.end("x")).listen(0);
    const port = server.address().port;
    try {
      await expect(guardedRequest(`http://127.0.0.1:${port}/`)).rejects.toMatchObject({ code: "url_blocked" });
      // A hostname whose DNS answer is loopback is refused before any socket opens.
      await expect(guardedRequest("http://sneaky.example/", { lookup: lookupTo("127.0.0.1") })).rejects.toMatchObject({ code: "url_blocked" });
    } finally {
      server.close();
    }
  });
});

describe("round-2 url-guard", () => {
  it("[SEC-7] blocks the IPv4-translated ::ffff:0:0/96 form when it embeds a private v4", () => {
    expect(isPrivateAddress("::ffff:0:7f00:1")).toBe(true);
    expect(isPrivateAddress("::ffff:0:a9fe:a9fe")).toBe(true);
    expect(parsePublicUrl.bind(null, "http://[::ffff:0:7f00:1]/")).toThrow(UrlGuardError);
  });

  it("[SEC-6][ENG-27] a DNS lookup that never answers fails as url_unreachable within the timeout", async () => {
    const lookup = vi.fn(() => new Promise(() => {}));
    const started = Date.now();
    await expect(resolvePublicAddresses("slow.example", { lookup, timeoutMs: 50 })).rejects.toMatchObject({ code: "url_unreachable", detail: "dns_timeout" });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("guardedRequest: CareerPlans adaptations (ENG-1, SEC-7)", () => {
  const json = (body, status = 200) => ({ status, headers: { "content-type": "application/json; charset=utf-8" }, body: Buffer.from(body) });

  it("uses the adapter limits from the timeout table: 10 s, 2 MB HTML, 16 MB JSON", () => {
    expect(FETCH_TIMEOUT_MS).toBe(10_000);
    expect(MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(MAX_JSON_BYTES).toBe(16 * 1024 * 1024);
  });

  it("accepts JSON when asked, refuses it by default", async () => {
    const transport = vi.fn(async () => json('{"a":1}'));
    await expect(guardedRequest("https://api.example.com/x", { lookup: lookupTo(PUBLIC_V4), transport, allowedTypes: JSON_TYPES })).resolves.toMatchObject({ status: 200, text: '{"a":1}' });
    await expect(guardedRequest("https://api.example.com/x", { lookup: lookupTo(PUBLIC_V4), transport })).rejects.toMatchObject({ code: "url_not_readable" });
  });

  it("sends method, body, custom headers and the given user agent", async () => {
    const transport = vi.fn(async () => json("{}"));
    await guardedRequest("https://api.example.com/x", { lookup: lookupTo(PUBLIC_V4), transport, allowedTypes: JSON_TYPES, method: "POST", body: '{"q":1}', headers: { "Content-Type": "application/json", "X-Key": "k" }, userAgent: "Bot/1" });
    const opts = transport.mock.calls[0][2];
    expect(opts).toMatchObject({ method: "POST", body: '{"q":1}' });
    expect(opts.headers).toMatchObject({ "content-type": "application/json", "x-key": "k", "user-agent": "Bot/1", "content-length": "7" });
  });

  it("drops authorization, cookies and custom headers when a redirect changes host", async () => {
    const transport = vi.fn(async (url) => (url.hostname === "a.example" ? { status: 302, headers: { location: "https://b.example/next" } } : json("{}")));
    await guardedRequest("https://a.example/x", {
      lookup: lookupTo(PUBLIC_V4), transport, allowedTypes: JSON_TYPES,
      headers: { Authorization: "Bearer zzz", "Authorization-Key": "k", Cookie: "c=1", "X-Custom": "1", Accept: "application/json" },
      userAgent: "Bot/1",
    });
    const second = transport.mock.calls[1][2].headers;
    expect(second).not.toHaveProperty("authorization");
    expect(second).not.toHaveProperty("authorization-key");
    expect(second).not.toHaveProperty("cookie");
    expect(second).not.toHaveProperty("x-custom");
    expect(second.accept).toBe("application/json");
  });

  it("keeps headers on a same-host redirect", async () => {
    const transport = vi.fn(async (url) => (url.pathname === "/x" ? { status: 307, headers: { location: "/y" } } : json("{}")));
    await guardedRequest("https://a.example/x", { lookup: lookupTo(PUBLIC_V4), transport, allowedTypes: JSON_TYPES, headers: { "X-Key": "k" } });
    expect(transport.mock.calls[1][2].headers["x-key"]).toBe("k");
  });

  it("turns 301/302/303 into a body-less GET, keeps the method on 307", async () => {
    for (const [status, method, hasBody] of [[301, "GET", false], [302, "GET", false], [303, "GET", false], [307, "POST", true]]) {
      const transport = vi.fn(async (url) => (url.pathname === "/x" ? { status, headers: { location: "/y" } } : json("{}")));
      await guardedRequest("https://a.example/x", { lookup: lookupTo(PUBLIC_V4), transport, allowedTypes: JSON_TYPES, method: "POST", body: "{}", headers: { "content-type": "application/json" } });
      const opts = transport.mock.calls[1][2];
      expect(opts.method).toBe(method);
      expect(opts.body !== undefined).toBe(hasBody);
    }
  });

  it("sameHostRedirectsOnly refuses a redirect off the first host before connecting", async () => {
    const transport = vi.fn(async () => ({ status: 302, headers: { location: "https://elsewhere.example/" } }));
    await expect(guardedRequest("https://data.usajobs.gov/api/search", { lookup: lookupTo(PUBLIC_V4), transport, allowedTypes: JSON_TYPES, sameHostRedirectsOnly: true })).rejects.toMatchObject({ code: "url_blocked", detail: "redirect_off_host" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("an aborted signal fails as url_unreachable", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const transport = vi.fn(async () => {
      throw Object.assign(new Error("aborted"), { code: "ABORT_ERR" });
    });
    await expect(guardedRequest("https://a.example/", { lookup: lookupTo(PUBLIC_V4), transport, signal: ctrl.signal })).rejects.toMatchObject({ code: "url_unreachable", detail: "aborted" });
  });

  it("parseLoopbackAllowList keeps only exact loopback host:port entries", () => {
    expect([...parseLoopbackAllowList("127.0.0.1:4555, localhost:4556,[::1]:4557,10.0.0.1:80,example.com:443,127.0.0.1,127.0.0.1:99999")]).toEqual(["127.0.0.1:4555", "localhost:4556", "::1:4557"]);
    expect(parseLoopbackAllowList(undefined).size).toBe(0);
  });

  it("real transport: an allow-listed loopback port is reachable, any other port is not", async () => {
    const httpMod = await import("node:http");
    const server = httpMod.createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ua: req.headers["user-agent"], method: req.method }));
    }).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = server.address().port;
    try {
      const allowList = parseLoopbackAllowList(`127.0.0.1:${port}`);
      const out = await guardedRequest(`http://127.0.0.1:${port}/x`, { allowList, allowedTypes: JSON_TYPES, userAgent: "Bot/1" });
      expect(JSON.parse(out.text)).toEqual({ ua: "Bot/1", method: "GET" });
      await expect(guardedRequest(`http://127.0.0.1:${port + 1}/x`, { allowList, allowedTypes: JSON_TYPES })).rejects.toMatchObject({ code: "url_blocked" });
      await expect(guardedRequest(`http://127.0.0.1:${port}/x`, { allowedTypes: JSON_TYPES })).rejects.toMatchObject({ code: "url_blocked" });
    } finally {
      server.close();
    }
  });

  // WA-2 regression: AhaReading's requestOnce destroyed the request with the cap error, which then
  // surfaced as an uncaught exception on the response stream. Vitest fails a run on any uncaught
  // error, so this test fails if the bug comes back.
  it("real transport enforces maxBytes without an uncaught error (WA-2)", async () => {
    const httpMod = await import("node:http");
    const server = httpMod.createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end("x".repeat(5000));
    }).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = server.address().port;
    try {
      const allowList = parseLoopbackAllowList(`127.0.0.1:${port}`);
      await expect(guardedRequest(`http://127.0.0.1:${port}/`, { allowList, allowedTypes: JSON_TYPES, maxBytes: 1000 })).rejects.toMatchObject({ code: "url_not_readable", detail: "too_large" });
    } finally {
      server.close();
    }
  });
});
