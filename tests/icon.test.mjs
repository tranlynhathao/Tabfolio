import test from "node:test";
import assert from "node:assert/strict";
import { HEX, initial, ink, letterIcon } from "../src/letterIcon.ts";

test("the first letter as read: accents and emoji stay whole, empty names get ?", () => {
  assert.equal(initial("thesis"), "T");
  assert.equal(initial("  đồ án tốt nghiệp"), "Đ");
  assert.equal(initial("Ếch"), "Ế");
  assert.equal(initial("🚀 Launch"), "🚀");
  assert.equal(initial("👩‍💻 Code"), "👩‍💻");
  assert.equal(initial("   "), "?");
});

test("letter colour: white on dark fills, dark on light ones", () => {
  for (const c of ["blue", "red", "purple", "magenta"]) assert.equal(ink(HEX[c]), "#ffffff", c);
  for (const c of ["orange", "green", "teal", "gray"]) assert.equal(ink(HEX[c]), "#111827", c);
});

test("the icon is an SVG data URL with the fill, the letter and escaped text", () => {
  const svg = decodeURIComponent(
    letterIcon("Xử lý ảnh", "purple").slice("data:image/svg+xml,".length),
  );
  assert.match(svg, /fill="#8b5cf6"/);
  assert.match(svg, />X<\/text>/);
  const odd = decodeURIComponent(letterIcon("<b>&", undefined).slice("data:image/svg+xml,".length));
  assert.match(odd, />&lt;<\/text>/);
  assert.match(odd, /fill="#475569"/);
});
