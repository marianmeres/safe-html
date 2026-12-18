// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHtml, html } from "../src/mod.ts";
import { analysisCount } from "../src/scanner.ts";

test("analysis runs once per call site", () => {
	const row = (s: string) => html`<li>${s}</li>`;
	const before = analysisCount();
	for (let i = 0; i < 100; i++) row(String(i));
	assert.deepStrictEqual(analysisCount() - before, 1);
	// identical text at another site is analyzed separately
	const row2 = (s: string) => html`<li>${s}</li>`;
	row2("a");
	row2("b");
	assert.deepStrictEqual(analysisCount() - before, 2);
});

test("the cache is shared across kits", () => {
	const kit = createHtml({ urlSchemes: ["https"] });
	const t = (h: typeof html, u: string) => h`<a href="${u}">`;
	const before = analysisCount();
	t(html, "http://x");
	t(kit.html, "http://x");
	assert.deepStrictEqual(analysisCount() - before, 1);
	assert.deepStrictEqual(String(t(kit.html, "http://x")), '<a href="about:invalid#blocked">');
});

test("failed analyses are cached too", () => {
	const bad = (v: string) => html`<a href=${v}>`;
	const before = analysisCount();
	for (let i = 0; i < 5; i++) {
		try {
			bad("x");
		} catch { /* expected */ }
	}
	assert.deepStrictEqual(analysisCount() - before, 1);
});
