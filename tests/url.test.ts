// deno-fmt-ignore-file
// (deno fmt rewrites the contents of html`…` templates; these tests assert on them byte for byte)
import { assertEquals, assertThrows } from "@std/assert";
import { createHtml, DEFAULT_URL_SCHEMES, html, isTrusted, url } from "../src/mod.ts";
import { urlScheme } from "../src/url.ts";

const B = "about:invalid#blocked";

Deno.test("urlScheme: detection like the URL parser", () => {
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
	for (const [input, expected] of cases) assertEquals(urlScheme(input), expected, input);
});

Deno.test("url slot: allowed, relative, blocked", () => {
	const a = (u: string) => String(html`<a href="${u}">x</a>`);
	assertEquals(a("https://x.com/?a=1&b=2"), '<a href="https://x.com/?a=1&amp;b=2">x</a>');
	assertEquals(a("mailto:a@b.c"), '<a href="mailto:a@b.c">x</a>');
	assertEquals(a("tel:+421"), '<a href="tel:+421">x</a>');
	assertEquals(a("/rel?x=\"'<>"), '<a href="/rel?x=&quot;&#39;&lt;&gt;">x</a>');
	assertEquals(a("//host"), '<a href="//host">x</a>');
	for (const bad of ["javascript:alert(1)", " JAVASCRIPT:x", "java\tscript:x", "data:x", "vbscript:x", "ftp://x"]) {
		assertEquals(a(bad), `<a href="${B}">x</a>`, bad);
	}
	// entity look-alikes are inert: escaped, so the browser sees a relative URL
	assertEquals(a("jav&#x09;ascript:x"), '<a href="jav&amp;#x09;ascript:x">x</a>');
	// numbers go through the policy too
	assertEquals(String(html`<a href="${42}">x</a>`), '<a href="42">x</a>');
});

Deno.test("url(): vetted, not escaped; escaped where rendered; per-call schemes", () => {
	const u = url("https://x/?a=1&b=2");
	assertEquals(isTrusted(u, "url"), true);
	assertEquals(String(u), "https://x/?a=1&b=2");
	assertEquals(String(html`<a href="${u}">`), '<a href="https://x/?a=1&amp;b=2">');
	assertEquals(String(url("javascript:x")), B);
	assertEquals(String(url("data:image/png;base64,AA")), B);
	const img = url("data:image/png;base64,AA", { schemes: ["data"] });
	assertEquals(String(img), "data:image/png;base64,AA");
	// a SafeUrl skips the policy in a URL slot
	assertEquals(String(html`<img src="${img}">`), '<img src="data:image/png;base64,AA">');
	// the per-call list replaces the kit list
	assertEquals(String(url("https://x", { schemes: ["data"] })), B);
	// a SafeUrl in text / attr-value is escaped
	assertEquals(String(html`<p>${url("/a&b")}</p>`), "<p>/a&amp;b</p>");
	assertThrows(() => url(1 as unknown as string), TypeError);
});

Deno.test("createHtml: urlSchemes, blockedUrl, onBlockedUrl", () => {
	const seen: unknown[] = [];
	const kit = createHtml({
		urlSchemes: ["HTTPS", "sms:"],
		blockedUrl: "#blocked",
		onBlockedUrl: (info) => seen.push(info),
	});
	assertEquals(String(kit.html`<a href="${"sms:123"}">`), '<a href="sms:123">');
	assertEquals(String(kit.html`<a href="${"http://x"}">`), '<a href="#blocked">');
	assertEquals(seen, [{ url: "http://x", tag: "a", attribute: "href" }]);
	assertEquals(String(kit.url("mailto:x")), "#blocked");
	assertEquals(seen.length, 2);
	assertEquals(String(kit.attrs({ href: "tel:1" })), ' href="#blocked"');
	assertEquals(seen[2], { url: "tel:1", attribute: "href" });
	// the default kit is unaffected
	assertEquals(String(html`<a href="${"http://x"}">`), '<a href="http://x">');
	assertEquals([...DEFAULT_URL_SCHEMES], ["http", "https", "mailto", "tel"]);
});

Deno.test("createHtml: onBlockedUrl may throw; it propagates", () => {
	const kit = createHtml({
		onBlockedUrl: () => {
			throw new Error("probe");
		},
	});
	assertThrows(() => kit.html`<a href="${"javascript:x"}">`, Error, "probe");
});

Deno.test("createHtml: malformed options are TypeErrors", () => {
	assertThrows(() => createHtml({ urlSchemes: ["ht tp"] }), TypeError);
	assertThrows(() => createHtml({ urlSchemes: [1 as unknown as string] }), TypeError);
	assertThrows(() => createHtml({ urlSchemes: "https" as unknown as string[] }), TypeError);
	assertThrows(() => createHtml({ blockedUrl: 1 as unknown as string }), TypeError);
	assertThrows(() => createHtml({ onBlockedUrl: 1 as unknown as () => void }), TypeError);
});

Deno.test("static scheme before a slot is checked against the kit", () => {
	assertEquals(String(html`<a href="https://x/${"a"}">`), '<a href="https://x/a">');
	assertEquals(String(html`<a href="mailto:${"a@b"}">`), '<a href="mailto:a@b">');
	const data = createHtml({ urlSchemes: [...DEFAULT_URL_SCHEMES, "data"] });
	assertEquals(
		String(data.html`<img src="data:image/png;base64,${"AA"}">`),
		'<img src="data:image/png;base64,AA">',
	);
});
