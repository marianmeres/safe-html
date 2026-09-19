import { assertEquals, assertStrictEquals } from "@std/assert";
import { escapeHtml } from "../src/mod.ts";

Deno.test("escapeHtml: the five characters", () => {
	assertEquals(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
	assertEquals(escapeHtml(`a&b<c>d"e'f`), "a&amp;b&lt;c&gt;d&quot;e&#39;f");
	assertEquals(escapeHtml("&amp;"), "&amp;amp;");
});

Deno.test("escapeHtml: fast path returns the input", () => {
	const s = "plain text, no specials: / = ` \u2028 \0";
	assertStrictEquals(escapeHtml(s), s);
	assertEquals(escapeHtml(""), "");
});

Deno.test("escapeHtml: edges and unicode", () => {
	assertEquals(escapeHtml("<"), "&lt;");
	assertEquals(escapeHtml("x<"), "x&lt;");
	assertEquals(escapeHtml("<x"), "&lt;x");
	assertEquals(escapeHtml("žlť <kôň>"), "žlť &lt;kôň&gt;");
	assertEquals(escapeHtml("\uD800<"), "\uD800&lt;");
});

Deno.test("escapeHtml: non-strings are stringified (JS callers)", () => {
	// deno-lint-ignore no-explicit-any
	assertEquals(escapeHtml(1 as any), "1");
});
