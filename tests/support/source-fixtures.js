// Fixture loading and a fake fetcher for adapter tests (no network in unit tests, plan §9.1).
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../fixtures/sources");

/** @param {string} rel path under tests/fixtures/sources @returns {string} */
export function fixtureText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/** @param {string} rel @returns {any} parsed JSON fixture */
export function fixtureJson(rel) {
  return JSON.parse(fixtureText(rel));
}

/** @returns {{status:number, url:string, headers:object, text:string}} */
export function jsonRes(body, status = 200, headers = {}) {
  return { status, url: "https://x.test/", headers: { "content-type": "application/json", ...headers }, text: typeof body === "string" ? body : JSON.stringify(body) };
}

/** @returns {{status:number, url:string, headers:object, text:string}} */
export function textRes(text, status = 200, headers = {}, url = "https://x.test/") {
  return { status, url, headers: { "content-type": "text/plain", ...headers }, text };
}

/**
 * A fetcher that answers from `route(url, opts)` and records every call.
 * @param {(url:string, opts:object) => object|Promise<object>} route
 */
export function fakeFetcher(route) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, opts });
    const res = await route(url, opts);
    if (res instanceof Error) throw res;
    return res;
  };
  fn.calls = calls;
  return fn;
}
