// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHtml, DEFAULT_URL_SCHEMES, html, isTrusted, url } from "../src/mod.ts";
import { urlScheme } from "../src/url.ts";
import { throwsOf } from "./_util.ts";

const B = "about:invalid#blocked";

test("urlScheme: detection like the URL parser", () => {
	const cases: [string, string | null][] = [
		["https://x", "https"],
		["HTTPS://x", "https"],
		["JaVaScRiPt:alert(1)", "javascript"],
		[" javascript:x", "javascript"],
		["\x00\x01\x1f javascript:x", "javascript"],
		["java\tscript:x", "javascript"],
		["java\nscript:x", "javascript"],
		["java\rscript:x", "javascript"],
		["\tjava\tscript\t:x", "javascript"],
		["j\x01avascript:x", null], // other controls end the scheme
		["jav&#x09;ascript:x", null], // entities are not decoded (values are escaped)
		["&#106;avascript:x", null],
		["ｊavascript:x", null], // non-ASCII is not a scheme
		["a+b.c-d:x", "a+b.c-d"],
		["1http:x", null],
		["/x", null],
		["./x", null],
		["?q", null],
		["#f", null],
		["//host/x", null],
		["x/y:z", null],
		["mailto:a@b", "mailto"],
		["", null],
	];
	for (const [input, expected] of cases) assert.deepStrictEqual(urlScheme(input), expected, input);
});

test("url slot: allowed, relative, blocked", () => {
	const a = (u: string) => String(html`<a href="${u}">x</a>`);
	assert.deepStrictEqual(a("https://x.com/?a=1&b=2"), '<a href="https://x.com/?a=1&amp;b=2">x</a>');
	assert.deepStrictEqual(a("mailto:a@b.c"), '<a href="mailto:a@b.c">x</a>');
	assert.deepStrictEqual(a("tel:+421"), '<a href="tel:+421">x</a>');
	assert.deepStrictEqual(a("/rel?x=\"'<>"), '<a href="/rel?x=&quot;&#39;&lt;&gt;">x</a>');
	assert.deepStrictEqual(a("//host"), '<a href="//host">x</a>');
	for (const bad of ["javascript:alert(1)", " JAVASCRIPT:x", "java\tscript:x", "data:x", "vbscript:x", "ftp://x"]) {
		assert.deepStrictEqual(a(bad), `<a href="${B}">x</a>`, bad);
	}
	// entity look-alikes are inert: escaped, so the browser sees a relative URL
	assert.deepStrictEqual(a("jav&#x09;ascript:x"), '<a href="jav&amp;#x09;ascript:x">x</a>');
	// numbers go through the policy too
	assert.deepStrictEqual(String(html`<a href="${42}">x</a>`), '<a href="42">x</a>');
});

test("url(): vetted, not escaped; escaped where rendered; per-call schemes", () => {
	const u = url("https://x/?a=1&b=2");
	assert.deepStrictEqual(isTrusted(u, "url"), true);
	assert.deepStrictEqual(String(u), "https://x/?a=1&b=2");
	assert.deepStrictEqual(String(html`<a href="${u}">`), '<a href="https://x/?a=1&amp;b=2">');
	assert.deepStrictEqual(String(url("javascript:x")), B);
	assert.deepStrictEqual(String(url("data:image/png;base64,AA")), B);
	const img = url("data:image/png;base64,AA", { schemes: ["data"] });
	assert.deepStrictEqual(String(img), "data:image/png;base64,AA");
	// a SafeUrl skips the policy in a URL slot
	assert.deepStrictEqual(String(html`<img src="${img}">`), '<img src="data:image/png;base64,AA">');
	// the per-call list replaces the kit list
	assert.deepStrictEqual(String(url("https://x", { schemes: ["data"] })), B);
	// a SafeUrl in text / attr-value is escaped
	assert.deepStrictEqual(String(html`<p>${url("/a&b")}</p>`), "<p>/a&amp;b</p>");
	assert.throws(() => url(1 as unknown as string), TypeError);
});

test("createHtml: urlSchemes, blockedUrl, onBlockedUrl", () => {
	const seen: unknown[] = [];
	const kit = createHtml({
		urlSchemes: ["HTTPS", "sms:"],
		blockedUrl: "#blocked",
		onBlockedUrl: (info) => seen.push(info),
	});
	assert.deepStrictEqual(String(kit.html`<a href="${"sms:123"}">`), '<a href="sms:123">');
	assert.deepStrictEqual(String(kit.html`<a href="${"http://x"}">`), '<a href="#blocked">');
	assert.deepStrictEqual(seen, [{ url: "http://x", tag: "a", attribute: "href" }]);
	assert.deepStrictEqual(String(kit.url("mailto:x")), "#blocked");
	assert.deepStrictEqual(seen.length, 2);
	assert.deepStrictEqual(String(kit.attrs({ href: "tel:1" })), ' href="#blocked"');
	assert.deepStrictEqual(seen[2], { url: "tel:1", attribute: "href" });
	// the default kit is unaffected
	assert.deepStrictEqual(String(html`<a href="${"http://x"}">`), '<a href="http://x">');
	assert.deepStrictEqual([...DEFAULT_URL_SCHEMES], ["http", "https", "mailto", "tel"]);
});

test("createHtml: onBlockedUrl may throw; it propagates", () => {
	const kit = createHtml({
		onBlockedUrl: () => {
			throw new Error("probe");
		},
	});
	throwsOf(() => kit.html`<a href="${"javascript:x"}">`, Error, "probe");
});

test("createHtml: malformed options are TypeErrors", () => {
	assert.throws(() => createHtml({ urlSchemes: ["ht tp"] }), TypeError);
	assert.throws(() => createHtml({ urlSchemes: [1 as unknown as string] }), TypeError);
	assert.throws(() => createHtml({ urlSchemes: "https" as unknown as string[] }), TypeError);
	assert.throws(() => createHtml({ blockedUrl: 1 as unknown as string }), TypeError);
	assert.throws(() => createHtml({ onBlockedUrl: 1 as unknown as () => void }), TypeError);
});

test("static scheme before a slot is checked against the kit", () => {
	assert.deepStrictEqual(String(html`<a href="https://x/${"a"}">`), '<a href="https://x/a">');
	assert.deepStrictEqual(String(html`<a href="mailto:${"a@b"}">`), '<a href="mailto:a@b">');
	const data = createHtml({ urlSchemes: [...DEFAULT_URL_SCHEMES, "data"] });
	assert.deepStrictEqual(
		String(data.html`<img src="data:image/png;base64,${"AA"}">`),
		'<img src="data:image/png;base64,AA">',
	);
});
