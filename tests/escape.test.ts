import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml } from "../src/mod.ts";

test("escapeHtml: the five characters", () => {
	assert.deepStrictEqual(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
	assert.deepStrictEqual(escapeHtml(`a&b<c>d"e'f`), "a&amp;b&lt;c&gt;d&quot;e&#39;f");
	assert.deepStrictEqual(escapeHtml("&amp;"), "&amp;amp;");
});

test("escapeHtml: fast path returns the input", () => {
	const s = "plain text, no specials: / = ` \u2028 \0";
	assert.strictEqual(escapeHtml(s), s);
	assert.deepStrictEqual(escapeHtml(""), "");
});

test("escapeHtml: edges and unicode", () => {
	assert.deepStrictEqual(escapeHtml("<"), "&lt;");
	assert.deepStrictEqual(escapeHtml("x<"), "x&lt;");
	assert.deepStrictEqual(escapeHtml("<x"), "&lt;x");
	assert.deepStrictEqual(escapeHtml("žlť <kôň>"), "žlť &lt;kôň&gt;");
	assert.deepStrictEqual(escapeHtml("\uD800<"), "\uD800&lt;");
});

test("escapeHtml: non-strings are stringified (JS callers)", () => {
	// biome-ignore lint/suspicious/noExplicitAny: a JS caller passing a non-string
	assert.deepStrictEqual(escapeHtml(1 as any), "1");
});
