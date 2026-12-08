// Backend-Sources requests R1/R2 to Platform (2026-12-03): `accept: "xml"` uses an XML content-type
// allow-list with the 16 MB cap, and a caller's `sameHostRedirectsOnly` reaches guardedRequest.
import { afterEach, describe, expect, it, vi } from "vitest";
import { politeFetch, _resetPoliteness, XML_TYPES } from "#lib/sources/fetcher.js";

const lookup = vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
const res = (contentType, body = "<rss/>", status = 200, headers = {}) => ({ status, headers: { "content-type": contentType, ...headers }, body: Buffer.from(body) });

afterEach(() => _resetPoliteness());

describe("politeFetch accept: xml (R1)", () => {
  it.each(XML_TYPES)("accepts %s and sends an XML Accept header", async (type) => {
    const transport = vi.fn(async () => res(`${type}; charset=utf-8`));
    const out = await politeFetch("https://www.governmentjobs.com/careers/acme/rss", { accept: "xml", transport, lookup });
    expect(out.text).toBe("<rss/>");
    expect(transport.mock.calls[0][2].headers.accept).toMatch(/application\/rss\+xml/);
  });
  it("rejects HTML for an XML request, and HTML requests still reject XML", async () => {
    await expect(politeFetch("https://x.example/feed", { accept: "xml", transport: vi.fn(async () => res("text/html")), lookup })).rejects.toMatchObject({ code: "parse_error" });
    await expect(politeFetch("https://y.example/page", { transport: vi.fn(async () => res("text/xml")), lookup })).rejects.toMatchObject({ code: "parse_error" });
  });
  it("uses the 16 MB cap (not the 2 MB HTML cap)", async () => {
    const transport = vi.fn(async () => res("text/xml"));
    await politeFetch("https://z.example/feed", { accept: "xml", transport, lookup });
    expect(transport.mock.calls[0][2].maxBytes).toBe(16 * 1024 * 1024);
    const html = vi.fn(async () => res("text/html", "<p>"));
    await politeFetch("https://w.example/page", { transport: html, lookup });
    expect(html.mock.calls[0][2].maxBytes).toBe(2 * 1024 * 1024);
  });
});

describe("politeFetch sameHostRedirectsOnly (R2)", () => {
  const redirectThenOk = () => vi.fn(async (url) => (new URL(url).host === "a.example" ? res("text/plain", "", 302, { location: "https://b.example/robots.txt" }) : res("text/plain", "User-agent: *")));
  it("refuses an off-host hop without making it when the caller asks", async () => {
    const transport = redirectThenOk();
    await expect(politeFetch("https://a.example/robots.txt", { sameHostRedirectsOnly: true, transport, lookup })).rejects.toBeTruthy();
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("follows it otherwise (unchanged default)", async () => {
    const transport = redirectThenOk();
    const out = await politeFetch("https://a.example/robots.txt", { transport, lookup });
    expect(out.url).toBe("https://b.example/robots.txt");
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
