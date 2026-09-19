// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
import { assertEquals } from "@std/assert";
import { createHtml, html } from "../src/mod.ts";
import { analysisCount } from "../src/scanner.ts";

Deno.test("analysis runs once per call site", () => {
	const row = (s: string) => html`<li>${s}</li>`;
	const before = analysisCount();
	for (let i = 0; i < 100; i++) row(String(i));
	assertEquals(analysisCount() - before, 1);
	// identical text at another site is analyzed separately
	const row2 = (s: string) => html`<li>${s}</li>`;
	row2("a");
	row2("b");
	assertEquals(analysisCount() - before, 2);
});

Deno.test("the cache is shared across kits", () => {
	const kit = createHtml({ urlSchemes: ["https"] });
	const t = (h: typeof html, u: string) => h`<a href="${u}">`;
	const before = analysisCount();
	t(html, "http://x");
	t(kit.html, "http://x");
	assertEquals(analysisCount() - before, 1);
	assertEquals(String(t(kit.html, "http://x")), '<a href="about:invalid#blocked">');
});

Deno.test("failed analyses are cached too", () => {
	const bad = (v: string) => html`<a href=${v}>`;
	const before = analysisCount();
	for (let i = 0; i < 5; i++) {
		try {
			bad("x");
		} catch { /* expected */ }
	}
	assertEquals(analysisCount() - before, 1);
});
