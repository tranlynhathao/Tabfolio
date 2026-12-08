// What the worker may fetch for a page being saved (capture/save.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { isLocalHost, sameSite } from "../src/capture/save.ts";

test("local and private hosts are recognised", () => {
  for (const h of [
    "localhost",
    "cdn.localhost",
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "[::1]",
    "fd12:3456::1",
    "router",
    "nas.local",
    "printer.lan",
    "::ffff:127.0.0.1",
  ])
    assert.equal(isLocalHost(h), true, h);
  for (const h of [
    "example.com",
    "8.8.8.8",
    "172.32.0.1",
    "github.githubassets.com",
    "2001:4860::8888",
  ])
    assert.equal(isLocalHost(h), false, h);
});
test("cookies go only to the page's own site", () => {
  assert.equal(sameSite("upload.wikimedia.org", "en.wikipedia.org"), false);
  assert.equal(sameSite("static.example.com", "www.example.com"), true);
});
