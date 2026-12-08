// What the worker may fetch for a page being saved (capture/save.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { isLocalHost } from "../src/capture/save.ts";

test("local and private hosts are recognised, in every spelling the URL parser gives", () => {
  const host = (u) => new URL(u).hostname;
  for (const h of [
    "localhost",
    "cdn.localhost",
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "224.0.0.1",
    "[::1]",
    "fd12:3456::1",
    "fe80::1",
    "router",
    "nas.local",
    "printer.lan",
    host("http://[::ffff:127.0.0.1]/"),
    host("http://[::ffff:192.168.0.1]/"),
    host("http://[64:ff9b::10.0.0.1]/"),
    host("http://[::]/"),
    host("http://2130706433/"),
    host("http://0x7f.1/"),
  ])
    assert.equal(isLocalHost(h), true, h);
  for (const h of [
    "example.com",
    "8.8.8.8",
    "172.32.0.1",
    "github.githubassets.com",
    host("http://[2001:4860:4860::8888]/"),
    host("http://[::ffff:8.8.8.8]/"),
  ])
    assert.equal(isLocalHost(h), false, h);
});
